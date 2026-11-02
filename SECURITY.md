# Security

Film Hub is under active development. There is no formal supported-version or
security-response schedule; use the current reviewed revision and monitor changes.

## Reporting a vulnerability

Do not post credentials, invitation/reset links, footage, personal data or
exploitable vulnerability details in a public issue.

If this repository's GitHub Security tab offers **Report a vulnerability**, use
that private channel. Otherwise, ask the maintainer for a private reporting
channel without publishing the vulnerability details. A dedicated security
contact has not yet been configured.

Include the affected revision, configuration/authentication mode, a minimal
reproduction with synthetic data and the expected impact. Remove all secrets.

## Running an installation

The default development identity is for local use. Keep development ports bound
to loopback and use the documented authentication and HTTPS configuration before
exposing a server. See [account setup](docs/accounts.md) and
[home-server hosting](docs/home-server.md).

Keep environment files, editor recovery backups, databases and footage private.
Back up database and media together. Upload validation is not a hardened ingress
limiter; configure deployment limits and allow only trusted team uploads.
