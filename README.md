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

## Features

- Searchable film sessions with dates, participants, notes and tags.
- Batch uploads, background conversion, processing progress and retry.
- Dedicated video viewer with keyboard controls, looping and automatic advance.
- Shareable session/play links with browser Back and Forward support.
- Play information, combined filters and team review stars.
- Saved timestamped segments referencing the original video.
- Coach/player roles, optional invitation-only accounts and maintainer console.
- Permanent play deletion with durable worker cleanup.
- Light and dark themes.

Plays currently appear in natural filename/title order. Filters narrow the clip
table while playback follows the full session list. The team discussion API and
component remain in the codebase, but the viewer does not display that component.

## Repository structure

```text
frontend/             Next.js application, UI components and browser API client
backend/app/          FastAPI API, accounts, models and conversion worker
backend/migrations/   Ordered Alembic schema history
backend/tests/        Disposable API, account, migration and worker tests
deploy/               Nginx configuration examples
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

- [Documentation index](docs/README.md)
- [Contributing and validation](CONTRIBUTING.md)
- [Film sessions and viewer](docs/film-sessions.md)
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
[the browser check instructions](docs/film-sessions.md#session-links-and-browser-navigation).

## Deployment and limits

Local host bindings are loopback-only and PostgreSQL has no published port.
Home-server deployment uses a separate Compose stack and Nginx; follow the
[hosting guide](docs/home-server.md) and [account setup](docs/accounts.md) before
exposing an installation. For Portainer, use the
[stack setup guide](docs/portainer.md) to pull GHCR images or build from Git.
Back up both database and footage volumes.

The application does not provide adaptive HLS, video export, drawing tools,
automated backups or quotas. Saved segments do not create separate video files.
The API validates timestamps but does not probe source duration; segment stopping
uses browser playback events rather than frame-accurate editing.

## License

A license has not yet been selected. Public availability alone does not grant
permission to use, modify or redistribute this code. The maintainer must choose
and add a license before presenting the project as open source.
