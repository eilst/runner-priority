# Contributing

Thanks for considering a contribution.

## Development setup

Prerequisite: Node.js 22 or later. There are no dependencies to install.

```bash
npm run check   # syntax check
npm test        # unit tests (node --test)
```

The `ci` workflow also runs the action itself on Linux, macOS and Windows.

## Commit conventions

This repo uses [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: read enterprise-level runners
fix: count a runner with two preferred labels once
docs(readme): add a GitHub App example
```

## Pull requests

All changes land via pull request; `main` is protected.

- One logical change per PR, with a one-line rationale (the "why").
- `ci` and `security` must pass.
- Behaviour changes come with a test and a README update.

## Design rules

- **No runtime dependencies.** Node's standard library only, so users trust nothing but this repo.
- **Fail open.** Anything that goes wrong reading runners falls back to the user's labels and keeps the step green. Only invalid inputs fail the step.
- **Least privilege.** Read-only API calls; never log the token or runner names.
- Pin every third-party action to a commit SHA.
