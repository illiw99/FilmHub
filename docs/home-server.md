# Home server behind existing Nginx

The home stack runs production Next.js, FastAPI, PostgreSQL, and one CPU-limited
FFmpeg worker. It adds no reverse proxy or certificate manager. Keep your existing
Nginx HTTPS hostname, certificate, and authentication infrastructure.

For invitation-only application accounts and the maintainer console, follow
[accounts.md](accounts.md), including its alternative Nginx snippet. The proxy
identity setup below remains supported for `AUTH_MODE=proxy`.

## Configure

Copy `.env.home.example` to `.env.home`, set a unique PostgreSQL password and
`FILMHUB_ORIGIN` to your exact HTTPS origin (no trailing slash or path). Keep the
file private. Generate a private proxy key (for example with `openssl rand -hex 32`),
set `FILMHUB_PROXY_KEY` in `.env.home`, and put the same value in the Nginx API
location's `X-Filmhub-Proxy-Key` header. Set `FILMHUB_COACH_USERS` to a comma-separated
list of actual authenticated usernames. Home uploads default to 8192 MiB; development stays at 512 MiB.
Run from a host terminal in this project:

```bash
cp .env.home.example .env.home
# Edit .env.home before starting.
docker compose --env-file .env.home -f compose.home.yaml config --quiet
docker compose --env-file .env.home -f compose.home.yaml up -d --build
```

This is a separate Compose project with separate named volumes. Existing local
film is not automatically moved into it. Never copy an active PostgreSQL data
directory; use a database dump/restore and copy the matching film volume during a
planned migration. Back up both database and media; originals are never deleted
by the worker. Changing the database password in the environment does not rotate
an initialized database's password.

## Nginx on the host

Install the [Film Hub security headers](security-headers.md) at the HTTPS proxy before
using the Nginx example. The guide includes per-host Nginx Proxy Manager steps.

Merge `deploy/nginx-filmhub.conf` inside the existing HTTPS `server` block for a
dedicated film hostname. It forwards `/` to localhost:3000 and `/backend/` to
localhost:8000, stripping `/backend/`. Adjust upstream ports if changed in the
environment. The browser receives `/backend` as its API address and never sees
Docker service names or localhost addresses. Uploads go directly to FastAPI via
Nginx rather than being buffered by Next.js.

The supplied auth directives require a password file. Use your existing access
layer instead if it protects **both** the website and `/backend/` (including video
and API docs). Otherwise create the file with your host's `htpasswd` utility:

```bash
sudo htpasswd -c /etc/nginx/filmhub.htpasswd coach
# Add teammates without -c so the existing file is preserved:
sudo htpasswd /etc/nginx/filmhub.htpasswd player
sudo nginx -t
# Reload Nginx using your existing service-management method after validation.
```

Use HTTPS for password authentication. Each teammate needs a separate username:
configured coach usernames can upload/create/organize film; other authenticated
users can watch and comment. Comments are attributed to the authenticated name.
Nginx must overwrite `X-Filmhub-User` with `$remote_user` and inject the private key;
client-supplied identity/role headers are never sufficient. If using SSO instead of
Basic Auth, use your verified authentication provider's username variable rather
than a browser-supplied header. An empty identity is rejected.

`compose.home.yaml` explicitly sets `AUTH_MODE=proxy`. The API rejects missing or
incorrect proxy keys, including direct requests to its localhost port. Do not
expose a development-mode backend; it deliberately acts as `dev-coach` for local
work and does not enforce distinct user accounts. The browser obtains its access
level from `/api/me`; permissions are also checked on every API mutation. Do not forward API ports
through your router. Only Nginx should provide team access. Test unauthenticated
requests to both `/` and `/backend/api/films` are rejected before sharing the URL.

## Nginx in Docker

A proxy container cannot reach host services through its own `127.0.0.1`.
Use the optional network override to attach only the web and API services to the
existing proxy network (the database remains on the private app network):

```bash
FILMHUB_PROXY_NETWORK=your-existing-network docker compose --env-file .env.home \
  -f compose.home.yaml -f compose.nginx-network.yaml up -d --build
```

In the Nginx snippet, replace the API upstream with `http://filmhub-api:8000/`
and web upstream with `http://filmhub-web:3000`. Keep the trailing slash on the API
upstream. Your Nginx container must already join that same network. Treat members
of the proxy network as trusted infrastructure. They can reach the API upstream,
but proxy mode still requires its private key and an authenticated username. For Nginx Proxy Manager or another UI, apply equivalent locations,
upload limits, timeouts and access-list protection to both routes.

## Uploads and processing

The library displays upload progress, then queued/processing/ready/failed states.
The worker reads a durable database queue, processes one film at a time, and
creates an H.264/AAC MP4 with fast-start metadata and up to 1080p dimensions.
Seeking uses HTTP byte ranges. Silent videos are supported. This is progressive
MP4 playback, not adaptive HLS or frame-accurate editing.

- Original MP4/WebM files remain unchanged. Budget for original + processed file
  + temporary processed output, and multipart upload temporary storage.
- Nginx's sample limit is 9 GiB, above the default 8 GiB video limit for multipart
  overhead. Keep it aligned if changing the app limit. A CDN or outer proxy may
  impose its own smaller limit. Interrupted uploads restart from the beginning.
- The worker has two CPU cores, a 2 GiB memory limit, and a six-hour per-film
  timeout. Tune after measuring your hardware and footage. Resource-limit kills
  restart the container and requeue interrupted processing; repeated OOM crashes
  require an operator to adjust resources or inspect the source.
- A shared-volume Linux file lock permits one worker. Restart recovery requeues
  interrupted jobs. Completed output is renamed into place before becoming ready.
  Keep media on local storage supporting file locks/atomic rename, not an
  unverified network filesystem. No automatic repeated retries for ordinary
  encoding failures: the UI exposes **Retry processing**.
- Pre-existing films retain original playback after migration. The retry endpoint
  can queue an original film for conversion; migration does not reencode it.

```bash
docker compose --env-file .env.home -f compose.home.yaml ps
docker compose --env-file .env.home -f compose.home.yaml logs --tail=100 worker backend
```

Backend startup applies all migrations through `0005` for processing state,
64-bit file sizes, games, persisted play order, and comments. Do not downgrade to the old 32-bit schema while files exceed 2 GiB. No live database
or server was changed during implementation. Validate on your server with a short
video: upload, wait for ready, seek, save a clip, restart the worker during another
job, and verify queue recovery. Also test one invalid video becomes failed.

Reference: [Nginx proxying and buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html),
[Nginx access protection](https://nginx.org/en/docs/http/ngx_http_auth_basic_module.html),
[FFmpeg MP4 fast-start](https://ffmpeg.org/ffmpeg-formats.html#mov_002c-mp4_002c-ismv).

## Deploy registry images over SSH

For Portainer, use the [Portainer guide](portainer.md). For a host managed
directly with Docker Compose, place `compose.registry.yaml` and an `.env`
based on `deploy/registry.env.example` in the deployment directory. Leave
`FILMHUB_IMAGE_TAG` empty in `.env` when using the SSH workflow. Authenticate
the deployment user to GHCR if the packages are private.

Configure the GitHub `production` environment with `DEPLOY_HOST`, `DEPLOY_USER`,
`DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`, and `DEPLOY_DIR`. Run **Deploy production
manually** from the Actions tab with a tag from a successful publish run.
After the stack is healthy, the deployment script records the selected tag
in `.env.deployed`. Use both files for subsequent Compose commands.

```bash
docker compose --env-file .env --env-file .env.deployed -f compose.registry.yaml ps
```

Use the same arguments for manual updates or restarts and keep
`FILMHUB_IMAGE_TAG` unset in your shell so Compose reads the saved tag.
