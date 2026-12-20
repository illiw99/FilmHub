# Accounts and maintainer administration

Application accounts are available with `AUTH_MODE=accounts`. Existing development
and trusted-proxy modes remain supported; application login does not automatically
replace an existing installation's authentication. No live migration or deployment
has been performed.

## Account model

One initial team owns the existing library. Users have separate team memberships
with coach/player roles. Games and films carry team ownership; clips and comments
inherit it through their film. Every team API operation, including playback,
checks that ownership. A global maintainer manages accounts and invitations but
needs a team membership to view its library. The first maintainer receives a
coach membership during bootstrap. In the maintainer console, **Teams** creates and renames a team. **Users** shows the assigned team and role. Transferring an account ends its active sessions. On its next login the account opens the new team’s library. The old team keeps its games and footage.

Select your photo or initials in the top right to open **My profile** (`/profile`).
The account header keeps **Edit profile**, management tools for your role and
**Log out** together across the three tabs. On phones, the exit icon signs
you out. Use the camera on your avatar to upload or replace a JPEG, PNG or
WebP photo (still image, up to 5 MB and 16 megapixels). When a photo is set,
**Remove photo** restores your initials.
Only a square 256×256 copy is stored in the database, not the original file.
Photos belong to the signed-in identity, not the team. In account mode,
**Security** lets you change your password.

Change the language in the top bar. The moon or sun between the language
selector and your avatar switches between light and dark mode without
changing your colors. Open **My profile → Preferences → Color scheme** to
choose a palette. Each preview shows the same
screen in light mode on the left and dark mode on the right. Choosing a palette
keeps the active mode. Both preferences are saved in this browser.

### Editing your profile

Open **Profile → Edit profile** to update your first name, last name, optional
jersey number and position, or sign-in email. Use the first name field alone
if you go by a single name. Compound names are supported: “María José” and
“de la Cruz” stay in their respective fields after saving. Film Hub joins the
two parts with one space for display in the roster, new comments and drawings.
Historical author credits are not rewritten. The combined name is limited to
120 characters. A name change updates initials but does not change your login.

Jersey numbers accept one to three digits and keep leading zeros such as
**00**. Position accepts up to 60 characters, for example **QB / Safety**.
Clear either field and save to remove it. These details belong to your account,
not your team role. They do not grant access or change any plays.

Migration `0020` adds profile photos. Migration `0021` adds optional name
parts, jersey numbers and positions. Existing display names are preserved;
the editor suggests an editable split without writing it back when you
change only another field.

Changing the email requires the current password and takes effect immediately:
use the new address for the next sign-in and password reset. The current session
stays open, other sessions end, and old password-reset links stop working.
Check the spelling before saving. The address must not belong to another
account or be reserved by an active invitation. A username-only login can be
kept when editing the name, or replaced with a valid email address.
Development and proxy identities are managed outside Film Hub.

From the profile, maintainers can open **Admin console** to invite people, change team roles,
grant/revoke maintainer access, disable accounts, revoke sessions and issue reset
links. The last active maintainer cannot be disabled or demoted. Only maintainers
can manage accounts globally. A coach in account mode can invite or directly create members for their own team using **My profile → Team members**. Players cannot create or invite accounts. A coach cannot access the maintainer console or change existing members through this screen.

The maintainer console has its own address, `/profile/admin`. The coach’s
**Team members** page is at `/profile/team`. Reloading the page stays in
the selected workspace. Browser Back steps through **My profile** to the
original clip. **Back to Film Hub** returns to the film room directly, or
to Sessions when you opened the management page from a bookmark.
A direct link does not grant access: you still need the corresponding role.

## Working in the console

Choose **Users**, **Create member**, **Teams**, **Invitations**, **Audit history**
or **Operations** from the same tab strip on desktop and phone. Refreshing or
bookmarking a section keeps it selected (for example, `/profile/admin?section=audit`).
Changing tabs replaces the current entry, so Back does not step through every
tab. The URL does not store passwords, search text, draft edits or issued links.

In **Users**, search by name or email and filter by team, role, account status
or member tag. Use **Filters** on smaller screens. The count shows matching
accounts out of the full roster. Each account has direct buttons for enabling
or disabling access, signing out all sessions and issuing a password reset link.
Check the account in the confirmation before proceeding. Team role and global
maintainer access are separate controls.

**Audit history** lets you search recent changes. **Operations** shows email
delivery status and processing failures, separately from the account log.

## Creating and updating members

**Create member** creates an account directly with an email,
password, team and role. Passwords require at least 12 characters. The member
can sign in immediately using the email and password. Share credentials privately.
Alternatively, use **Invitations** to email an invitation so the recipient chooses
their own password. SMTP must be configured for automatic delivery; otherwise copy
and share the single-use invitation link privately.

### Editing a member

In **Admin console → Users**, select the pencil on the member’s initials
(**Edit user**). Check the login shown at the top before making changes.
Team, team role, maintainer access, account status and tags are still edited
directly in the roster.

- **First name** and **Last name** control the displayed name. You can also
  change or clear **Jersey number** and **Position**. None of these edits
  signs the member out.
- **Login email** replaces the address used for sign-in and password resets.
  Existing username-only accounts can keep their username when changing a
  name or password, or switch to a valid email address. The new address
  cannot already belong to an account or an outstanding invitation.
- **Change password** lets you set a new password of at least 12 characters.
  Enter it twice. Existing passwords are never displayed. To let the member
  choose their own password instead, use **Reset link** in the roster.
- **Profile photo** changes are confirmed and saved separately, even if you
  later cancel the form. You can upload, replace or remove a photo. Other
  people’s images are not shown to maintainers. The usual file and image
  size limits apply.

To change an email or password, enter **your own maintainer password**.
**Save changes** applies profile details, login and password together. A login
or password change ends the member’s sessions and invalidates outstanding
password-reset links. When editing your own account, your current session
stays open. If a change conflicts with another edit, refresh the roster and
reopen the account to review the current details.

Maintainers can assign up to 20 comma-separated member tags (1–40 characters
each, unique ignoring case) and filter the roster by tag. Tags belong to the
displayed team membership, not the user globally. Transferring a membership clears
its tags; the transfer audit records the removed tags. Tag edits are audited and
reject stale updates. Drafts retain the membership and version seen when editing
began, even when the roster refreshes. If another maintainer edits those tags,
reload to compare the saved tags with the preserved draft, then explicitly choose
whether to replace them. Another intervening edit is rejected again. A draft for
a transferred or removed membership is kept for reference but cannot be applied
to another membership. Coaches and players cannot read the admin roster or edit tags.
Migration `0018` initializes existing memberships with an empty tag list.

## Deleting a team

In **Teams**, choose a different destination team and confirm deletion. The source
team’s members (including roles and tags), games, videos, and playbook entries move
to the destination; stored video files stay in place. Existing source-team invitations
are invalidated. Transfers are rejected if a member already belongs to both teams; resolve that conflict before retrying.
Matching playbook choices are combined. The transfer and deletion are recorded in the audit history.

A player or coach is a team role; maintainer is a separate application-wide flag.
The first maintainer is bootstrapped with a configured email and prompted password.
An invited member chooses their own name and password using their single-use link;
a directly created member receives the chosen password privately. Coaches may create
players or other coaches for their own team only. Existing accounts cannot be moved
or attached by a coach; contact a maintainer instead.

## Invitations and email delivery

In the maintainer console, select Invitations and choose a team, or as a coach
select **My profile → Team members**. Enter the recipient's email and role, and
send an invitation. When SMTP is configured and delivery succeeds, the recipient
receives it by email. If delivery is unavailable or fails, copy the link and send
it privately yourself. The recipient
enters their own name and password; there is no public account registration or
need to distribute passwords. Links are single-use and expire after 48 hours.
A coach's replacement invitation invalidates earlier invitations for that email
in the same team; invitations belonging to other teams remain valid. Maintainers
can cancel invitations in the maintainer console. A link is displayed only when issued and is
not recoverable from the invitation list.

Use **Reset link** next to an account when someone forgets their password. Send
that one-hour, single-use link privately. Resetting a password revokes all the
account's sessions. The public reset request always gives a generic response;
without SMTP, a maintainer must issue and send a reset link manually.

## Prepare an existing home installation

Back up the database and matching film volume before the schema change. The
migration assigns existing games and footage to the initial team; it does not
move or delete video files. Existing Nginx usernames do not become application
accounts automatically: invite those users after creating the maintainer.

Review configuration using `.env.home.example`; never commit credentials. Set:

- `AUTH_MODE=accounts`
- `FILMHUB_ORIGIN` to the exact HTTPS website origin (no trailing slash)
- `AUTH_COOKIE_SECURE=true` (required for normal HTTPS hosting)
- `AUTH_SESSION_DAYS=14`, or your chosen session lifetime

Apply the reviewed schema using your normal maintenance procedure. The home
backend startup command runs Alembic, so restarting an updated stack applies
migrations. Do this only during an authorized maintenance window. After the
schema is ready, bootstrap the first maintainer from a **host terminal**:

```bash
docker compose --env-file .env.home -f compose.home.yaml exec backend \
  python -m app.accounts bootstrap --email maintainer@example.com --name Maintainer
```

The command prompts for a password; it is not placed in shell arguments. It
refuses to bootstrap when an active maintainer already exists.

Install the [Film Hub security headers](security-headers.md) at the HTTPS proxy before
using the Nginx example. The guide includes per-host Nginx Proxy Manager steps.

For application accounts, use `deploy/nginx-filmhub-accounts.conf` inside the
existing HTTPS server block instead of the proxy-identity snippet. Remove
inherited Basic Auth for both locations so login and invitation links can open.
Keep uploads and media going directly to FastAPI through `/backend/`; do not
forward uploads through Next.js. Keep the Docker ports on localhost. For a Docker
Nginx installation, use the existing network override and substitute the upstream
names as described in [home-server.md](home-server.md).

Validate Nginx configuration before reload. Test sign-in, sign-out, invite
acceptance, player/coach permissions, video seeking, uploads and session revocation
on the actual HTTPS hostname and iOS Safari before sharing links.

## Local Docker setup (no Nginx or SMTP needed)

From a **host terminal** in the project folder, run:

```bash
bash scripts/setup-local-accounts.sh
```

The script uses `compose.yaml` plus `compose.accounts.yaml`, rebuilds/starts the
existing application services, waits for health checks, and prompts for your
maintainer email, display name and password. It keeps the same Compose project
and database/video volumes. Backend startup applies the schema migration to that
database. If a maintainer already exists, it skips account creation.

Open **http://127.0.0.1:3000**, sign in and select **Admin console → Invitations**.
Use your configured `WEB_PORT` instead if changed. You can distribute the generated
links privately without SMTP. There is no preset username or password.

The Dev Container configuration includes the same accounts override, so later
container rebuilds keep account login enabled. For subsequent host commands use:

```bash
docker compose -f compose.yaml -f compose.accounts.yaml up -d --build
```

Docker commands must run on the host: the editor container has no Docker socket.
If bootstrap was interrupted, rerun the setup script; never reset the volumes.

The override forces `AUTH_MODE=accounts` and `AUTH_COOKIE_SECURE=false` for local
HTTP regardless of a previous development-mode setting in `.env`. Use the same
hostname for web and API: `127.0.0.1:3000` with `127.0.0.1:8000`. Cookies use
SameSite=Lax; mixing localhost with 127.0.0.1 breaks authenticated cross-origin
playback. Local ports remain bound to localhost; this does not enable LAN/iOS
access. For shared HTTPS hosting, use the home configuration above with secure
cookies instead of this local override.

## Optional SMTP

Configure `SMTP_HOST`, `SMTP_PORT` (587 by default), `SMTP_FROM` and, if required,
`SMTP_USERNAME`/`SMTP_PASSWORD`. `SMTP_STARTTLS=true` enables encrypted SMTP
submission. Passwords stay in private environment configuration. Invitation and
maintainer-issued reset links are still available for manual distribution;
public password-reset requests send email when SMTP is configured.

## Logs and current limits

The console separates append-only application audit events from processing and
email delivery diagnostics. Audit events contain actor, action, affected record,
team and timestamp. Upload, deletion-request and play-information events also
snapshot the authenticated person's name and play title. Stable account IDs
remain available even if a person later changes their name. Proxy mode uses
the trusted proxy username; development mode records the shared `dev-coach`
identity rather than identifying individual people.

`film.upload` records the accepted upload's original filename, byte size, type
and session. It means the upload was saved, not that video processing completed.
`film.delete` records a deletion request and its play/file details; the worker
removes files later. Repeated requests while already deleting add no extra event.
`film.metadata.update` records only changed fields with before/after values,
including calls, down/distance, tags and the play comment. Unchanged saves and
rejected operations create no film audit entry. Each event commits in the same
database transaction as its operation and survives removal of the film record.
Maintainers can search names, play titles, actions and details under **Audit
history**, including after a play is removed. Players and regular coaches cannot
read this application-wide history.

Migration `0010` adds actor-name snapshots and structured audit details without
removing existing history. Apply it through the normal backend startup workflow
before running this version; no live migration was run during implementation.
Audit records do not collect passwords or raw invitation/session/reset tokens.
The console shows the newest 500 audit events. There is no audit deletion API.
Plan storage retention through an operator-reviewed backup/archive procedure;
no automatic deletion of audit history is enabled. SMTP delivery status is only
an in-memory indicator of the latest attempt and resets on application restart;
processing failures are read from the durable film records.

The built-in authentication throttle is bounded and process-local: 10 failed
login attempts per email address per 15 minutes, plus a coarse 300-operation peer
budget per 15 minutes across public login/reset/invitation endpoints. Successful
login clears that account's failure counter; logout is not throttled. Forwarded
client-IP headers are not trusted. For wider use, configure per-client edge limits
at the trusted proxy; multiple backend workers require a shared limiter.

Maintainer two-factor authentication, account recovery beyond a maintainer-issued
reset, and a team switcher are not implemented in this version.
Do not treat application audit records as tamper-proof against database operators.

# Session lifetime

Account sessions expire after 30 minutes without foreground user activity and
no later than 14 days after sign-in. The idle deadline is stored in the database,
so it applies across browser restarts and tabs. Normal API reads and background
polling do not extend it. Visible-tab interaction, including watching a video,
renews the idle deadline. Sessions that existed before idle tracking was added
are expired by the migration and require a new sign-in.

### Comment deletion

Coaches and account maintainers can remove comments in their own team. In
accounts mode, a player can also remove their own new comments: ownership is
bound to their immutable account ID, not their displayed name. Comments created
before migration 0019 have no verified account owner and can be removed only by
a coach or maintainer. In proxy mode player identities do not provide an
immutable account ID, so only coaches can delete comments; development mode
uses its local coach identity. Deleting a user leaves existing comment text
and display attribution intact but clears its owner ID.
