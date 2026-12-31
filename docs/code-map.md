# Code map

Navigation hints, not a substitute for current source. Update affected entries
when moving responsibilities; read only the paths needed for a task.

| Concern | Start here |
| --- | --- |
| Product plan for the game library, clips, replay and game statistics | `docs/README.md` |
| Film Hub Studio implementation goals, scope and acceptance checks | [Studio brief](studio/README.md), [roadmap](studio/roadmap.md), [goal prompts](studio/goals.md) |
| Repeatable coach, device, cloud and session acceptance checks | `docs/film-room-recheck.md` |
| Game library, all-plays library, game views, selected clip and filtered playback | `frontend/app/page.tsx`, `frontend/features/library/all-plays.tsx`, `frontend/features/library/play-filters.tsx` |
| Session dates, duplicate session and clip labels, game order | `frontend/features/library/session-labels.ts` |
| Studio team field definitions, editing, exact filters, reports, per-play CSV and real API browser check | `backend/app/play_fields.py`, `backend/migrations/versions/0032_play_fields.py`, `frontend/lib/play-fields.ts`, `frontend/features/studio/`, `backend/tests/test_play_fields.py`, `scripts/check-studio.py`, `scripts/check-studio.cjs` |
| Team terminology, bilingual labels, aliases, retired options and frozen seasons | `backend/app/templates.py`, `backend/app/template_names.py`, `backend/migrations/versions/0033_team_templates.py`, `frontend/features/studio/templates.ts`, `frontend/features/studio/template-manager.tsx`, `backend/tests/test_templates.py` |
| Shared play results, offensive pass classification and scoring highlights | `frontend/features/library/play-result.ts`, `frontend/features/library/game-stats.tsx` |
| Player roles, private roster filter, lesson pauses and time-linked coaching questions | `backend/app/participants.py`, `questions.py`, `quizzes.py`, `review_access.py`, `review_media.py`, `player_review_models.py`, `backend/migrations/versions/0044_player_review.py`, `frontend/features/studio/learning-room.tsx`, `my-snaps.tsx`, `lesson-quiz.tsx`, `questions.tsx`, `backend/tests/test_player_review.py`, `scripts/check-learning.cjs` |
| Highlight nominations, coach decisions, MP4 preparation, expiry and download | `backend/app/highlights.py`, `highlight_models.py`, `highlight_policy.py`, `highlight_render.py`, `highlight_worker.py`, `backend/migrations/versions/0045_highlights.py`, `frontend/features/studio/highlights.tsx`, `backend/tests/test_highlights.py`, `scripts/check-highlights.cjs` |
| Ordered drives, adjacent play sequences and intended receiver confirmation | `backend/app/possessions.py`, `backend/migrations/versions/0043_possessions.py`, `frontend/features/studio/possessions.ts`, `drive-editor.tsx`, `drive-reports.tsx`, `backend/tests/test_possessions.py`, `scripts/check-drives.cjs` |
| Opponent directory, confirmed matchup sides, scouting perspective and pass-rate sample | `backend/app/scouting.py`, `backend/app/opponent_links.py`, `backend/migrations/versions/0042_scouting.py`, `frontend/features/studio/scouting.ts`, `scouting-panel.tsx`, `tendency.tsx`, `backend/tests/test_scouting.py`, `scripts/check-scouting.cjs` |
| Session selection, report replay, team statistics and missing cases | `frontend/features/library/game-stats.tsx`, `frontend/features/library/scout-labels.ts`, `frontend/features/studio/report-scope.tsx`, `metrics-panel.tsx`, `metrics.ts`, `backend/app/metrics.py`, `backend/tests/test_metrics.py`, `scripts/check-metrics.cjs` |
| Workbook and report layout, keyboard focus, shortcut help and comparison bars | `frontend/app/scout-sheet.css`, `frontend/features/library/game-stats.css`, `frontend/features/library/report-tools.tsx` |
| Session and cross-session workbook rows, cross-game reports, CSV export, stat sample sizes and trend markers, clip actions | `frontend/features/library/scout-sheet.tsx`, `frontend/features/library/game-stats.tsx`, `frontend/features/film/play-metadata.tsx`, `frontend/features/library/clip-actions.tsx` |
| Home link, session/clip URLs, browser Back/Forward and shared links | `frontend/components/brand-home.tsx`, `frontend/features/library/film-navigation.ts`, `frontend/app/sessions/[sessionId]/page.tsx`, `frontend/app/page.tsx`, `scripts/check-navigation.cjs` |
| Same-club session move and copy, eligibility and media linking | `frontend/features/library/session-transfer.tsx`, `backend/app/session_transfers.py`, `backend/tests/test_session_transfers.py` |
| Session types, matchups, week, saved seasons, tags and bulk organization | `backend/app/main.py`, `backend/migrations/versions/0029_session_matchups.py`, `backend/migrations/versions/0030_session_week.py`, `frontend/components/searchable-choice.tsx`, `frontend/features/library/session-form.tsx`, `frontend/features/library/session-season.tsx`, `frontend/features/library/session-dialog.tsx`, `frontend/features/library/organize-plays.tsx` |
| Locale context and language preference | `frontend/lib/locale.tsx`, `frontend/components/locale-switch.tsx`, `frontend/app/layout.tsx` |
| Coach video management, local/pCloud source selection, batch upload queue and pre-upload ordering | `backend/app/pcloud.py`, `frontend/features/film/pcloud-picker.tsx`, `frontend/features/film/shared-file-picker.tsx`, `frontend/features/film/video-manager.tsx`, `frontend/features/film/upload-plays.tsx`, `frontend/features/library/clip-actions.tsx` |
| Upload recovery, matching pending entries, and duplicate handling | [Recovery guide](upload-recovery.md), `frontend/features/film/upload-recovery.ts`, `backend/app/main.py`, `backend/migrations/versions/0028_film_source_digest.py` |
| Stored per-play, author-attributed team discussion shown in viewer | `frontend/features/film/play-comments.tsx`, `backend/app/main.py` |
| Compact clip list, column visibility and selected-play information with in-memory drafts (team-specific edit permissions) | `frontend/app/page.tsx`, `frontend/features/film/play-metadata.tsx`, `backend/app/main.py` |
| Durable team playbook presets, General, Offense and Defense logging tabs and dependent play choices | `frontend/features/playbook/playbook-manager.tsx`, `frontend/features/playbook/playbook-options.tsx`, `frontend/features/film/play-metadata.tsx`, `backend/app/main.py`, `backend/app/models.py`, `backend/app/team_access.py` |
| Main Clips tab toolbar, active filters, sessions, tags and filter presets | `backend/app/filter_presets.py`, `backend/migrations/versions/0027_filter_presets.py`, `frontend/features/library/library-filters.tsx`, `frontend/features/library/saved-views.tsx`, `frontend/features/library/all-plays.tsx` |
| Compact session panels, playlist scroll, filter toolbar and stacked search | `frontend/features/library/session-navigation.tsx`, `frontend/features/library/session-review.css`, `frontend/features/library/use-playlist-position.ts`, `frontend/features/library/session-clip-filters.tsx`, `frontend/features/library/clip-search.tsx`, `frontend/features/library/active-filters.tsx` |
| Shared session and cross-session Clips filter UI and matching, review stars (Review tag) | `frontend/features/library/play-filters.tsx`, `frontend/app/page.tsx`, `frontend/features/film/play-metadata.tsx` |
| Frame-anchored video drawing and text annotation scenes, editor and API | `frontend/features/film/video-drawings.tsx`, `frontend/features/film/use-drawing-autosave.ts`, `backend/app/drawings.py` |
| Mobile previews, protected byte ranges and frame stepping | `backend/app/preview_api.py`, `preview_media.py`, `frame_times.py`, `worker.py`, `backend/migrations/versions/0046_previews.py`, `frontend/features/film/frame-controls.tsx`, `frontend/app/page.tsx`, `backend/tests/test_previews.py`, `scripts/check-frames.cjs`, `scripts/check-preview.cjs`, `scripts/check-playback-load.py` |
| Player, keyboard controls, end-of-play callback and iPhone fullscreen | `frontend/features/film/film-review.tsx`, `frontend/features/film/iphone-fullscreen.ts` |
| Loading skeletons and empty results | `frontend/components/content-state.tsx`, `frontend/components/content-state.css` |
| In-app confirmations, cancel behavior and focus | `frontend/components/confirmation.tsx`, `frontend/components/confirmation.css` |
| Reusable UI primitives, styles and per-file audit | `frontend/components/ui.tsx`, `docs/style-guide.md`, `docs/ui-audit.md` |
| Styling and page shell | `frontend/app/globals.css`, `frontend/app/layout.tsx` |
| Runtime browser API address | `frontend/app/config/route.ts` |
| Frontend liveness | `frontend/app/health/route.ts` |
| Split names, shared personal details, jersey number, position and combined display name | `frontend/features/accounts/personal-details.tsx`, `backend/app/accounts.py`, `backend/app/account_models.py`, `backend/migrations/versions/0021_player_profile.py` |
| Profile page, name and login email editing, initials, preferences and private photo uploads | `frontend/features/accounts/profile-editor.tsx`, `backend/app/accounts.py`, `frontend/app/profile/page.tsx`, `frontend/features/accounts/profile-page.tsx`, `frontend/features/accounts/profile-avatar.tsx`, `frontend/app/profile.css`, `backend/app/avatars.py` |
| Login, invitation acceptance, password reset and signed-in password change | `frontend/features/accounts/account-access.tsx`, `frontend/features/accounts/account-access.css`, `frontend/public/login-play.svg`, `frontend/features/accounts/change-password.tsx`, `frontend/lib/api-client.ts`, `backend/app/accounts.py` |
| Signed-in password change across the browser, API and disposable database | `scripts/ci-registry-smoke.sh`, `scripts/check-password-change.cjs`, `frontend/features/accounts/change-password.tsx`, `backend/app/accounts.py` |
| Profile, maintainer and team member routes, history and return to the film room | `frontend/app/profile/page.tsx`, `frontend/app/profile/admin/page.tsx`, `frontend/app/profile/team/page.tsx`, `frontend/features/library/film-navigation.ts`, `frontend/app/page.tsx` |
| Maintainer team, user and invitation console and manager team onboarding | `frontend/features/accounts/admin-console.tsx`, `frontend/features/accounts/admin-console.css`, `scripts/check-admin.cjs`, `frontend/features/accounts/team-members.tsx` |
| Maintainer edits to a member’s name, sign-in details and private photo | `frontend/features/accounts/admin-user-editor.tsx`, `frontend/features/accounts/admin-user-editor.css`, `backend/app/accounts.py`, `backend/app/avatars.py`, `docs/accounts.md` |
| Accounts, sessions, invitations, audit and bootstrap | `backend/app/accounts.py`, `backend/app/account_models.py` |
| Session Trash, restore deadline, hidden clips and cleanup | `frontend/features/library/session-trash.tsx`, `frontend/features/library/session-form.tsx`, `backend/app/session_trash.py`, `backend/app/team_access.py`, `backend/app/worker.py`, `backend/migrations/versions/0031_session_trash.py` |
| Team Trash, restoration and post-deadline file cleanup | `backend/app/team_trash.py`, `backend/app/worker.py`, `backend/migrations/versions/0025_team_trash.py`, `backend/tests/test_team_trash.py` |
| Club manager access, effective teams and team statistics permissions | `backend/app/accounts.py`, `backend/app/team_access.py`, `backend/migrations/versions/0026_club_managers.py`, `frontend/features/accounts/club-settings.tsx` |
| Manager assignments, session-specific upload and analyst access, CSV authorization and revocation | `backend/app/staff.py`, `backend/app/staff_access.py`, `backend/app/team_access.py`, `backend/migrations/versions/0034_staff_access.py`, `frontend/features/studio/staff.tsx`, `frontend/features/studio/access.ts`, `backend/tests/test_staff.py`, `scripts/check-studio.cjs` |
| Team defaults for coach, analyst and player starting views and visible tools | `backend/app/workspaces.py`, `backend/app/workspace_settings.py`, `backend/migrations/versions/0035_team_workspaces.py`, `frontend/features/studio/workspaces.ts`, `frontend/features/studio/workspace-manager.tsx`, `frontend/app/page.tsx`, `backend/tests/test_workspaces.py` |
| Private layout, filter and last watched clip per account and team | `backend/app/desk.py`, `backend/migrations/versions/0036_personal_desks.py`, `frontend/features/studio/private-desk.ts`, `frontend/features/studio/private-controls.tsx`, `frontend/features/library/column-picker.tsx`, `backend/tests/test_desk.py` |
| Teaching playlists, session collections, quick add and source order | `backend/app/teaching.py`, `backend/migrations/versions/0037_teaching_boards.py`, `frontend/features/studio/teaching-api.ts`, `teaching.tsx`, `lesson-review.tsx`, `backend/tests/test_teaching.py`, `scripts/check-teaching.cjs` |
| Private teaching cues, presentation clock, synchronized projection and drawing steps | `backend/app/presentations.py`, `backend/app/presentation_models.py`, `backend/migrations/versions/0038_presentation.py`, `frontend/features/studio/meeting.tsx`, `cue-editor.tsx`, `stage-film.tsx`, `presentation.ts`, `presenter.tsx`, `frontend/app/projection/page.tsx`, `scripts/check-presentation.cjs` |
| Phone pairing, QR rendering and remote playback | `backend/app/remote.py`, `backend/app/presentation_models.py`, `backend/migrations/versions/0039_phone_control.py`, `frontend/features/studio/phone-pairing.tsx`, `frontend/lib/uqr/`, `frontend/app/remote/page.tsx`, `scripts/check-remote.cjs`, `scripts/check-studio-proxy.cjs` |
| Season rosters, manual attribution and reversible label matching | `backend/app/roster.py`, `backend/app/models.py`, `backend/migrations/versions/0040_season_rosters.py`, `frontend/features/studio/players.ts`, `roster.tsx`, `match-players.tsx`, `backend/tests/test_roster.py`, `scripts/check-roster.cjs` |
| Copy to next clip, missing fields, personal shortcuts and tabular import | `backend/app/film_metadata.py`, `breakdown.py`, `desk.py`, `shortcuts.py`, `frontend/features/studio/breakdown-tools.tsx`, `breakdown-fields.ts`, `breakdown-import.tsx`, `breakdown-table.ts`, `shortcut-pad.tsx`, `backend/tests/test_breakdown.py`, `test_shortcuts.py`, `scripts/check-logging.cjs` |
| Club and team settings, inherited branding and preview | `frontend/app/clubs/page.tsx`, `frontend/features/accounts/club-settings.tsx`, `frontend/features/accounts/club-settings.css` |
| Club-first enrollment, team assignment and deletion | `frontend/features/accounts/platform-organizations.tsx`, `frontend/features/accounts/assignment-fields.tsx`, `frontend/features/accounts/admin-memberships.tsx`, `backend/app/organization_memberships.py`, `backend/migrations/versions/0024_organization_members.py`, `backend/tests/test_organization_memberships.py` |
| Club directory, delegation, branding, invitations and scope checks | `frontend/app/organizations/page.tsx`, `frontend/features/accounts/organization-console.tsx`, `frontend/features/accounts/organization-members.tsx`, `frontend/features/accounts/branding.tsx`, `backend/app/organizations.py`, `backend/migrations/versions/0023_organizations.py`, `backend/tests/test_organizations.py` |
| Transactional change audit, organization and platform history, worker history and display | `frontend/features/accounts/audit-history.tsx`, `backend/app/team_access.py`, `backend/app/main.py`, `backend/app/accounts.py`, `backend/app/worker.py`, `frontend/features/accounts/admin-console.tsx`, `docs/accounts.md` |
| Account team switcher, My teams page, sign-in default, membership administration and manager join codes | `frontend/app/teams/page.tsx`, `frontend/features/accounts/profile-page.tsx`, `frontend/features/accounts/team-switcher.tsx`, `frontend/features/accounts/admin-memberships.tsx`, `frontend/features/accounts/team-roster.tsx`, `backend/app/team_memberships.py`, `backend/migrations/versions/0022_team_selection.py`, `backend/tests/test_team_memberships.py` |
| Request-scoped team isolation | `backend/app/team_access.py` |
| Account setup and authentication transition | `docs/accounts.md`, `deploy/nginx-filmhub-accounts.conf` |
| API routes, upload validation, media responses, health | `backend/app/main.py` |
| Environment configuration | `backend/app/config.py`, `.env.example` |
| Database sessions and film model | `backend/app/db.py`, `backend/app/models.py` |
| Schema history | `backend/migrations/versions/`, `backend/migrations/env.py` |
| API and migration regression tests | `backend/tests/test_api.py`, `backend/tests/test_migrations.py` |
| Durable transcoding queue and FFmpeg conversion | `backend/app/worker.py` |
| Maintainer Operations, disk usage, worker heartbeat and optional notifications | [Operations guide](health.md), `backend/app/health.py`, `backend/app/health_alerts.py`, `frontend/features/accounts/system-health.tsx` |
| Optional host backups, schedules, recovery drills and disposable CI smoke | [Recovery runbook](backups.md), `deploy/backup/`, `scripts/ci-registry-smoke.sh` |
| Home-server deployment and Nginx | `compose.home.yaml`, `compose.nginx-network.yaml`, `deploy/nginx-filmhub.conf`, `docs/home-server.md` |
| Local service wiring and storage | `compose.yaml`, `compose.accounts.yaml`, service Dockerfiles |
| Local account activation and maintainer setup | `scripts/setup-local-accounts.sh` |
| Editor environment and optional host AI instructions | `.devcontainer/`, `scripts/init-devcontainer.sh`, `scripts/setup-workspace.sh`, `scripts/restore-editor-state.sh` |
| Contributor setup and formatting | `CONTRIBUTING.md`, `docs/local-development.md`, `scripts/format.sh`, `pyproject.toml`, `frontend/.prettierrc.json` |
| Checks and initialization | `scripts/check.sh`, `scripts/init-env.sh` |
| Agent workflow | `AGENTS.md`, `.codex/config.toml`, `.codex/agents/` |

Browser -> Next.js `/config` -> direct FastAPI upload/library/media requests.
FastAPI -> SQLAlchemy/PostgreSQL metadata + video storage volume.
Backend checks use disposable SQLite databases and temporary media directories.
Read README only for setup, host Docker commands, and operational details.

Frontend routes and global styles remain in `frontend/app/`; `frontend/features/` groups account, library, film and playbook code, `frontend/components/` holds reusable UI, and `frontend/lib/` holds locale and API contracts.

The page and palette previews share the light and dark theme selectors in
`frontend/app/globals.css`. Adjust the
background, surface, input, text, muted, border, accent, selected, focus and
primary tokens there for the library, account header, session dialog and
main Clips tab. Video content and specialized status colors are intentionally separate.

Appearance preferences are initialized before paint in `frontend/app/layout.tsx`.
The shared palette list is in `frontend/lib/appearance.ts`, the mode switch and
state in `frontend/components/theme-toggle.tsx`, and the split profile previews
in `frontend/features/accounts/palette-picker.tsx`.
The Football Play mark is in `frontend/components/brand-mark.tsx`; app icons live in `frontend/app/`.
