# UI inventory and reuse audit

Scope: all tracked first-party frontend source, styles and text configuration
were scanned for visual patterns, with targeted reading of representative interactions and styles; this is not a line-by-line code review. Lockfile, generated `next-env.d.ts`, image assets,
dependencies and build output are inventory-only, not inspected as source.
The remaining repository is inventoried by area below, not reviewed line by
line for visual extraction. No environment files or footage were read.

## Extraction decisions

Existing `primary` and `secondary` classes recur across account, session,
comments, uploads, team, admin, playbook, saved views and clip actions. The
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
shared form-field validation, asynchronous save feedback, dialogs and table
actions after their behaviors and focus/ownership contracts are aligned.
There is no generic skeleton loader yet: existing screens use distinct status
and empty-state semantics and should not be made visually similar at the cost
of misleading state. A screen scaffold is provided instead.

## Frontend per-file disposition

Paths in this table are relative to `frontend/`; routes and CSS are under `app/`.

| File | Disposition |
| --- | --- |
| `features/accounts/account-access.tsx` | Shared Button for primary action; auth state stays local. |
| `features/accounts/account-session.tsx` | Session context, no visual primitive. |
| `features/accounts/admin-console.tsx` | Reused standard actions; forms and audit tables stay domain-specific. |
| `features/library/all-plays.tsx` | Library filters and player-specific layout; preserve. |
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
