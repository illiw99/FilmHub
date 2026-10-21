# Film sessions

Film sessions organize uploaded plays from matches, training, camps or other
activities. Each has an optional competition/event (for example FLA2026),
teams/participants, a played/recorded date, notes and multiple arbitrary tags.
There is no scouting/purpose field. Tags are descriptive and do not grant access.

Coaches can create a session from the library or edit its details from the viewer.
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

## Organize existing uploads

Open **Organize ungrouped uploads** in the library, select individual plays or
Select all, choose an existing destination or create a new session, then select
Assign plays. A batch supports up to 1,000 selected plays. Existing destination
play order stays unchanged, and selected source plays append in their saved order.
The assignment validates the entire selection before writing; unavailable or
other-team records do not cause partial assignment. Deleting plays are excluded
from the selector and rejected by the API.

## Existing installations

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
