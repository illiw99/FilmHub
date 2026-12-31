# Local development

Run Docker commands on the host; run source checks in the editor container.
Paths in shell examples are relative to the repository root unless stated otherwise.

## Keeping Studio separate from main

The Studio branch can use its own database and media directory inside the
existing development volumes. Use this setup **before starting the Studio
backend** if you also run `main` on this checkout. Startup runs Alembic.
A checkout ending at revision `0031` cannot start on a database upgraded
to `0032`. Switching Git branches does not switch a running worker.

1. With the local PostgreSQL service running, create a **new empty** database
   once from the host project directory. Keep the original database and video
   directory intact. If the name is already in use, check that it is your
   dedicated Studio database before proceeding.

   ```bash
   docker compose exec db sh -c 'createdb -U "$POSTGRES_USER" --template=template0 filmhub_studio'
   ```

2. On `feat/film-hub-studio`, create the empty, ignored marker
   `touch backend/.studio-local`. The development bind mount makes the marker
   visible to Alembic, the API and worker. They select `filmhub_studio` and
   `/data/studio-films`. An explicit `DATABASE_URL` takes precedence for
   isolated tests. Images exclude the marker.
3. Restart the backend and worker from the host when changing branches.
   Stop the worker first, wait for the API to become ready, then restart
   the worker. Use the same Compose files you used to start the services.

   ```bash
   docker compose stop worker backend
   docker compose start backend
   # Wait for the backend to report healthy in docker compose ps.
   docker compose start worker
   ```

   If using the Dev Container with accounts, use
   `docker compose -f compose.yaml -f compose.accounts.yaml` in these commands.
   The first Studio sign-in requires a separate account. In the editor's
   `backend` directory, check `python -m alembic current` and use
   `python -m app.accounts bootstrap --email YOUR_EMAIL --name "YOUR NAME"`
   to choose a password privately. Assign team access in the Admin console.
4. Before returning to `main`, stop both services, switch checkouts and
   start the backend and worker again. The original code ignores the marker
   and uses the original database and `/data/films`. Keep the marker in place
   for future Studio sessions. Never downgrade a populated Studio database
   to switch branches.

## Repeated browser reloads

The frontend development command uses Webpack. The Turbopack development server
was observed repeatedly sending `HMR hash mismatch` reloads, making the login and
library screens flash. After updating the development command, rebuild only the
frontend from a host terminal:

```bash
docker compose up -d --build --no-deps frontend
```

Then reload the browser tab. Rebuilding the frontend does not require rebuilding
the editor container or changing database/video volumes.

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

Open your checkout in VS Code from its repository root:

```bash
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

### Personal AI instructions

**Dev Containers: Rebuild Container** picks up the following optional files from
the home directory of the user starting the Dev Container. Only the editor
service sees them, as read-only file mounts under `/home/vscode`. Missing files
and directories are skipped. This does not install agents, copy credentials, or
share whole configuration directories.

| Tool | Host file | Container file |
| --- | --- | --- |
| Codex | `~/.codex/AGENTS.md` | `/home/vscode/.codex/AGENTS.md` |
| GitHub Copilot CLI | `~/.copilot/copilot-instructions.md` | `/home/vscode/.copilot/copilot-instructions.md` |
| Claude Code | `~/.claude/CLAUDE.md` | `/home/vscode/.claude/CLAUDE.md` |

If you use `~/.copilot/AGENTS.md` or `~/.claude/AGENTS.md`, the file also
appears at the same relative path in the container. When the tool's native file
is missing, that tool's `AGENTS.md` provides it. If both exist, the native file
wins. Project instructions in [AGENTS.md](../AGENTS.md) remain separate.

Edit these files on the **host**. Rebuild after adding, removing or replacing a
file and start a fresh agent session. To check a mount inside the editor without
printing its contents, run e.g. `findmnt -T ~/.codex/AGENTS.md -o TARGET,OPTIONS`
and look for the file itself with `ro` in the options.

VS Code runs [the host initializer](../scripts/init-devcontainer.sh) before
Compose. It regenerates the ignored `.devcontainer/compose.instructions.yaml`
using file paths, not file contents. Standalone `devcontainer build` and
`devcontainer read-configuration --include-merged-configuration` do not run
that initializer. Run `bash scripts/init-devcontainer.sh` on the host first
when using either command. The ordinary application-only Compose stack
needs no changes.

### Preserve Codex chats across editor rebuilds

The editor mounts named volumes at `/home/vscode/.codex` (Codex sessions,
settings, and local authentication) and `/home/vscode/.vscode-server` (VS Code
extensions and editor state). Ordinary container rebuilds reuse these volumes.
Keep the same Compose project name and Docker host. Removing these volumes
also removes their saved state; volume persistence is not a backup.

If `.devcontainer/editor-state-backup/` exists, the editor setup automatically
restores its `codex/` and `vscode-data/` snapshots on the first setup of each
new state volume. A read-only host instruction mount takes precedence over a
backup copy of `AGENTS.md`. A marker prevents repeated restoration on later rebuilds.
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
# Restore only writable state; never copy over or chown a read-only host file.
if docker exec "$editor_id" mountpoint -q /home/vscode/.codex/AGENTS.md; then
  tar -C "$backup_dir/codex" --exclude=./AGENTS.md -cf - . |
    docker exec -i --user vscode "$editor_id" tar -xf - -C /home/vscode/.codex
else
  docker cp "$backup_dir/codex/." "$editor_id:/home/vscode/.codex/"
  docker exec --user root "$editor_id" chown -R vscode:vscode /home/vscode/.codex
fi
docker cp "$backup_dir/vscode-server/." "$editor_id:/home/vscode/.vscode-server/"
docker exec --user root "$editor_id" chown -R vscode:vscode /home/vscode/.vscode-server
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

- Edit `frontend/features/`, `frontend/components/` and `frontend/lib/` for UI changes and `backend/app/` for API changes.
  Both services hot reload from mounted source.
- The frontend's `app/`, `features/`, `components/`, `lib/`, `public/`, and
  `next.config.ts` are mounted read-only into its service. After pulling a change
  that adds or changes mounts, recreate the frontend service from the host with
  `docker compose up -d --build --no-deps frontend`; an already-running container
  retains its old mounts. Package files and other frontend build settings are copied into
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

To test optional editor mounts using disposable home directories, run
`python3 scripts/check-devcontainer-instructions.py` on a host with Python 3 and
Docker Compose v2. This check does not need a running Docker daemon.

Compose project names are `film-hub` (local) and `film-hub-home` (home server).
Database and video volumes retain their original storage names so the rename
preserves existing data.

### Browser navigation checks

Browser regression checks are in `scripts/check-navigation.cjs`. Build the
frontend, then run it on loopback port 3100 with no competing `.next` writer:

```bash
cd frontend
npm run build
npm run start -- --hostname 127.0.0.1 --port 3100
```

In another terminal at the repository root, install the optional browser test
runner outside the project (no application dependencies change):

```bash
npm install --prefix /tmp/filmhub-browser-check --no-package-lock playwright
/tmp/filmhub-browser-check/node_modules/.bin/playwright install chromium
NODE_PATH=/tmp/filmhub-browser-check/node_modules node --test scripts/check-navigation.cjs
```

Chromium requires its usual system libraries. The checks mock API/video responses
using synthetic fixtures and do not upload files or change a live library.

CI also runs a separate [password-change check](../scripts/check-password-change.cjs)
through the [disposable registry stack](../scripts/ci-registry-smoke.sh) with
`--browser`. Unlike the mocked checks above, it uses the real login form, API
and PostgreSQL database. It signs a temporary player in twice and verifies that
a password change keeps the current session, ends the other one, and replaces
the old password. The smoke script supplies the temporary account; do not
provide credentials from an existing installation.

### Studio browser checks

After building the frontend, install Playwright and Chromium as above.
Include the PNG reader and independent QR decoder in that test directory.
Use FFmpeg with libvpx, libx264 and AAC, and provide FFprobe. Put them
on the path or set `FFMPEG_PATH` and `FFPROBE_PATH` to their executables.
Stop other frontend builds and run this from the repository root.

```bash
npm install --prefix /tmp/filmhub-browser-check --no-package-lock playwright jsqr@1.4.0 pngjs@7.0.0
NODE_PATH=/tmp/filmhub-browser-check/node_modules python scripts/check-studio.py
```

The check starts disposable Next.js and FastAPI servers on loopback,
migrates a temporary SQLite database, and uploads synthetic WebM originals
to separate teams. It exercises authenticated browser playback, editing,
saved presets, CSV, staff access, playlist context and presentation controls.
The roster checks cover duplicate jerseys, selective linking and undo,
guest creation, phone layouts and explicit attribution in both teams.
The breakdown checks include a quoted file, a stale or duplicated row,
empty fields, missing-data review, a dropped import response and private
shortcuts in separate browser contexts.
The reporting checks compare filtered source IDs across CSV and replay,
change a field from a second browser, and calculate wins among serves
on the non-football team. Scouting checks use two reversed matchups and
exercise a session edit with the directory open. The possession checks
compare a blank score with zero, replay the original drive, remove a
middle play from view and confirm receiver attribution before calculating
a rate. They also follow a Drill value on the rally team.
The personal review checks tag two people and two roles on one clip,
pause one of two repeated occurrences, answer before the explanation
and return to a reply at the same local time. Revoking the test account's
membership must hide both the notification and linked film.
The harness starts a worker on the temporary database and media directory.
The highlights check uses two annotated, solid-colour clips. It reverses
their order and inspects decoded pixels in the MP4, verifies the original
files and checks download access after consent is withdrawn and renewed.
Separate presenter and audience contexts check the projection responses
for private information. Set `STUDIO_SCREENSHOTS` to an output directory
to inspect the rendered desktop and emulated phone views.

To exercise the accounts deployment's single HTTPS origin and `/backend/`
path, run the same check with `STUDIO_HTTPS_PROXY=1`. The harness uses
OpenSSL to create a temporary certificate and starts a loopback proxy.
The phone check reads a screenshot of the QR code in memory and opens
the decoded link in another browser context. This tests browser behavior
under emulation. Physical camera scanning and network reachability
require a separate device on a trusted network.

#### Frame and preview checks

Run these checks on Linux with a local H.264-capable Chrome executable
and the browser packages above. The standard Playwright Chromium build
can lack H.264 support. Provide FFmpeg 7 and FFprobe on the path or set
the two executable variables above. Build the production UI first.

```bash
export NODE_PATH=/tmp/filmhub-browser-check/node_modules
export STUDIO_CHROME=/path/to/chrome
STUDIO_PLAYBACK=1 STUDIO_HTTPS_PROXY=1 python scripts/check-studio.py
python scripts/check-playback-load.py
```

The first command waits for the real preview, fails the first normal
encode on the disposable worker and checks the retry. It exercises an
emulated 240,000 byte/s connection with 80 ms latency, authenticated
ranges, a failed request, quality changes and an older clip. The browser
reads the binary markings on each numbered frame to check constant and
variable frame rates. Each
successful step also needs a matching decoded timestamp from the browser.

The load check uses a fresh SQLite library on temporary storage with a
two-logical-CPU worker and a 2 GiB virtual memory limit per process.
It samples total resident memory for the worker and children every 50 ms
and checks that the peak stays under 2 GiB. This approximates the home
worker limits. It does not duplicate the target hardware or Docker's
aggregate memory enforcement.

The output includes cache-disabled browser startup and seek times to
the first decoded frame, upload times, observed queue delay, preview
and full playback availability, and media volume growth in allocated
bytes. Timing observations poll at roughly 100 ms. Six synthetic 12 s
720p sources supply one baseline viewing clip and five more files
uploaded in sequence while viewing continues. The worker executes
one job at a time.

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
bash scripts/init-devcontainer.sh
docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml -f compose.accounts.yaml -f .devcontainer/compose.instructions.yaml up -d --build --force-recreate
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


### Account concurrency regression checks

The account concurrency tests are skipped unless an isolated PostgreSQL test
server is supplied. They require a loopback host and a database name beginning
with `email_review`; each test creates and removes its own temporary schema.
For a disposable local test database, run from `backend/`:

```bash
FILMHUB_CONCURRENCY_TEST_DATABASE_URL='postgresql+psycopg://test_user@127.0.0.1:55437/email_review' \
  python -m pytest -q tests/test_account_concurrency.py
```

Do not point this setting at a live application database.
