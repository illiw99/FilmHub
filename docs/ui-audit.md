# UI inventory and reuse audit

Scope: all tracked first-party frontend source, styles and text configuration
were scanned for visual patterns, with targeted reading of representative interactions and styles; this is not a line-by-line code review. Lockfile, generated `next-env.d.ts`, image assets,
dependencies and build output are inventory-only, not inspected as source.
The remaining repository is inventoried by area below, not reviewed line by
line for visual extraction. No environment files or footage were read.

## Screen layout review

The [library](../frontend/app/page.tsx), [session deep link](../frontend/app/sessions/[sessionId]/page.tsx),
[profile](../frontend/app/profile/page.tsx), [maintainer console](../frontend/app/profile/admin/page.tsx)
and [team members](../frontend/app/profile/team/page.tsx) share a shell.
Each management URL is checked against the signed-in user’s access.
The initial layout review used Chromium with synthetic data (no real accounts or
footage). Film/library views were rendered at 320, 390, 768 and 1440px with
light and dark samples. Account/administration views were rendered at 320px
in German/dark and 1366px in English/light.

| Screen or view | Layout finding / disposition |
| --- | --- |
| Sign in, forgot password, accept invitation, reset password, signed-in password change and no-team account | Keep one readable form column. Check the transition from the split Playbook layout to a banner in both languages. Error messages and the password reveal control must not cover an input or its label. |
| Team menu, coach invitation and direct member creation | Keep language and menu actions visible with long team names. Align registration modes to the form width instead of stretching them across the desktop page. |
| Maintainer: users, create member, teams, invitations, audit history and operations | Keep all six sections visible. The account register becomes cards on narrower screens, with direct actions on every card and filters behind a button. Wrap long invitation emails; keep role and status visible without horizontal scrolling. |
| Sessions, empty library, filters, organize unassigned clips and create/edit session dialogs | Keep search and add actions on the same toolbar. Lists reflow on phones; dialogs scroll internally. |
| Main Clips tab, selected play, video management, local upload queue and pCloud link | Preserve the filter/list/viewer progression and the existing file/source controls. |
| Session Clips, column picker, clip actions, drawing tools and comments | Preserve local table scrolling and the dedicated video controls. Player details should start immediately below the tabs rather than being pushed down a video-height panel. |
| Coach logger (General, Offense, Defense) and detached entry | Preserve the attached logger's field density. Only the attached sidebar should borrow the video's height: the desktop detached board previously showed a clip title but no visible fields. Wrap long filenames in its heading. |
| Breakdown workbook and Stats | Preserve spreadsheet cell widths, report controls and local scrolling; neither table needs to set the page width. |
| Ungrouped uploads, missing session and framework not-found page | The ungrouped view uses the clip layout. Use the themed muted text for the unavailable-session explanation in both appearances. At the time of this first pass the framework 404 had no app controls; the subsequent review below replaces it. |

For this initial review, the standalone playbook manager was source-only. It is intentionally absent
from production navigation; the [example form](../frontend/examples/ui-example.tsx)
is not a route. The runtime config and health routes return data, not pages.
The review covers the visible layouts, not live uploads, email delivery or
every asynchronous response. See the [style guide](./style-guide.md#page-format)
for the conventions applied here.

## Workflow and icon review

A second pass followed the workflow inside the two routes, rather than counting a route as reviewed once its landing screen rendered. Chromium fixtures exercised 60 film/library views and states at 320, 390, 768 and 1440px, plus 18 account/administration states at 320px (German, dark) and 1366px (English, light). The four hidden-manager states below were checked separately. Populated, empty, processing and failure examples were checked with synthetic data. This is a layout review, not a physical-device, live email or external storage test.

| Window / tabs checked | Decision |
| --- | --- |
| Sign-in, appearance menu, forgot/reset password, invitation acceptance, signed-in password change and no-team landing | Use a single heading for each form. Keep form actions, validation, password rules and the destination of Back in words. |
| Sessions, filters, empty/no-match/error views, new/edit dialogs and organize unassigned plays | A bordered register groups the sessions; the toolbar plus has a **New session** tooltip and accessible name, with a visible label in the empty library. Use a named × for dialog dismissal; keep Cancel and submit distinguishable in the footer. |
| Main Clips tab, selected play and filter presets | Keep search, the result count and removable active filters visible. Show only the requested panel: filter presets or filters (General, Offense, Defense, Sessions, Tags). Keep the player mounted while switching panels. |
| Manage videos, bulk selection, local upload queue, pCloud source and clip actions | A filmstrip replaces the ambiguous striped glyph in library navigation. The management label appears on wider screens. The list reads as one surface; top-corner dismissal matches the other dialogs. Keep upload sources, assignment, move, retry and deletion instructions in words. |
| Session Clips, column menu, General/Offense/Defense filters and logger, detached entry (narrow tabs / wide board), player details and discussion | Make **Add clips** explicit where space allows. Preserve selectable column names, author names, entry-window controls, units and role-specific tools; guessing these from icons would slow film review. |
| Inline, wide and fullscreen playback, pen settings, text annotations, queued/converting/failed clips | Keep playback and drawing tools compact and directly on the video. Preserve processing status, error descriptions and recovery actions; they convey more than a spinner or warning sign alone. |
| Breakdown: Overview, Situation, Offense, Defense, Outcome; Stats and game comparisons | Group workbook save state with Retry, give report headers a themed surface, and label the download action **Export CSV**. Keep group labels, units, sample sizes and trend semantics. |
| Team registration (invite/direct create), issued link, account menu and all six maintainer sections including roster row actions | Keep registration and section names visible. Give the active form or register a surface. Place Copy beside its link and Refresh in the console header; keep Back's destination and sensitive actions labelled. Notices use the selected palette instead of a fixed light color. |
| Missing session, ungrouped clips and unmatched URL | Keep session-specific recovery separate from the [localized 404](../frontend/app/not-found.tsx); the latter uses the Film Hub card and a named return link in the chosen appearance. |
| Hidden playbook manager | Reviewed Offense/Defense, edit and read-only views in a disposable build using the documented test-only navigation button. Keep preset and team terminology in text; do not expose this manager in production. |

## Extraction decisions

Existing `primary` and `secondary` classes recur across account, session,
comments, uploads, team, admin, playbook, filter presets and clip actions. The
typed `Button` exposes those exact classes and preserves native type/disabled
behavior; existing contextual CSS continues to apply. New screens can opt into
`Field`, `FormGrid`, `Actions`, `Panel`, `Feedback` and `IconButton`.
The [scaffold](../frontend/examples/ui-example.tsx) demonstrates these without
publishing a developer page. Searchable and segmented choices already share
behavior; retaining them avoids duplicating keyboard semantics.

Do not force player transport, drawing palette, tables, tabs, filter controls,
or video overlay cards into generic action components. They have specialized
focus, geometry, playback and accessibility semantics. In particular, the
coach-approved logger spacing is deliberately unchanged. Future candidates:
shared form-field validation, asynchronous save feedback and table actions
after their behaviors and focus/ownership contracts are aligned.
Initial waits and empty results use separate [content states](../frontend/components/content-state.tsx).
In-app confirmations share a [dialog](../frontend/components/confirmation.tsx);
the browser still owns the warning for leaving a page with unsaved edits.

## Frontend per-file disposition

Paths in this table are relative to `frontend/`; routes and CSS are under `app/`.

| File | Disposition |
| --- | --- |
| `features/accounts/account-access.tsx` | Playbook sign-in, invitation and password recovery; authentication state stays local. |
| `features/accounts/account-session.tsx` | Session context, no visual primitive. |
| `features/accounts/admin-console.tsx` | Direct account controls, confirmations, member forms, audit and operations. Responsive styles live in `admin-console.css` beside the component. |
| `features/library/all-plays.tsx` | Cross-session matching, selection and player layout. |
| `features/library/library-filters.tsx` | Compact toolbar, removable filters, session and tag choices. |
| `lib/api-client.ts`, `lib/api-url.ts` | API plumbing, not visual. |
| `components/brand-mark.tsx` | Brand asset, intentional. |
| `features/accounts/change-password.tsx` | Standard primary and secondary actions. |
| `features/library/clip-actions.tsx` | Shared actions; move/delete behavior remains local. |
| `app/config/route.ts`, `app/health/route.ts` | Runtime routes, not UI. |
| `features/film/conversion-progress.tsx` | Processing-specific feedback; keep progress semantics. |
| `features/library/film-navigation.ts` | Navigation state, not visual. |
| `features/film/film-review.tsx` | Player transport and fullscreen controls are specialized. |
| `features/library/game-stats.tsx` | Report cells and chart-like controls have custom semantics. |
| `app/globals.css` | Theme source and existing context-specific styles; new primitives are opt-in. |
| `app/layout.tsx` | Theme initialization and global shell, preserve. |
| `components/locale-switch.tsx`, `lib/locale.tsx` | Shared localization controls and translated strings. |
| `features/library/organize-plays.tsx` | Standard actions reused; bulk selection remains local. |
| `app/page.tsx` | Main library shell, bespoke navigation and layout; avoid broad rewrite. |
| `features/film/play-comments.tsx` | Standard actions reused; feedback remains domain-specific. |
| `features/library/play-filters.tsx` | Shared filter model and selection UI, already reused. |
| `features/film/play-metadata.tsx` | Approved logger layout and autosave; preserve. |
| `features/playbook/playbook-manager.tsx` | Standard actions reused; preset controls remain specialized. |
| `features/playbook/playbook-options.tsx` | Data hook, not visual. |
| `app/playbook.css` | Specialized playbook/logger layouts. |
| `features/library/saved-views.tsx` | Standard actions reused; persistence stays local. |
| `features/library/scout-sheet.tsx`, `app/scout-sheet.css` | Spreadsheet, row save/keyboard contracts; retain. |
| `components/searchable-choice.tsx` | Already-shared autocomplete; preserve keyboard behavior. |
| `components/segmented-choice.tsx` | Already-shared segmented selection; preserve native interaction. |
| `features/library/session-dialog.tsx` | Shared close action; dialog remains session-specific. |
| `features/library/session-form.tsx` | Shared actions; specialized type and tag inputs remain. |
| `app/sessions/[sessionId]/page.tsx` | Route entry, not a component pattern. |
| `features/accounts/team-members.tsx` | Shared actions; invitation and permissions remain local. |
| `components/theme-toggle.tsx` | Theme/palette settings, specialized. |
| `lib/types.ts` | Shared data contracts, not visual. |
| `features/film/upload-plays.tsx`, `features/film/video-manager.tsx` | Shared actions; upload queue and file controls remain specialized. |
| `features/film/use-drawing-autosave.ts`, `features/film/video-drawings.tsx` | Annotation persistence, overlays and palette are specialized. |
| `components/ui.tsx`, `examples/ui-example.tsx` | New opt-in primitives and copyable scaffold. |
| `.dockerignore`, `.prettierignore`, `.prettierrc.json`, `AGENTS.md` | Tool/config instructions; not visual objects. |
| `Dockerfile`, `Dockerfile.home` | Runtime packaging; not UI objects. |
| `next.config.ts`, `package.json`, `tsconfig.json` | Framework/tool configuration; no new dependencies. |
| `next-env.d.ts`, `package-lock.json`, `public/.gitkeep`, icons/images | Generated/lockfile/asset inventory only. |

## Other repository areas (inventory, not deep visual review)

Backend API, models, migrations and tests own data/security rather than UI
styling. Compose, deployment and devcontainer files own runtime setup. Scripts
own setup and checks; browser regressions exercise UI. Docs describe product,
operations and contributor practices. No change to those responsibilities is
required to define UI building blocks.
