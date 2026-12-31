# Film Hub

A self-hosted film review workspace for sports teams. Organize footage into match,
training, camp and other sessions, upload files per play, and review video with
play information, tags and shared review stars.

Built with Next.js 16 and TypeScript, FastAPI, SQLAlchemy, Alembic and PostgreSQL 17.
Video files stay on your server in persistent storage; a background FFmpeg worker
creates browser-compatible playback copies while preserving originals.

## AI-assisted, human-guided

Film Hub is developed with AI coding assistants under the maintainer's
direction. The maintainer defines the requirements and priorities and provides
feedback from using the app. AI assistants help write and revise the code,
tests, automation, and documentation. Third-party dependencies retain their
own authorship and licenses.

## Start locally

Install Docker Engine and Compose v2. From the repository root in a host terminal:

```bash
bash scripts/init-env.sh
docker compose up --build --wait --wait-timeout 300
```

Open **http://localhost:3000**. API documentation is at
**http://localhost:8000/docs**. The default configuration provides a local
`dev-coach` identity. Use only trusted footage in this development setup.

For VS Code, open the folder and choose **Dev Containers: Reopen in Container**.
The editor supplies Node.js 24, Python 3.12 and project dependencies. Docker
commands still run on the host because the editor has no Docker socket.

See [local development](docs/local-development.md) for prerequisites, environment
settings, storage, checks, troubleshooting and editor recovery. Existing
installations should read the storage guidance before recreating containers.

## Team film room

Create a session in the team library and add its clips. Everyone can
review **Breakdown** and **Stats**. Coaches edit statistics and manage
footage. Members can edit play data when enabled in that team's settings.
Club managers can access and manage every team in their own club.
Maintainers manage the platform without automatically receiving film access.
See [setting up a club and its audit history](docs/accounts.md#clubs).
Switch libraries beside **Film Hub** and set your sign-in team in **My profile →
Preferences**. See [team roles and membership](docs/accounts.md#access-levels)
and the [team film room guide](docs/README.md).

After a refresh, [reconnect an unfinished upload batch](docs/upload-recovery.md)
in the same tab. On iPhone, [choose between native portrait fullscreen and
Film Hub controls](docs/film-room-recheck.md#iphone-fullscreen-rotation-and-seeking).

## Repository structure

```text
frontend/             Next.js application, UI components and browser API client
backend/app/          FastAPI API, accounts, models and conversion worker
backend/migrations/   Ordered Alembic schema history
backend/tests/        Disposable API, account, migration and worker tests
deploy/               Nginx examples and optional backup and recovery tools
docs/                 Architecture, workflows and operational guides
scripts/              Setup and validation commands
.devcontainer/        Optional VS Code development environment
.codex/               Repository agent configuration
compose*.yaml         Local and home-server service definitions
```

Start with the [code map](docs/code-map.md) to find the source for a feature.
The browser reads Next.js `/config`, then uploads and streams directly through
FastAPI. PostgreSQL stores metadata; a separate volume stores footage.

## Documentation

- [Contributing and validation](CONTRIBUTING.md)
- [Agent workflow](docs/multi-agent-workflow.md)
- [Film Hub Studio development plan](docs/studio/README.md) and [copyable Codex goals](docs/studio/goals.md)
- [Accounts and invitations](docs/accounts.md)
- [Home-server hosting](docs/home-server.md)
- [Portainer deployment](docs/portainer.md)
- [Security reporting](SECURITY.md)

## Development checks

After installing dependencies with `bash scripts/setup-workspace.sh` in the
Dev Container:

```bash
bash scripts/format.sh --check
bash scripts/check.sh
python scripts/check-agents.py
```

Backend tests use disposable databases and temporary media. Browser regression
checks require an optional Playwright installation and a running frontend; see
[the browser check instructions](docs/local-development.md#browser-navigation-checks).

## Deployment and limits

Local host bindings are loopback-only and PostgreSQL has no published port.
Home-server deployment uses a separate Compose stack and Nginx; follow the
[hosting guide](docs/home-server.md) and [account setup](docs/accounts.md) before
exposing an installation. For Portainer, use the
[stack setup guide](docs/portainer.md) to pull GHCR images or build from Git.
Before upgrading, back up both the database and footage.
The [host backup guide](docs/backups.md) covers encrypted snapshots and
isolated restore drills. **Deploying the stack does not enable backups.**
Maintainers can check the worker, storage, processing queue and recorded
backup results under [Operations](docs/health.md) and opt into failure emails.

The application does not provide adaptive HLS, video export or storage quotas.

## License

Copyright 2026 Alexander Willert

Film Hub is licensed under the [Apache License, Version 2.0](LICENSE)
(`Apache-2.0`). You may use, modify, host and distribute it, including
commercially, under the terms of that license.

Third-party components retain their own licenses. The software license
does not grant rights to footage or other content uploaded by users.
