# Deploy Film Hub in Portainer

Use **Docker Standalone** and an existing HTTPS reverse proxy. The stack runs
Next.js, FastAPI, PostgreSQL, and a video processing worker.

## Pull prebuilt images from GitHub Container Registry

Use this option after both images are available under the same tag on GHCR.
The registry workflow publishes `sha-<commit>` for successful main builds and
also publishes `vX.Y.Z` when a matching Git tag is pushed. Use a tag from a
successful publish run so both packages are available. Container tags and
[GitHub Releases](https://github.com/illiw99/FilmHub/releases)
are separate.

1. If the packages are private, add `ghcr.io` as a registry in Portainer using a
   GitHub username and a classic personal access token with `read:packages`.
   The GitHub account needs read access to both packages. Select this registry
   when deploying the stack. [GitHub Container Registry authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#authenticating-to-the-container-registry)
2. Open **Stacks → Add stack → Web editor** and paste
   `compose.registry.yaml` from the revision that supplies your images. You can
   also use **Upload** with that file.
3. Add these stack environment variables. Use `deploy/registry.env.example` for
   optional settings such as ports and SMTP.

   | Variable | Value |
   | --- | --- |
   | `FILMHUB_IMAGE_PREFIX` | `ghcr.io/illiw99/filmhub` |
   | `FILMHUB_IMAGE_TAG` | A published `vX.Y.Z` or `sha-<commit>` shared by both images |
   | `FILMHUB_ORIGIN` | Your exact HTTPS origin, such as `https://film.example.com`, without a trailing slash |
   | `POSTGRES_PASSWORD` | A unique password for a fresh install, or the existing password when reusing the home database |

4. Select **Deploy the stack**. The existing publishing workflow builds
   Linux AMD64 images. Use the source option below for an ARM64 host.

## Build from Git in Portainer

This option uses `compose.home.yaml` and works before registry images are
available. In **Stacks → Add stack → Git repository**, use these settings.

| Setting | Value |
| --- | --- |
| Repository URL | `https://github.com/illiw99/FilmHub.git` |
| Repository reference | `refs/heads/main` |
| Compose path | `compose.home.yaml` |
| Authentication | Enable it for this private repository and supply credentials with repository read access |

Set `AUTH_MODE=accounts`, `FILMHUB_ORIGIN`, and `POSTGRES_PASSWORD` in the
stack environment, then deploy. Portainer builds the application images from
the checked-out source. [Portainer stack setup](https://docs.portainer.io/user/docker/stacks/add)

## Connect HTTPS and create the first account

Install the [Film Hub security headers](security-headers.md) at the HTTPS proxy before
using the Nginx example. The guide includes per-host Nginx Proxy Manager steps.

Use [the accounts Nginx configuration](../deploy/nginx-filmhub-accounts.conf)
with your HTTPS hostname. Host Nginx reaches the frontend on localhost port 3000
and the API on localhost port 8000. The API route is `/backend/` and forwards
directly to FastAPI. For containerized Nginx, use
[the shared proxy network setup](home-server.md#nginx-in-docker). For a stack
pasted into the Web editor, merge the service network entries and external
network declaration from `compose.nginx-network.yaml` into the stack before
deploying.

If the HTTPS proxy runs on a separate host, set `FILMHUB_BIND_IP` to the
FilmHub host's LAN address. Restrict the published web and API ports to the
proxy host's IP in the firewall before redeploying. Point the proxy at that
LAN address and the configured `WEB_PORT` and `API_PORT`. The default bind
address is `127.0.0.1`.

Once the backend is healthy, open its console in Portainer and run the command
below. The command prompts for a password. Skip this step if there is already an
active maintainer.

```bash
python -m app.accounts bootstrap --email maintainer@example.com --name Maintainer
```

Sign in at the HTTPS origin and verify an upload reaches the ready state and
plays. See [accounts and invitations](accounts.md) for inviting teammates.

## Update an existing installation

The image stack defaults to the same named PostgreSQL and film volumes as
`compose.home.yaml`. For an existing home deployment, back up both volumes and
stop the old stack before starting the Portainer stack against the same data.
If your old stack is using proxy authentication, follow
[the account migration instructions](accounts.md#prepare-an-existing-home-installation).
Backend startup runs database migrations.

For an image-based update, change `FILMHUB_IMAGE_TAG` in the stack environment
and select **Update the stack**. Check container health, sign-in, and video
playback after each update.

## Production reliability

- **Before updating:** keep a matching database and media backup. Revision
  `0028` adds a nullable original-file digest for [duplicate checks](upload-recovery.md).
  The API runs migrations at startup. Update the API and worker before serving
  the new frontend; an older API can reject new pCloud requests.
- **After updating:** open **Platform administration → Operations**. Confirm
  that the worker is online and the media volume has enough space. To enable
  [failure notifications](health.md), use the updated registry Compose file
  and set `HEALTH_ALERT_EMAIL` to an operator mailbox alongside your existing
  SMTP settings. It is not the SMTP username.
- **On the Docker host:** configure [encrypted backups and recovery drills](backups.md)
  separately. The app only reports their results. Changing the image tag does
  not create a repository, start timers or restore production data.
