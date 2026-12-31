# Accounts and maintainer administration

Application accounts are available with `AUTH_MODE=accounts`. Existing development
and trusted-proxy modes remain supported; application login does not automatically
replace an existing installation's authentication. No live migration or deployment
has been performed.

## Account model

One account can belong to several teams. Its name, login, photo and personal
details are shared; roles, member tags, sessions, videos, discussions, playbooks
and filter presets are team-specific. A member on **Herren** can be a coach on
**Damen** without getting coach controls on Herren. The server checks membership
and role on each request, including video playback.

### Switch teams and choose a default

- Open the team dropdown beside **Film Hub**. The check marks the current team;
  **Default team** marks the one that opens at sign-in. Choose a team to open
  its starting view, usually **Sessions**. Finish uploads and save edits before switching.
- Under **My profile → Preferences → Default team**, choose the team that should
  open on your next sign-in. This setting follows the account across devices.
  Changing it does not switch the team you are currently watching.
- The active team belongs to the login session. Reloading keeps it, and signing
  in on a second device does not change it. Other tabs sharing the cookie need
  to reload after a switch. Film Hub rejects requests carrying a stale team
  header instead of silently writing to another library.
- Open **My profile → My teams** to see your memberships and roles on a
  separate page (`/teams`). The current team is shown first. Select **Switch**
  on another team to open its library. If you have no team, choose **My teams**
  on the home screen to get started.
- Use **My teams → Join team** for a private, single-use code issued by a manager.
  Joining opens that team without replacing an existing default. Creating a
  team requires a club manager or platform maintainer.

## Clubs

Set up **DeLaSalle Saints** as one club. Create separate
**Herren** and **Damen** teams. A coach working with both needs two memberships,
not two logins. The switcher groups teams by club. Every film room,
filter, report and video remains scoped to **one** active team.

### Access levels

| Scope | Role | Permissions |
| --- | --- | --- |
| Team | Member | Watch film, filter clips, see Breakdown and Stats, and join discussions. Edit play data only if the team allows it. |
| Team | Coach | Member capabilities plus editing statistics, managing sessions and videos, drawings, moderation and team filters. |
| Club | Manager | Coach capabilities on **every active team in this club**, plus team setup, roster assignments, invitations, join codes and club history. |
| Platform | Maintainer | Manage global accounts, clubs, manager grants, invitations, team transfers and platform history. This does not grant film access by itself. |

Use **Shield → Clubs → Manager access** to appoint a club member as a
manager. Only maintainers can grant or revoke this access. No individual team
assignment is needed. A manager can switch to and choose a default from all
their club's teams. Explicit Member or Coach assignments remain in effect if
the manager grant is removed. Another club’s teams are unaffected.

To allow all members of **one team** to edit play statistics, open
**Clubs → Teams → Team settings → Member permissions**, enable
**Allow members to edit statistics** and save. This is off by default. It
does not grant video management, drawing, moderation or team administration.
Coaches and club managers can always edit. The API retains the value
`player` for Member; `manager` describes effective club access, not an
assignable team role. Development and proxy modes keep their single-library behavior.

### Session access

On the active team, a club manager can open **Team members → Team roster
→ Session access**. Choose a member, set the access level, check the
sessions, then **Save access**. Coaches and club managers keep their
existing rights and cannot be assigned here.

| Access level | Available actions |
| --- | --- |
| Upload only | Add local files to assigned sessions, one file per clip. Retrying a saved file gives a receipt. The operator cannot review film, import links or export data. |
| Analyst | Watch, tag and export assigned film, even with member editing off. Discussions and drawings are read-only. Administration, uploads, shared filters and deleting clips remain unavailable. |
| Member · full library | Restore normal team-wide membership, including the team's member editing setting. Confirmation is required. |

Use **Clear assignments → Save access** to revoke access to every session
while keeping the account restricted. A moved or trashed session loses
its assignments. Restoring it does not restore grants. Session copies have
their own IDs and need new assignments. The server checks new requests,
including video ranges and CSV exports. An open film room rechecks on
focus and every ten seconds while visible. Revocation cannot recall
files already downloaded.

### Role workspaces

Open **Team members → Team roster → Role workspaces** as a club manager.
Choose a role, select its tools and choose the starting view. You can edit
several roles before saving. **Reset this role** restores Sessions and
the default tools for the selected role. Save to apply it.

- Managers share the Coach view and retain access to team settings.
  Player covers ordinary team members. Assigned analysts have their own
  view. An upload-only operator always opens the assigned upload screen.
- **Clips** controls the cross-session library. For a Breakdown start,
  enable both Clips and Breakdown. Inside a session, playback and play
  data remain available. **Manage videos** and **Add clips** are separate
  coach tools.
- Your starting view applies when opening the home address or changing
  teams. A permitted link opens its requested view. If the view is
  hidden, a session link keeps its clip and a library link opens Sessions.

Tool choices change navigation. Use **Session access**, team roles and the
member editing setting to control actual access. For example, hiding Add
clips leaves a coach's existing upload permission intact.

### Personal layouts and playback

Migration `0036` adds a private workspace for each signed-in reviewer on
each team. Only that account can read or update it. Upload-only access,
development mode and proxy mode do not use it. Changing teams loads that
team's preferences. Returning to a clip still requires access to the
source session. An unavailable clip disappears from **Resume last clip**.

If two devices save at once, **Refresh** loads the newer settings and
discards the pending change. After a connection failure, keep the tab
open and choose **Retry**. Changes waiting to sync exist only in that tab.

### Setup and upgrade

1. Back up the database and media before upgrading. Migration `0023` creates
   **Default organization** and places existing teams there, without changing
   membership roles, files, sessions or selected teams. No club admins
   are inferred. If the server hosts unrelated clubs, split their teams **before**
   granting club admins access to the default directory and history.
   Migration `0024` creates one club membership for each existing
   team member or club admin per club. It preserves current team roles,
   active sessions and defaults. Review directory membership after splitting
   unrelated clubs: moving teams never removes existing club affiliations.
   Migration `0025` adds team retention and renames the untouched
   **Default organization** seed to **Default club**. The API still uses
   `/api/organizations`; the UI uses `/clubs` (`/organizations` links also work).
   Migration `0026` gives existing club administrators manager rights to
   **all teams of their clubs**, including their film. Review grants before
   upgrading. Old team managers become coaches, not automatic club managers.
   Pending manager invitations and outstanding join codes expire; issue new
   codes as needed. Downgrading does not recover old grants or credentials.
   Migration `0027` adds team filter presets. Downgrading removes those
   shared presets but does not touch personal filters in browsers.
2. Sign in as a maintainer. A freshly bootstrapped maintainer has no team
   membership. A teamless maintainer lands in **Admin console**, a teamless
   club manager in **Clubs**. With both, the platform takes
   precedence. Accounts with teams still land in their chosen team's film room.
3. Use the **team huddle icon** to open the club workspace (`/clubs`).
   When you manage one club, its name and crest appear directly. With more
   than one, use **Switch club**. The team picker in the top bar still
   controls which team’s film you’re watching. Rename the default club in
   **Settings**. Preview the club name and color before
   saving. Uploading or removing a logo takes effect immediately. To create another
   club, use the **shield → Clubs → Create club**.
   Add a color and optionally upload a still JPEG, PNG or WebP logo (5 MB,
   16 megapixels maximum). Logos keep their proportions and transparency,
   stored as a PNG up to 512 pixels on the longest side. Use a transparent
   PNG or WebP for a round crest. If an earlier upload was cropped, upload
   the original again to recover the edges. Teams can override the club
   logo and color under **Team settings**. The account theme remains personal.
4. Under **Teams**, select the settings icon next to a team to edit it.
   Preview the name and color, then choose **Save settings**. Use **Back to teams**
   to return to the list. Logo uploads and removals save immediately; removing
   a team logo restores the club logo if one is set. To move an existing team, a
   maintainer opens **Shield → Clubs → Team transfers**, selects the
   team and destination club and confirms **Move team**. Members, roles and
   film move together. Old invitation records and outstanding join codes are
   removed. Earlier audit events stay with the original club. Moving a
   team is not the same as merging it with another team.
5. Under **Members**, use **Add an existing account** to enroll someone in
   this club (maintainers only). Alternatively, use **Invitations** to
   invite a new account. **Assign team later** grants no film access. From
   **Admin console → Create member**, choose a club first and optionally
   a team. **No club** is for a platform-only account.
6. Use **Clubs → Teams → Herren → Add member**. Pick a member and role,
   then **Assign member**. Repeat for **Damen**. To join as a coach yourself,
   select your name marked **(You)** and **Coach**. Existing team roles
   can be changed under **Members**.
7. **Clubs → Members** shows everyone in the club, including people
   with no team. Expand a person to add a team or edit a role. If you entered
   through a specific team, **All members** clears the team filter.
8. The huddle opens club management and the shield opens platform
   administration. If you hold both roles, you have both shortcuts.

The directory includes club-only members. Removing their final team does not
remove their affiliation. To remove someone from the club, first
remove their team assignments and revoke club manager access, then
choose **Remove from club**. Their account and other clubs are retained.
Accepting a team invitation or join code also enrolls that person in the club.
Team transfers add the destination affiliation but retain the original one.
Pending club-only invitations are invalidated on downgrade to `0023`;
that version cannot represent membership without a team or admin grant.

Downgrading to `0022` removes the club structure, delegation, branding
and audit attribution. Restore a backup to recover those fields.

### Assign people without moving them

- **Existing account, manager:** open **My teams → Team members**,
  select the role under **Join code**, then **Create code**. Send it privately.
  Anyone with a signed-in account and this code can claim that role once within
  24 hours. Never share a coach code publicly. The recipient chooses
  **My teams → Join team** and pastes the code. Joining cannot overwrite an existing role.
- **Existing account, maintainer:** in **Admin console → Users**, choose the
  **Memberships** icon beside the team. If needed, use **Add to club**
  first. Select the club, **Add team** and a role, then
  choose **Assign team**. Leave **Replace current team instead** unchecked to
  keep the original team. A replacement is only offered for a single membership;
  it clears that membership’s tags and signs the account out.
- In the roster row, select a membership before editing its role or tags. When
  filtering by team, role and tag, one membership must match all three. Removing
  a membership does not delete the account or its other memberships. If the
  selected team is removed, Film Hub falls back to a remaining membership or
  shows the no-team screen.
- **New account:** invite or create a member as described below. An invitation
  to create an account is different from a code to join with an existing login.

Migration `0022` backfills defaults and active sessions with the team the
previous version selected. It retains existing roles and film ownership.
Downgrading to `0021` drops team choices and join codes and converts manager
roles to coach; restore a backup if the original choices need to be recovered.

### Profile

Select your photo or initials in the top right to open **My profile** (`/profile`).
The account header keeps **Edit profile**, **My teams** and **Log out** together
across the profile tabs. Administration is in the top bar, not the profile. On phones, the exit icon signs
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

From the shield, maintainers can open **Admin console** to invite people, change team roles,
grant/revoke maintainer access, disable accounts, revoke sessions and issue reset
links. The last active maintainer cannot be disabled or demoted. Only maintainers
can manage accounts globally. Managers in account mode can invite or create members and coaches using **My profile → My teams → Team members**. A coach without other administrative roles can view the roster but cannot onboard or edit people.

The maintainer console has its own address, `/profile/admin`. The team’s
**Team members** page is at `/profile/team`. Reloading the page stays in
the selected workspace. From the roster, browser Back returns to **My teams**,
then **My profile** and the original clip if that is how you arrived. **Back to Film Hub** returns to the film room directly, or
to Sessions when you opened the management page from a bookmark.
A direct link does not grant access: you still need the corresponding role.

## Working in the console

The **shield** is for platform accounts, security, club lifecycle,
manager grants, team transfers, invitation oversight, platform history and
system operations. The **team huddle icon** is for team creation, club branding,
membership, assignments, sending invitations and club history.
Both workspaces check permissions separately on the server. Refreshing or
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

**Create member** creates an account directly with an email and password.
The login email is unique across Film Hub. Directly created accounts start
with an empty name. Until a name is added, shared rosters and author credits
use a short member reference instead of exposing the login email. The member
or a maintainer can add the name later. Invitation sign-up still asks for a name.

The default **No club** creates a standalone account with no team, role or
film access. Pick a club to enable team selection. Leave **Assign team later**
selected for club membership alone. A team role only appears after you choose
a team. Passwords require at least 12 characters. The member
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
to another membership. Coaches and members cannot read the admin roster or edit tags.
Migration `0018` initializes existing memberships with an empty tag list.

## Moving or copying a session

Open the session on the source team and choose **Edit session details →
Move or copy**. Choose an active destination in the same club and confirm.
Save edits and finish uploads first. Wait for videos to finish processing or
deleting. This does not change memberships, sign-in defaults or team playbooks.

- **Move** transfers the complete session. Its original team loses access;
  the session and play IDs stay the same.
- **Copy** keeps the original and creates an independently editable session
  with new IDs. Both include the video order, play data, clips, comments,
  drawings and author credits. Statistics are calculated from each team's
  own play data. Immutable media uses hard links on the same volume; deleting
  either copy does not remove the other. If storage cannot link the files,
  copying fails instead of silently duplicating the footage.

In account mode, club managers and maintainers with coach or manager access
on the source can select any
active destination in that club. Both actions are audited. To see the result,
switch to the destination team if you are a member.

## Removing and restoring sessions

A coach or club manager with access to the active team can move a session
to **Session Trash**. In the Sessions list choose the row’s pencil, or open
the session and edit its details. Choose **Delete session**, check that the
saved title and number of clips match, then confirm **Move to Trash**.
Finish uploads and save any work you need first. If another editor has
changed the session or its clip list, refresh and check it again.

The session and its clips disappear from active lists, playback links,
search, reports and editing. The team keeps its media, order, stats, notes,
comments and drawings during retention. A separate copy in another team is
not affected. Retained files still take up disk space.

To undo this, open **Sessions → Session Trash**, find the session by name,
week and clip count, and confirm **Restore session**. The server allows
restoration for 30 days from the removal timestamp, not through the end
of the displayed calendar day. Restoring a team does not automatically
restore sessions that had already been moved to Session Trash.

The worker permanently removes expired sessions, including their original
and playback files. Worker downtime can delay cleanup, not extend the
restore deadline. Trash is not a backup. Deleting individual videos from
**Manage videos** is still permanent. Restore or finish purging retained
sessions before downgrading below migration `0031`.

## Removing and restoring teams

- Choose **Clubs → Teams → team settings icon → Move to Trash**.
  Only club managers and maintainers may do this. Check the team name and
  deadline in the confirmation. The team immediately disappears from active
  libraries, and its film, records and team permissions become inaccessible.
  Sessions, videos, discussions, team branding and assignments are retained.
  Pending team invitations and join codes are revoked and do **not** reactivate.
- To undo the removal, choose **Clubs → Trash → Restore team** before
  the displayed deadline. The server enforces exactly 30 days from the
  removal timestamp in UTC. A restored team can resume pending work. The
  worker may finish an in-flight conversion while the team is hidden.
- At expiry, the worker permanently cleans up team-owned files and records.
  An offline worker delays physical cleanup but does not extend the restore
  window. A failed cleanup is retried and a partially purged team cannot be
  restored. Users, club memberships, other teams and audit events survive.
  This is not a backup. Back up the database and media before deployment.
  Downgrading below `0025` requires first restoring or purging every trashed team.
- The retention window applies to the **team Trash** workflow, not individual
  video deletion, club deletion, a merge, or the legacy empty-team deletion API.

### Deleting a club or merging teams

**Shield → Clubs → Delete club** is a maintainer-only action. Active teams
(including **Initial team**) and teams still in Trash block it. Move the teams
to another club, or restore and move them, or wait for cleanup to finish. A
club deletion removes its branding, directory links, manager grants and
invitations, not the user accounts or platform audit. To keep the current club
and its film, just rename it under **Clubs → Settings** instead.

In **Shield → Clubs → Team transfers**, select the source, choose a
different destination team **in the same club** and confirm **Transfer
and delete**. The source
team’s members (including roles and tags), games, videos, and playbook entries move
to the destination; stored video files stay in place. Existing source-team invitations
and unused source join codes are invalidated. If a member already belongs to both
teams, the destination role and tags win; the transfer does not elevate access.
Default and active team choices pointing at the removed team follow the transfer.
Matching playbook choices are combined. The transfer and deletion are recorded in the audit history.

The first maintainer is bootstrapped with a configured email and prompted password.
An invited member chooses their own name and password using their single-use link;
a directly created member receives the chosen password privately. Club managers can create
members and coaches on the active team. Existing accounts cannot be moved
or attached by a coach; ask a manager for a join code or a maintainer for an assignment.

## Invitations and email delivery

Under **Clubs → Invitations**, choose a team or **Assign team later**.
Maintainers can also open this workflow from **Shield → Invitations**. As a manager
select **My profile → My teams → Team members**. Enter the recipient's email and role, and
send an invitation. When SMTP is configured and delivery succeeds, the recipient
receives it by email. If delivery is unavailable or fails, copy the link and send
it privately yourself. The recipient
enters their own name and password; there is no public account registration or
need to distribute passwords. Links are single-use and expire after 48 hours.
A manager's replacement invitation invalidates earlier invitations for that email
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
acceptance, member/coach permissions, video seeking, uploads and session revocation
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

**Admin console → Audit history** includes every club and global
operations. Select **Platform only** to isolate platform events (such as
sign-ins and account changes), or select a specific club. Each scope
is filtered on the server before the 500-event limit. Search and team filters
narrow the returned set.

**Clubs → Audit history** is a separate, server-authorized view.
The selected club sees activity in its own teams, including assignments,
invitations and team moves, not other clubs or platform security events.
Private film and discussion content is omitted from this view. The actor,
timestamp, action and target identify the event. Club ownership is
recorded at write time. Old events for deleted or unidentified teams remain in
platform history, as do account-only events. Moving a team does not grant its
new administrators access to old history.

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
history**, including after a play is removed. Members and regular coaches cannot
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

Maintainer two-factor authentication is not implemented in this version.
Do not treat application audit records as tamper-proof against database operators.

# Session lifetime

Account sessions expire after 30 minutes without foreground user activity and
no later than 14 days after sign-in. The idle deadline is stored in the database,
so it applies across browser restarts and tabs. Normal API reads and background
polling do not extend it. Visible-tab interaction, including watching a video,
renews the idle deadline. Sessions that existed before idle tracking was added
are expired by the migration and require a new sign-in.

### Comment deletion

Coaches and managers can remove comments in their own team. In
accounts mode, a member can also remove their own new comments: ownership is
bound to their immutable account ID, not their displayed name. Comments created
before migration 0019 have no verified account owner and can be removed only by
a coach or manager. In proxy mode player identities do not provide an
immutable account ID, so only coaches can delete comments; development mode
uses its local coach identity. Deleting a user leaves existing comment text
and display attribution intact but clears its owner ID.
