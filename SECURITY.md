# Security Policy

## Supported Versions

The latest `v1` release receives security fixes. Pin `@v1` to get them, or a commit SHA and update it.

## Reporting a Vulnerability

Please **do not** open a public issue for security vulnerabilities.

Use GitHub's private vulnerability reporting:
<https://github.com/eilst/runner-priority/security/advisories/new>

Include a description and its impact, steps to reproduce, and the affected version or commit. We aim to acknowledge reports within 5 business days.

## Threat Model Summary

- **The token is the only secret.** It needs one read-only permission (listing self-hosted runners). It is sent only to the configured GitHub API over HTTPS, in the `Authorization` header, and never written to logs, outputs or the job summary.
- **No runner names leave the API response.** Logs, outputs and the summary carry labels and counts only, which matters for public repositories whose logs anyone can read.
- **No third-party code runs.** The action has no dependencies and no build step; what you read in `src/` is what runs.
- **Inputs cannot redirect requests.** Repository and organization names are validated before they become part of an API path, and `api-url` must be HTTPS.
- **Failing never blocks CI.** Any error reading runners falls back to your normal labels, so an outage or revoked token cannot stall your pipelines.

Run the pick job on a runner other than the ones you are prioritizing, and for public repositories remember that self-hosted runners can run code from fork pull requests depending on your workflow triggers.
