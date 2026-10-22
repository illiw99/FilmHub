# Film Hub

A runnable **local development starter** for Linux and VS Code Dev Containers.
Next.js 16 + TypeScript, FastAPI + SQLAlchemy/Alembic, and PostgreSQL 17.

Upload MP4/WebM film, add a title/opponent/review notes, browse the library, and
watch with native browser controls and seeking. Save timestamped plays with tags
and coaching notes, then replay each segment without copying the video. Metadata lives in PostgreSQL;
videos live in a separate Docker volume. No external video service is needed.

## Requirements

- Linux with Docker Engine and Docker Compose v2 or later (`docker compose`).
- A working Docker daemon accessible by your user: `docker info` must succeed.
- VS Code and Microsoft's **Dev Containers** extension for the editor workflow.
- Internet access on the first build to download images and locked dependencies.
- Free disk space for container images and videos; uploads may temporarily use
  extra space while the multipart request is parsed.

You do not need Node.js, Python, or PostgreSQL installed on the host.

## Quick start: VS Code Dev Container

The local database uses a fixed container name, `film-hub-db`, to prevent two
Compose projects from opening the same PostgreSQL volume. Stop older project
stacks before upgrading from a version without this guard. Never run two
PostgreSQL containers against the same data volume, even briefly.
For database recovery, `POSTGRES_VOLUME_NAME` in `.env` can select a separately
restored and validated volume; leave it unset to retain the existing storage.
Keep the original volume and a logical backup until recovery is verified.

If using the ZIP, extract it into `~/Development`; it contains a top-level
`film-hub/` folder. If the project was already installed there,
use that existing folder.

```bash
cd ~/Development/film-hub
code .
```

1. Run **Dev Containers: Reopen in Container** from the VS Code Command Palette.
2. Wait for the images to build, services to start, and the setup command to finish.
   The setup creates `.env` from `.env.example` only when it does not already exist.
3. Open **http://localhost:3000** in your Linux browser.
4. Upload a short MP4 or WebM and select it in the film library.

The dedicated editor container supplies Node.js 24, Python 3.12, Git, and local
project dependencies. VS Code adjusts its non-root user's UID/GID to your Linux
user, so files created in the editor belong to you. The application services run
separately and start automatically. There is no Docker socket mounted in the
editor container; run Docker commands in a **host terminal**.

### Preserve Codex chats across editor rebuilds

The editor mounts named volumes at `/home/vscode/.codex` (Codex sessions,
settings, and local authentication) and `/home/vscode/.vscode-server` (VS Code
extensions and editor state). Ordinary container rebuilds reuse these volumes.
Keep the same Compose project name and Docker host. Removing these volumes
also removes their saved state; volume persistence is not a backup.

If `.devcontainer/editor-state-backup/` exists, the setup script automatically
restores Codex state and VS Code's saved `data/User` state once per destination.
It excludes VS Code's `data/Machine` directory, which contains connection tokens
for the running server. This private backup is ignored by Git.

If `.devcontainer/editor-state-backup/` exists, the editor setup automatically
restores its `codex/` and `vscode-data/` snapshots on the first setup of each
new state volume. A marker prevents repeated restoration on later rebuilds.
This private, Git-ignored recovery folder can contain authentication; do not
share it or include it in project ZIPs. Remove it after verifying the restored
history and persistent mounts. VS Code extension binaries are reinstalled
separately; only their editor data is included in this recovery snapshot.

When upgrading an existing editor that did not have these mounts, back up its
state **before rebuilding**. In a host Bash terminal, from the project root:

```bash
editor_id=$(docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml ps -q workspace)
test -n "$editor_id" || { echo "Editor container not found"; exit 1; }
backup_dir=$(mktemp -d "$HOME/filmhub-editor-backup.XXXXXX")
docker cp "$editor_id:/home/vscode/.codex" "$backup_dir/codex"
docker cp "$editor_id:/home/vscode/.vscode-server" "$backup_dir/vscode-server"
echo "Private editor backup: $backup_dir"
```

Stop active Codex tasks before copying. The backup can contain credentials and
private conversations; keep it outside the repository and do not share it.
After **Dev Containers: Rebuild Container**, close the remote VS Code window
and restore from the same host terminal before opening Codex again:

```bash
editor_id=$(docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml ps -q workspace)
test -n "$editor_id" || { echo "Start the editor container before restoring"; exit 1; }
docker cp "$backup_dir/codex/." "$editor_id:/home/vscode/.codex/"
docker cp "$backup_dir/vscode-server/." "$editor_id:/home/vscode/.vscode-server/"
docker exec --user root "$editor_id" chown -R vscode:vscode /home/vscode/.codex /home/vscode/.vscode-server
```

If closing VS Code stops the container, start just the existing editor with
`docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml start workspace`.
Reopen the container and check Codex history. For a chat missing after an earlier
rebuild, check host `~/.codex`, backups, and retained old containers using
`docker ps -a`; copy any surviving state out before deleting containers.
This container cannot inspect the host Docker daemon.

## Quick start: Docker Compose alone

Run in a **host terminal**, from the project root:

```bash
bash scripts/init-env.sh
docker compose up --build --wait --wait-timeout 300
```

Open:

- Web app: http://localhost:3000
- API documentation: http://localhost:8000/docs
- API liveness: http://localhost:8000/health/live
- API readiness (database/schema and video storage): http://localhost:8000/health/ready
- Frontend health: http://localhost:3000/health

The first build can take several minutes. If the wait times out, inspect logs;
it does not necessarily mean the build or services have stopped.

```bash
docker compose ps
docker compose logs --tail=100 backend frontend db
```

## Local networking and configuration

Only the web and API ports are published, explicitly on **127.0.0.1**.
PostgreSQL has **no host port**. The services listen on their container interfaces
so they can communicate over Compose's private network. Do not change the host
bindings to `0.0.0.0` for this starter.

The browser obtains the API address from Next.js's runtime `/config` endpoint
and uploads/streams directly to the local API. This avoids routing large videos
through Next.js request buffering. CORS allows exactly the configured localhost
and 127.0.0.1 web origins. Docker service names such as `backend` and `db` are
used only inside containers, never as browser URLs.

Edit `.env` before starting, or recreate services after changing it:

| Variable | Default | Purpose |
| --- | --- | --- |
| `WEB_PORT` | `3000` | Loopback web port |
| `API_PORT` | `8000` | Loopback API port and runtime browser API address |
| `POSTGRES_DB` | `filmhub` | Local database name |
| `POSTGRES_USER` | `filmhub` | Local database user |
| `POSTGRES_PASSWORD` | `filmhub_local_only` | Development-only database password |
| `MAX_UPLOAD_MB` | `512` | Maximum saved video size, in MiB |

For example, use `WEB_PORT=3001` if port 3000 is taken. API address and CORS origins
follow the port settings automatically. Run `docker compose up -d --build` from
the host, or rebuild the Dev Container after changes. Credentials are passed as
separate database parameters, so punctuation in passwords is not URL-encoded by
hand. Follow Docker Compose `.env` quoting rules for values containing `$` or `#`.

## Development workflow

- Edit `frontend/app/` for UI changes and `backend/app/` for API changes.
  Both services hot reload from mounted source.
- The frontend's `app/`, `public/`, and `next.config.ts` are mounted read-only into
  its service. Package files and other frontend build settings are copied into
  the image. After changing dependencies, TypeScript config, Dockerfiles, or
  environment settings, rebuild the relevant service from the host.
- Backend source is mounted read-only into its service; dependencies live in its
  image. Editing source in the workspace still works normally.
- Frontend dependencies in the editor are separate from those in the service
  image. After updating `package.json`, run `npm install` in `frontend/` to update
  the lockfile, then rebuild the frontend service.
- Backend `requirements.in` records direct dependencies and `requirements.txt`
  pins the tested full resolution. Update the lock in a clean Python 3.12 virtual
  environment and rebuild after dependency changes.

### Checks

Inside the VS Code Dev Container terminal:

```bash
bash scripts/check.sh
```

This runs isolated backend tests, TypeScript checking, and a Next.js build.
The tests use disposable SQLite databases and temporary video directories, so
they do not modify the development library. Migration tests exercise an upgrade,
downgrade, and re-upgrade. PostgreSQL-specific behavior still requires the live
Compose stack.

Without opening VS Code, run from a host terminal with the stack running:

```bash
docker compose exec backend python -m pytest -q -p no:cacheprovider
docker compose exec frontend npm run typecheck
# Use a separate container so a build does not overwrite the dev server's .next files:
docker compose run --rm --no-deps frontend npm run build
```

Configuration checks, without starting containers:

```bash
docker compose config --quiet
docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml config --quiet
```

Compose project names are `film-hub` (local) and `film-hub-home` (home server).
Database and video volumes retain their original storage names so the rename
preserves existing data.

### Database migrations

The backend runs `alembic upgrade head` before starting. Initial schema is
versioned in `backend/migrations/versions/0001_films.py`.

After changing SQLAlchemy models, generate and review a migration in the editor
container (the configured database is reachable as `db`):

```bash
cd /workspace/backend
alembic revision --autogenerate -m "describe the schema change"
alembic upgrade head
```

### Stop, restart, and data

Closing the Dev Container window stops its Compose services by configuration.
To stop the application from a host terminal:

```bash
docker compose stop
```

To restart: reopen in the Dev Container, or run `docker compose up -d`.
`docker compose down` removes application containers/network but retains the
named `postgres_data` and `film_data` volumes. Metadata and film files survive
container rebuilds. Back up **both** volumes to preserve a library.

### Recreate containers while keeping imported videos

To recreate just the editor container, use **Dev Containers: Rebuild Container**
in the VS Code Command Palette. Imported videos and their database records stay
in the existing named volumes; your editor state also has persistent volumes.

To rebuild and recreate the entire local Dev Container stack, close the remote
VS Code window, then run this from the project root in a **host terminal**:

```bash
docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml -f compose.accounts.yaml up -d --build --force-recreate
```

Then open the project in VS Code and run **Dev Containers: Reopen in Container**.
The application is unavailable while its services restart. This command reuses
the existing volumes, including `flag-football-film-hub_film_data` (videos) and
`flag-football-film-hub_postgres_data` (library records and accounts). Keep the
same Docker host and existing database credentials. Do not remove these volumes
or use `down --volumes` when you want to keep the library.

**Destructive reset:** only when you intend to erase all local film and database
data, close the Dev Container and run:

```bash
docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml down --volumes
```

Changing database credentials in `.env` does not change credentials inside an
already-initialized PostgreSQL volume. Keep the original values, change them in
PostgreSQL deliberately, or reset disposable development data as above.

## Troubleshooting

- **Docker permission denied:** fix Docker access on your Linux host using your
  installation's documented setup; confirm `docker info` works as your user.
  Avoid running VS Code as root. This project does not change Docker permissions.
- **API not ready:** inspect `docker compose logs backend db`. Readiness checks
  require the migrated `films` table and writable media storage.
- **Browser cannot load library:** in VS Code’s Ports panel, ensure `frontend:3000`
  and `backend:8000` are forwarded to local ports 3000 and 8000. Open
  http://127.0.0.1:8000/health/ready in your browser; it must report ready.
  An older running backend may need `cd backend && python -m alembic upgrade head`
  from the editor after adding migrations. Confirm both ports are healthy and check the
  runtime config at `/config`. Use localhost or 127.0.0.1 rather than a custom host.
- **A film won't play:** the container extension does not guarantee codec support.
  Try MP4 with H.264 video/AAC audio, or browser-compatible WebM. New footage is converted in the background; check worker logs for failed jobs.
- **Upload rejected:** check the file type, title, and `MAX_UPLOAD_MB`. The size
  check applies to saved video bytes after multipart parsing; this is not a
  hardened ingress upload limiter.
- **Port busy:** adjust `.env` and recreate the affected services.
- **Failed dependency setup:** rerun `bash scripts/setup-workspace.sh` in the
  editor container after restoring network access.

## Layout

```text
.devcontainer/       Dedicated non-root editor container + Compose override
backend/app/         FastAPI routes, database connection, models, configuration
backend/migrations/  Alembic schema history
backend/tests/       Isolated API and migration tests
frontend/app/        Next.js App Router UI and runtime configuration
scripts/             Environment setup, editor setup, checks
compose.yaml         Local app stack, health checks, persistent volumes
.env.example         Development configuration template
VERIFICATION.md      Checks performed and environment limitations
```

## Scope

This is the complete **initial local development project**, not a production
streaming service. It has no built-in account/password management, adaptive HLS,
video export, drawing tools, deletion UI, quotas, backups, TLS, or production deployment.
Saved clips reference a time range in the original footage; they do not create
separate video files. The browser validates ranges against the playable duration;
the API validates finite, nonnegative, ordered timestamps but does not probe codecs
or source duration. Segment stopping uses browser playback events, not frame-accurate editing.
It starts with an empty library; no copyrighted sample footage is included.
Direct uploads are extension/MIME checked and queued for conversion; supply trusted team footage.
The default credentials and unauthenticated API are for this local workflow.

Design references: [Next.js installation](https://nextjs.org/docs/app/getting-started/installation),
[Dev Containers with Docker Compose](https://containers.dev/guide/dockerfile),
[Docker Compose networking](https://docs.docker.com/compose/how-tos/networking/),
[FastAPI documentation](https://fastapi.tiangolo.com/).

## Automatic multi-agent development

Codex project instructions keep routine work in one agent and delegate selected
complex or risky tasks to specialists, with at most two child threads per task. Start a new Codex
session in this folder and describe the task normally. See
[the workflow guide](docs/multi-agent-workflow.md) for roles, limits, handoffs,
and client requirements. Validate the setup with `python scripts/check-agents.py`.

## First film-review release

1. Upload and select film in the library.
2. Under the player, use **Mark current time** to set a play’s start and end.
3. Add a title, optional tag, and coaching notes, then **Save clip**.
4. Choose a saved play to seek to its start and pause at its end.

Existing installations need migration `0002` (clips). The backend applies migrations
on its next normal startup; the implementation does not migrate a running database.
Read [the product roadmap](docs/product-roadmap.md) for the next platform stages.

## Home-server video hosting

For a team-accessible installation behind your existing Nginx reverse proxy, use
[the home-server guide](docs/home-server.md) and `compose.home.yaml`. It provides a
production frontend, durable background FFmpeg conversion, processing status and
retry, original preservation, and a same-origin API. Nginx supplies HTTPS and
access protection. The development Compose stack also starts the worker now.
Home deployment is prepared, not applied to your server.

## Games and plays

Create a game from the Games sidebar, then select it to view its uploaded plays.
Use **Add play** to upload video into the selected game. Plays are ordered by
upload time; choose one from the list or use **Previous play / Next play**.
Processing and failed uploads stay visible in the same list.

Existing uploads appear under **Ungrouped uploads**. Select an upload and expand
**Move play to another game** to assign it without moving or copying its video.
Full-game footage still supports timestamped breakdowns: expand **Mark a new clip**,
then navigate saved segments with **Previous clip / Next clip**. A selected clip
stays selected when playback pauses at its end.

Migration `0004` adds games and optional film assignments while preserving footage
and existing clips. Restart the backend to apply it, or run
`cd backend && python -m alembic upgrade head` in the development container.

## File-per-play team review

The primary workflow is one file per play and one camera angle. Select a game,
open **Add plays**, choose multiple MP4/WebM files and adjust their queue order.
Uploads run sequentially; a failure preserves completed uploads and stops the
remaining queue. Successful files are not re-uploaded when continuing.
Use the play table's up/down buttons to save a different playback order.

Select a play to start playback. **Automatically play next** is enabled by
default: it advances in saved order, waits for a processing play, and stops after
the last play. Failed videos require coach retry or manual navigation. Replay,
previous/next buttons, Space (play/pause), arrow keys (previous/next), and R (replay)
are available; shortcuts do not intercept form fields or buttons. Browser autoplay
restrictions may require pressing Play once. No new breakdown fields are required.

Each play has a team comment thread. Behind Nginx, coaches can edit film and
players can watch and comment. Configure separate Nginx usernames,
`FILMHUB_COACH_USERS`, and the trusted proxy key using the home-server guide.
Development mode uses a clearly labelled `dev-coach` session; it is not a player
permission test environment. Migration `0005` adds order and comments while
preserving existing film, games, clips, and media files.

## Film-library and viewing layout

The tactical film-room landing page uses searchable game cards with decorative
field diagrams and real upload/readiness counts. Select a game to open its
dedicated viewing screen: a large player, previous/next and automatic progression
controls, and a horizontal clip reel. **Library** returns to the game board.
Clip search filters the visible reel; playback follows the full saved sequence.
Durations appear as each video's metadata is loaded.

**Comments** opens the selected play's team discussion. Coaches can open
**Manage clips** for moving a play, or use each clip card's arrows for saved-order
controls. Expand
**Add plays** for batch uploads. No group/tag breakdown fields were added.

## Appearance

Use the Light mode / Dark mode button at the top of either screen. The library
and viewing workspace share the selected theme, including coaching tools and
comments. The app follows your system preference until you choose a mode, then
remembers the choice in this browser. Saints blue remains an accent in both.

## Permanently deleting a play

Coaches can choose **Delete** on a clip card and confirm the play title. The
worker permanently removes its original/processed/temporary video files, saved
segments, comments, and film metadata. Deletion remains queued across restarts
and retries partial cleanup safely. The card disappears when removal finishes.
A currently transcoding play cannot be deleted until processing finishes.
Restart the development worker after installing this change with
`docker compose restart worker` from the host terminal. Rebuild the worker image
when using the production home stack. No existing footage is deleted by setup.

## Video conversion progress

**Queued** means the uploaded file is waiting for the worker. **Processing** means
FFmpeg is converting it into the playback MP4. The selected-play screen and clip
cards show progress based on FFmpeg output timestamps and the source duration.
Updates are polled roughly every 1.5 seconds. Encoding is capped at 99% until the
completed file is published; readiness marks completion. Unknown duration uses
an indeterminate bar rather than an invented percentage. Upload progress remains
separate. Migration `0006` stores progress; restart the worker after updating code.

## Invitation-only application accounts

For individual application logins, invitations, team memberships and a separate
maintainer console, see [account setup](docs/accounts.md). This is opt-in through
`AUTH_MODE=accounts`; follow the migration/bootstrap and Nginx transition steps
before changing an existing installation. Manual invitation/reset link distribution
works without an email service; SMTP is optional.

### Local Docker account setup

Run `bash scripts/setup-local-accounts.sh` from a host terminal in this project.
It enables accounts on the existing local stack and prompts for the initial
maintainer. Then open **http://127.0.0.1:3000**. No Nginx or email service is
needed. See [local account setup](docs/accounts.md#local-docker-setup-no-nginx-or-smtp-needed).

### Film sessions and tags

Organize footage into Match, Training, Camp or Other sessions with event,
participants, actual date, notes and multiple free-form tags. Coaches can bulk
assign existing ungrouped plays from the library. See [film sessions](docs/film-sessions.md).
Migration0008 is applied by the backend startup on your next Dev Container rebuild.
