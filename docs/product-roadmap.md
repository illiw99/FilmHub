# Self-hosted team film platform

Build an original team film platform inspired by common coaching workflows in
Hudl and WatchGameFilm. Current starting point: local, single-library development
app. Priority: video uploads, transcoding and reliable playback for a flag football
team on a home server, behind an existing Nginx reverse proxy.

## Implemented first slice

- Upload MP4/WebM, browse film, play and seek in the original video.
- Create persistent per-film clips with title, start/end seconds, tag and notes.
- Mark times in the player and replay saved segments with automatic end pause.
- SQLite-backed API tests and Alembic upgrade/downgrade tests.

## Hosting foundation implemented

Durable background CPU transcoding to fast-start H.264/AAC MP4, processing status,
retry, restart recovery, originals retained, upload progress, and a separate
production Compose stack behind existing Nginx. Proxy authentication protects the
site and API; trusted-proxy coach/player authorization is implemented. Invitation-only
application accounts and maintainer administration are implemented as an opt-in
mode; see [account setup](accounts.md). Deployment is not performed.
Resumable uploads, adaptive HLS and hardware encoding remain future work.

## Proposed delivery stages

1. Film organization: games/practices, dates, seasons, search and filtering.
2. Team access: invitation-only accounts, team memberships, private libraries,
   authenticated media access and a separate maintainer console. Launch with one
   team while enforcing team boundaries underneath; see the confirmed decision below.
3. Play breakdown: editable/deletable clips, structured football tags, playlists,
   assignment and player comments; determine drawing and multi-angle needs.
4. Hosting: durable storage/backups, TLS deployment, quotas and upload limits,
   background transcoding, thumbnails and resumable uploads where justified.
5. Sharing and analytics: scoped sharing, permissions, player review and reports.

Do not expose the current unauthenticated development API as a private team
service. Team hosting requires stage 2 and the relevant hosting work together.
No live database migration or deployment was performed for the first slice.

## Hudl workflow alignment

See [the Hudl workflow reference](hudl-workflow-reference.md). Game grouping and
previous/next uploaded-play navigation are implemented. Next workflow gaps are
batch uploads, explicit play order and a unified game-level list for uploaded
plays and timestamp ranges, followed by breakdown columns and playlists.

## Confirmed review requirements

One file per play, one angle, automatic next-play progression. Batch uploads,
persisted editable order, keyboard controls, per-play comments and trusted-proxy
coach/player authorization are implemented. New breakdown fields are deferred.
The home server uses existing Nginx authentication; no social feed or public
profile functionality is planned.

## Confirmed account and team direction (2026-10-21)

Launch with one team, but design account and data ownership for multiple teams
from the start. The first account implementation follows this direction in opt-in accounts mode.
No live migration or deployment is authorized by this documentation.

### Team boundaries

- Keep user accounts separate from team memberships. Coach/player roles belong
  to a membership so the same user can eventually have different roles in
  different teams.
- Associate games, film, clips, comments and invitations with a team, directly
  or through an enforced parent relationship. Enforce team access in every
  relevant API operation, including uploads, playback, downloads and background
  processing; hiding items in the interface is insufficient.
- Initially provision one team and keep team creation and switching out of the
  everyday interface. Later add team creation, switching and membership
  management without redesigning account identity or film ownership.
- Include cross-team isolation checks from the first implementation, even while
  the normal interface serves only one team. Plan a migration that assigns
  existing library data to the initial team without losing footage or metadata.

### Invitation-only account experience

Provide a proper sign-in page, persistent sessions that work in iOS Safari,
logout and password reset. Registration requires an expiring, single-use
invitation tied to an email address and team. Support cancelling/resending
invitations, disabling accounts and revoking sessions. No public self-registration
is planned. The transition from Nginx identities is documented in [account setup](accounts.md).

### Separate maintainer administration

Provide an admin console for application maintainers, separate from coach tools.
Maintainer privileges are global and separate from team membership; they should
not automatically grant access to every team's footage. Coaches organize team
film; maintainers manage accounts, invitations, roles and application operations.

Keep an audit history of administrative and destructive actions, recording the
actor, time, action and affected team/record. Keep operational diagnostics for
upload failures, processing failures and application errors separate from that
history. Audit history should be append-only through the application. Never log
passwords, invitation/reset tokens or session secrets; define retention before
release.

### Details to settle during implementation planning

- First version: maintainers issue invitations and manage roles; coaches manage film.
- Optional SMTP or manual links; invitations expire after 48 hours and reset links after one hour. Session lifetime is configurable.
- Maintainer two-factor authentication, one-time initial account setup and
  protection against removing the last active maintainer.
- Audit visibility, retention and any exceptional maintainer access to team film.
- HTTPS hosting and the transition from existing proxy authentication.

## Film session organization

Games are presented as film sessions: Match, Training, Camp or Other, with event,
participants, actual date, notes and multiple free-form tags. No purpose/scouting
field. Session creation/editing, tag suggestions/filtering and bulk organization
of ungrouped plays are implemented. See [film sessions](film-sessions.md).
Migration0008 is required; no live migration was performed during implementation.
