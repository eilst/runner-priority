# runner-priority

[![ci](https://github.com/eilst/runner-priority/actions/workflows/ci.yml/badge.svg)](https://github.com/eilst/runner-priority/actions/workflows/ci.yml)
[![security](https://github.com/eilst/runner-priority/actions/workflows/security.yml/badge.svg)](https://github.com/eilst/runner-priority/actions/workflows/security.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/eilst/runner-priority/badge)](https://scorecard.dev/viewer/?uri=github.com/eilst/runner-priority)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Send jobs to your self-hosted runners **in the order you choose**: your fastest machine first, the next one when it is busy, any free runner when all of them are.

GitHub has no runner priority. A queued job goes to whichever matching runner asks first, so a slow machine takes work while your fastest one sits idle.

**It works with any self-hosted runners, and it was built for macOS runners.** Linux runners are better served by an autoscaling cluster of nodes through [Actions Runner Controller](https://github.com/actions/actions-runner-controller) (see [runner-mesh](https://github.com/eilst/runner-mesh)). Macs cannot join a Kubernetes cluster, so they stay a fixed set of machines of different speeds, and this action decides which of them gets the work first.

- **Two-minute setup:** a label per machine, one read-only token, one step.
- **Never blocks your CI:** with no token, an API error or every preferred runner busy, jobs fall back to your normal labels and the step still succeeds.
- **Nothing to trust but this repo:** plain JavaScript on Node 24, no dependencies, no build step.
- **Read-only:** it lists your runners and nothing else, and never logs runner names.

## How it works

```mermaid
flowchart LR
    P["pick job\n(any runner you are not prioritizing)"] -->|lists runners, read-only| API[GitHub API]
    P -->|runs-on| B[build job]
    B --> M1["mac-studio\n1st choice"]
    B -.busy.-> M2["mac-mini\n2nd choice"]
    B -.all busy.-> F["any runner with\nself-hosted, macOS"]
```

A small `pick` job reads which of your runners are online and idle, then gives each job the label of the first idle runner in your order. Your real job uses that as its `runs-on`. Each idle runner takes at most one job, and jobs left over get your fallback labels.

## Quick start

**1. Give each runner its own label.** In your repository (or organization) go to **Settings → Actions → Runners**, open each runner and add a label naming it, such as `mac-studio`, `mac-mini`, `mac-intel`. Several equal machines can share one label.

**2. Create a read-only token** and save it as the secret `RUNNER_PRIORITY_TOKEN` ([details below](#the-token)):
[create a fine-grained token](https://github.com/settings/personal-access-tokens/new) for your repository with only **Administration: Read-only**, then:

```sh
gh secret set RUNNER_PRIORITY_TOKEN --repo OWNER/REPO
```

**3. Add a pick job** and use its output as `runs-on`:

```yaml
jobs:
  pick:
    runs-on: ubuntu-latest
    outputs:
      runs-on: ${{ steps.pick.outputs.runs-on }}
    steps:
      - id: pick
        uses: eilst/runner-priority@v1
        with:
          token: ${{ secrets.RUNNER_PRIORITY_TOKEN }}
          labels: self-hosted, macOS
          order: mac-studio, mac-mini, mac-intel

  build:
    needs: pick
    runs-on: ${{ fromJSON(needs.pick.outputs.runs-on) }}
    steps:
      - run: xcodebuild -version
```

Run the pick job on a runner you are **not** prioritizing (a GitHub-hosted runner, or a Linux runner of yours), so the pick never occupies one of the machines it is choosing between.

The job summary shows the choice and how many runners per label were idle, busy or offline.

### A matrix

Name your jobs and look each one up in `assignments`:

```yaml
  pick:
    runs-on: ubuntu-latest
    outputs:
      assignments: ${{ steps.pick.outputs.assignments }}
    steps:
      - id: pick
        uses: eilst/runner-priority@v1
        with:
          token: ${{ secrets.RUNNER_PRIORITY_TOKEN }}
          labels: self-hosted, macOS
          order: mac-studio, mac-mini, mac-intel
          jobs: ios, watchos, macos

  build:
    needs: pick
    strategy:
      matrix:
        app: [ios, watchos, macos]
    runs-on: ${{ fromJSON(needs.pick.outputs.assignments)[matrix.app] }}
```

If your matrix is computed, pass the names from it, for example `jobs: ${{ toJSON(fromJSON(needs.detect.outputs.matrix).include.*.app) }}`.

More in [`examples/`](examples).

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `order` | *(required)* | Runner labels, most preferred first. Comma or newline separated, or a JSON array. |
| `labels` | `self-hosted` | Labels every job needs whichever runner it gets, such as `self-hosted, macOS`. A runner missing one of them is never picked. |
| `fallback` | *(empty)* | Extra labels for a job when no preferred runner is idle. Empty means any runner with `labels`. |
| `jobs` | *(one job)* | Names of the jobs to place, such as matrix values. |
| `token` | *(empty)* | Token that can read self-hosted runners. Without it every job gets the fallback. |
| `repository` | current repository | Repository whose runners to read, as `owner/name`. |
| `org` | *(empty)* | Read organization-level runners of this organization instead. |
| `api-url` | current GitHub | API URL, for GitHub Enterprise Server. |

## Outputs

| Output | Example | Use |
| --- | --- | --- |
| `runs-on` | `["self-hosted","macOS","mac-studio"]` | `runs-on: ${{ fromJSON(needs.pick.outputs.runs-on) }}` |
| `label` | `mac-studio` | The preferred label the first job got; empty when it got the fallback. |
| `assignments` | `{"ios":["self-hosted","macOS","mac-studio"], …}` | `runs-on: ${{ fromJSON(needs.pick.outputs.assignments)[matrix.app] }}` |

## The token

The workflow's own `GITHUB_TOKEN` cannot list self-hosted runners, so the action needs a token with one read-only permission:

| Your runners are registered on | Token | Permission |
| --- | --- | --- |
| a repository | [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new), access to that repository only | Repository → **Administration: Read-only** |
| an organization | fine-grained token with the organization as owner, or a GitHub App ([example](examples/org-runners-github-app.yml)) | Organization → **Self-hosted runners: Read-only**, and set `org:` |

A GitHub App is the better choice for an organization: its tokens are short-lived and not tied to a person.

## Behaviour you can rely on

| Situation | Result |
| --- | --- |
| Preferred runners idle | Jobs take them in your order, one job per runner. |
| All preferred runners busy or offline | Jobs get `labels` + `fallback`, so they queue as they would without this action. |
| No token | Same as above, with a notice. The step succeeds. |
| API error, timeout, bad token | Same as above, with a warning saying why. The step succeeds. |
| A label in `order` that no runner carries | Warning naming the label, so a typo is visible. |
| Invalid input (empty `order`, duplicate `jobs`) | The step fails with a clear error, since it would never route correctly. |

**Limits.** The choice is made when the pick job runs. If a chosen runner turns busy in the seconds before the job starts, the job waits for that runner instead of taking another. Two workflows picking at the same moment can choose the same runner, and one waits. Picking costs one short job, a few seconds.

## Security

- The token is sent only to the GitHub API, in the `Authorization` header. It is never logged, and its single permission is read-only.
- Logs, outputs and the job summary show labels and counts, never runner names.
- No dependencies: the action is four small files you can read in a few minutes.
- Pin a release (`@v1`) or, for the strictest supply-chain policy, a commit SHA.

Report vulnerabilities privately: see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
