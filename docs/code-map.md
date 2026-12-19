# Code map

Navigation hints, not a substitute for current source. Update affected entries
when moving responsibilities; read only the paths needed for a task.

| Concern | Start here |
| --- | --- |
| Product plan for the game library, clips, replay and game statistics | `docs/README.md` |
| Repeatable coach, device, cloud and session acceptance checks | `docs/film-room-recheck.md` |
| Game library, all-plays library, game views, selected clip and filtered playback | `frontend/app/page.tsx`, `frontend/app/all-plays.tsx`, `frontend/app/play-filters.tsx` |
| Workbook rows, cross-game reports, CSV export, stat sample sizes and trend markers, clip actions | `frontend/app/scout-sheet.tsx`, `frontend/app/game-stats.tsx`, `frontend/app/play-metadata.tsx`, `frontend/app/clip-actions.tsx` |
| Session/clip URLs, browser Back/Forward and shared links | `frontend/app/film-navigation.ts`, `frontend/app/sessions/[sessionId]/page.tsx`, `frontend/app/page.tsx`, `scripts/check-navigation.cjs` |
| Film session metadata, modal and tags and bulk organization | `frontend/app/session-form.tsx`, `frontend/app/session-dialog.tsx`, `frontend/app/organize-plays.tsx` |
| Locale context and language preference | `frontend/app/locale.tsx`, `frontend/app/locale-switch.tsx`, `frontend/app/layout.tsx` |
| Coach video management, local/pCloud source selection, batch upload queue and pre-upload ordering | `frontend/app/video-manager.tsx`, `frontend/app/upload-plays.tsx`, `frontend/app/clip-actions.tsx` |
| Stored per-play, author-attributed team discussion shown in viewer | `frontend/app/play-comments.tsx`, `backend/app/main.py` |
| Compact clip list, column visibility and selected-play information with in-memory drafts (coach editing, player read-only) | `frontend/app/page.tsx`, `frontend/app/play-metadata.tsx`, `backend/app/main.py` |
| Durable team playbook presets, General, Offense and Defense logging tabs and dependent play choices | `frontend/app/playbook-manager.tsx`, `frontend/app/playbook-options.tsx`, `frontend/app/play-metadata.tsx`, `backend/app/main.py`, `backend/app/models.py`, `backend/app/team_access.py` |
| Shared Clips/All plays filter UI and matching, review stars (Review tag) | `frontend/app/play-filters.tsx`, `frontend/app/page.tsx`, `frontend/app/play-metadata.tsx` |
| Frame-anchored video drawing and text annotation scenes, editor and API | `frontend/app/video-drawings.tsx`, `frontend/app/use-drawing-autosave.ts`, `backend/app/drawings.py` |
| Player, keyboard controls and end-of-play callback | `frontend/app/film-review.tsx` |
| Reusable UI primitives, styles and per-file audit | `frontend/app/ui.tsx`, `docs/style-guide.md`, `docs/ui-audit.md` |
| Styling and page shell | `frontend/app/globals.css`, `frontend/app/layout.tsx` |
| Runtime browser API address | `frontend/app/config/route.ts` |
| Frontend liveness | `frontend/app/health/route.ts` |
| Login, invitation acceptance, password reset and signed-in password change | `frontend/app/account-access.tsx`, `frontend/app/change-password.tsx`, `frontend/app/api-client.ts`, `backend/app/accounts.py` |
| Maintainer team, user and invitation console and coach team onboarding | `frontend/app/admin-console.tsx`, `frontend/app/team-members.tsx` |
| Accounts, sessions, invitations, audit and bootstrap | `backend/app/accounts.py`, `backend/app/account_models.py` |
| Transactional change audit, worker history and display | `backend/app/team_access.py`, `backend/app/main.py`, `backend/app/accounts.py`, `backend/app/worker.py`, `frontend/app/admin-console.tsx`, `docs/accounts.md` |
| Request-scoped team isolation | `backend/app/team_access.py` |
| Account setup and authentication transition | `docs/accounts.md`, `deploy/nginx-filmhub-accounts.conf` |
| API routes, upload validation, media responses, health | `backend/app/main.py` |
| Environment configuration | `backend/app/config.py`, `.env.example` |
| Database sessions and film model | `backend/app/db.py`, `backend/app/models.py` |
| Schema history | `backend/migrations/versions/`, `backend/migrations/env.py` |
| API and migration regression tests | `backend/tests/test_api.py`, `backend/tests/test_migrations.py` |
| Durable transcoding queue and FFmpeg conversion | `backend/app/worker.py` |
| Home-server deployment and Nginx | `compose.home.yaml`, `compose.nginx-network.yaml`, `deploy/nginx-filmhub.conf`, `docs/home-server.md` |
| Local service wiring and storage | `compose.yaml`, `compose.accounts.yaml`, service Dockerfiles |
| Local account activation and maintainer setup | `scripts/setup-local-accounts.sh` |
| Editor environment | `.devcontainer/`, `scripts/setup-workspace.sh` |
| Contributor setup and formatting | `CONTRIBUTING.md`, `docs/local-development.md`, `scripts/format.sh`, `pyproject.toml`, `frontend/.prettierrc.json` |
| Checks and initialization | `scripts/check.sh`, `scripts/init-env.sh` |
| Agent workflow | `AGENTS.md`, `.codex/config.toml`, `.codex/agents/` |

Browser -> Next.js `/config` -> direct FastAPI upload/library/media requests.
FastAPI -> SQLAlchemy/PostgreSQL metadata + video storage volume.
Backend checks use disposable SQLite databases and temporary media directories.
Read README only for setup, host Docker commands, and operational details.

The semantic GUI palette lives in the `html[data-theme="light"]` and
`html[data-theme="dark"]` blocks in `frontend/app/globals.css`. Adjust the
background, surface, input, text, muted, border, accent, selected, focus and
primary tokens there for the library, account header, session dialog and
All plays. Video content and specialized status colors are intentionally separate.

Appearance mode and palette preferences are initialized before paint in
`frontend/app/layout.tsx` and controlled by `frontend/app/theme-toggle.tsx`;
the Football Play mark and app icons live alongside them in `frontend/app/`.
