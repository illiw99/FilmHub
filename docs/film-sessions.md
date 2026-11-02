# Film sessions

Film sessions organize uploaded plays from matches, training, camps or other
activities. Each has an optional competition/event (for example FLA2026),
teams/participants, a played/recorded date, notes and multiple arbitrary tags.
There is no scouting/purpose field. Tags are descriptive and do not grant access.

## Session links and browser navigation

The library lives at `/`. Sessions have URLs `/sessions/<id>?play=<play-id>`;
unassigned clips use `/sessions/ungrouped?play=<play-id>`. Opening a session adds
one browser-history entry. Selecting clips, next/previous playback and automatic
advance replace that entry, so Back returns to the library and Forward restores
the last selected clip. The Library button goes back to the library entry when
available, or opens `/` when arriving from a shared link.

Navigation retains the loaded library and filters without reloading the page or
refetching the library. Refreshing or opening a shared link loads the requested
session/play, retaining the selection through sign-in. Missing or inaccessible
sessions show an unavailable message. Missing clips fall back to the first play
in that session with a notice and corrected URL. Existing account/team access
checks still apply, and shared links do not start playback automatically.

Browser regression checks are in `scripts/check-navigation.cjs`. Build the
frontend, then run it on loopback port 3100 with no competing `.next` writer:

```bash
cd frontend
npm run build
npm run start -- --hostname 127.0.0.1 --port 3100
```

In another terminal at the repository root, install the optional browser test
runner outside the project (no application dependencies change):

```bash
npm install --prefix /tmp/filmhub-browser-check --no-package-lock playwright
/tmp/filmhub-browser-check/node_modules/.bin/playwright install chromium
NODE_PATH=/tmp/filmhub-browser-check/node_modules node --test scripts/check-navigation.cjs
```

Chromium requires its usual system libraries. The checks mock API/video responses
using synthetic fixtures and do not upload files or change a live library.

## Creating sessions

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

The video heading shows the selected play's position in the full name order,
for example **12 / 48**, aligned beside the review star. The timeline has a slim
progress track, smooth updates during playback, compact minute/second labels and
the fullscreen button on its right. The existing speed selector supports 0.25×–2×;
the repeat icon loops the current play instead of advancing. A small line below
the replay controls lists shortcuts: **Space** play/pause, **←/→** previous/next,
**R** replay, **L** repeat on/off, and **M** mute/unmute. K has no playback action.
Shortcuts ignore text fields, selectors, buttons, and editable content. On small
screens the shortcut text is hidden; playback controls adapt to the available
width and stay centered on one row, with every icon visible and no horizontal scrolling.

In fullscreen the title and replay controls overlay the video, which fills the
window, using a floating glass control bar with a dark translucent tint, backdrop
blur, rounded edges and transparent control buttons. Normal viewing retains its
usual panel and button styling and shows shortcut hints on desktop; fullscreen
hides those hints. During playback the overlays fade after three seconds of inactivity and return
on pointer movement, touch or keyboard use. Controls remain visible while paused,
scrubbing, showing a playback error, or using a control with the mouse/keyboard.
Exiting fullscreen restores the normal layout. iPhone browsers that use native
video fullscreen retain the browser's own fullscreen controls.

Quick filters combine Down (including PAT), Formation, Result, Tag and **★ For
review** with text search. They filter the table only; playback and the play
counter follow the full name order. Clear filters restores the complete list.

Coaches mark plays with the star beside the video title or in the clip row.
Marks are shared with the team and persist as the `Review` tag using the existing
play-information API and audit logging. Players see marks and can filter them,
but cannot change them. The star manages this reserved tag separately from the
other editable tags, so saving an open play-information form retains the mark.
The normal limit of 20 tags still applies; no new database migration is needed.

After choosing a session, Clips shows a compact table in natural title/filename order:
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

## Draw on video

The pen icon beside the timebar opens a freehand toolbar with icon-only pen
settings, undo, redo and clear. Pen settings choose color, thickness, and solid,
dashed or dash-dotted strokes. All strokes stay on one frame until leaving drawing
mode. Changes save automatically; empty drawings leave no timestamp.

Fixed dots on the timebar jump to saved drawing frames. Clicking a dot and opening
the pen edits that drawing. Playback pauses at drawings; after clicking a dot,
Play continues immediately. When stopped on a drawing, the yellow dot replaces
the blue playhead thumb; frame callbacks avoid an overshoot/seek-back where supported. Coaches can press **D** while paused at a drawing to
delete that point and continue playback; typing fields are ignored. Deleted
points fade out and keep their position until deletion completes. Pointer-clicked
buttons release focus so Space controls playback rather than clicking the pen again. Play, Enter/Space, replay and seeking close the
drawing toolbar and continue playback. Players can use dots but cannot edit.

Autosave continues across clip/library navigation. Failed saves keep strokes and
retry when reopening the pen; refresh warns about unsaved changes. See
[Video drawings](video-drawing-design.md) for frame anchoring, permissions, API,
migration requirements and extension points.


The expanded-view icon beside fullscreen hides play information and fits the
video's intrinsic aspect ratio within both browser width and available height,
including the title and playback controls. Resizing or rotating the window
recalculates the fit. The video is centered without cropping or stretching.
