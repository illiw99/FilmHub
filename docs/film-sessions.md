# Film sessions

Film sessions organize uploaded plays from matches, training, camps or other
activities. Each has an optional competition/event (for example FLA2026),
teams/participants, a played/recorded date, notes and multiple arbitrary tags.
There is no scouting/purpose field. Tags are descriptive and do not grant access.

Coaches can create a session from the library and rename it in the viewer's upload
panel. The viewer shows a compact session summary next to its top-bar title,
without a separate session-details section above the clips.
Leave the title blank to generate one from event, participants and ISO date; if
all are empty it uses the session type. Custom titles remain supported. Dates on
cards refer to the actual activity, not the upload date. Session sorting uses that
date when available and otherwise the creation timestamp.

Tags can be entered with Enter, the Add tag button, or commas. Suggestions come
from the current team's saved sessions. Tags are trimmed and duplicates ignored
case-insensitively; each session supports up to 20 tags of 40 characters each.
Search includes titles, events, participants, notes and tags. Session type and
multiple tag filters can be combined; multiple tags match sessions containing all
selected tags. Clear filters to see ungrouped uploads again.

Coaches use the **Upload plays** icon in the viewer's top bar to open the file
chooser directly. Selecting files reveals the queue for reviewing order and
starting the upload; cancelling leaves the existing queue unchanged.
Creating a session opens the upload panel automatically. Uploads go to the current
session. The panel also includes a Game title field and Save title button for
renaming that session while keeping its other details and selected upload files.
When viewing ungrouped clips, uploads remain without a session until assigned
from the library, and there is no game title to edit.

## Organize existing uploads

Open **Organize ungrouped uploads** in the library, select individual plays or
Select all, choose an existing destination or create a new session, then select
Assign plays. A batch supports up to 1,000 selected plays. Existing destination
play order stays unchanged, and selected source plays append in their saved order.
The assignment validates the entire selection before writing; unavailable or
other-team records do not cause partial assignment. Deleting plays are excluded
from the selector and rejected by the API.

## Clip list and play information

After choosing a session, Clips shows a compact table in saved playback order:
Play, Down & Distance, Formation, O# Call, D# Call, Result, Tags, and Comment.
Select a play row to watch it; the active row is highlighted. On narrow screens,
scroll the table horizontally to see every column. Search matches titles and
play information without changing the full playback order.

Selecting a play immediately shows its information beside the video on wide
screens or beneath it on smaller screens. Coaches edit and save directly;
players see read-only information without an Actions column. O# Call is the offensive
play name; D# Call is a separate defensive call (for example Double). Formation
and calls suggest names already used in the team's library. Down is optional
(1–4 or PAT), distance is optional nonnegative yards, and tags are comma-separated
(up to 20, each up to 40 characters). All fields may be left blank. The Comment
column is a shared coaching note, separate from stored team discussion and the
upload's original notes. The viewer uses the play information panel for comments;
it has no separate Comments or Manage clips tabs. Assign plays to sessions from
the library's organization tools.

Migration `0009` adds these fields with empty defaults while retaining existing
films, media files, order, and comments. The coach-only
`PATCH /api/films/{id}` endpoint updates supplied fields within the current team.
The API stores PAT as down `0`; regular downs remain `1`–`4`, and `null` clears
the field. PAT uses the existing integer column and requires no new migration.
Apply it through the normal backend startup workflow before using this UI;
no live migration was run during implementation.

## Existing installations: session migration

Migration `0008` adds session metadata to existing game records without moving or
deleting footage, changing team ownership or changing saved film references.
Existing games default to Match, with empty tags and no activity date. Existing
ungrouped uploads remain ungrouped until a coach assigns them.

The existing internal Game model, `/api/games` endpoints and film `game_id` remain
compatible. Session editing uses `PUT /api/games/{id}`; bulk assignment uses
`POST /api/films/assign-session`. Team scope and coach permissions apply to both.

No live migration was performed during implementation. Rebuild the Dev Container
(or restart/rebuild the backend through the existing host Docker workflow) to run
the startup migration before using the new fields. Database and video volumes
must be retained. SMTP and account settings do not change.
