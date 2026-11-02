# Video drawing design

Status: initial drawing implementation complete; deployment requires migration 0011.
Reference review: 2026-11-02.

## What Hudl documents

Hudl's video annotation toolbar offers text, arrows, lines, circles, blocks,
freehand drawing and a laser pen. Its volleyball guide also documents undo and
deleting effects. Features and controls vary between sports and Hudl products.
[Video drawing guide](https://www.hudl.com/support/club-volleyball/guides/navigate-your-video).

The New Hudl football support article describes dragging annotations to reposition
them, selecting an annotation to delete it, and using the laser pen during playback
or while paused. The laser pen can fade after a selected duration.
[Add effects to video](https://support.hudl.com/s/article/add-effects-new-hudl-fb?language=en_US&topic=Review_and_Share_Video_V3).
The article's indexed text was accessible; its live Salesforce page returned a
loading/CSS error during this review.

Hudl Wyscout's separate playlist editor documents adding drawings with a display
duration and saving them with the playlist. This is evidence for Wyscout's flow,
not a claim that the regular football player has identical timing or saving.
[Wyscout video analysis](https://www.hudl.com/support/wyscout/guides/analysing-video).

These sources describe product behavior. They do not establish whether Hudl uses
SVG, canvas, a particular database, or any other private implementation.

## Film Hub workflow

Coaches use **✎ Draw** under the timeline to pause the video and open the drawing
toolbar. Choose arrow, line, rectangle, ellipse, freehand, text, or select/move.
Choose color and stroke width; text has a separate plain-text field. Undo/redo,
delete shape and clear support corrections. Save drawing persists the scene.
Done closes the toolbar; it keeps unfinished drawing drafts.

Each film supports multiple independent scenes, including multiple scenes at the
same media timestamp. A scene contains multiple shapes. The saved-scene selector
jumps to a timestamp; Edit drawing edits that scene. Draw starts a new scene at the
current moment when no unfinished draft exists. Delete scene removes a saved scene
after confirmation. Saved author names appear in the selector.

Playback pauses on each encountered scene, including separate scenes on the same
frame. Continuing skips scenes already presented in that playback pass. Rewinding
makes later scenes eligible again. Uncheck Drawings for uninterrupted viewing.
The scene selector provides timestamp navigation; graphical timeline markers are
a future enhancement.

Drawings work in normal, browser-width and browser-fullscreen layouts, including
letterboxed media. Editing pauses playback and blocks timeline seeking/replay
until Done; changing clips retains the drawing draft. Drafts live in the page's
memory, including across library navigation, and refresh/close warns before
discarding them. Signing out or session expiry clears drafts. A failed save keeps
the draft. Conflicts reject stale edits; reload and explicitly resolve rather
than overwriting another coach. Native iOS video fullscreen cannot host the custom
overlay; use inline or browser-width mode for drawing there.

Players have viewing controls but cannot create, change or delete scenes.
Every endpoint checks the parent film's team; coach mutations are audited with
actor identity, film, scene, timestamp, revision and shape count.

## Frame anchoring and storage

The anchor is an integer media timestamp in microseconds, not a frame number
calculated with a guessed frame rate. When available, the player captures the
presented frame's media time through requestVideoFrameCallback; otherwise it uses
the current media playback time. This fallback is less precise and is not a
guarantee of exact decoder-frame access. This representation supports
variable-frame-rate footage and avoids assuming 25/30/60 fps.

Scenes are separate rows in video_drawings linked to the film, with stable UUID,
time_us, schema_version, shape JSON, revision, author and creation/update times.
Uploaded footage and direct browser-to-API streaming are unchanged. Saving a
drawing requires neither transcoding nor a GPU. Film deletion removes its scenes.

Shapes use normalized coordinates within the displayed video image, excluding
letterbox bars. The SVG renderer scales them with the image. Scene schema v1
supports freehand, line, arrow, rectangle, ellipse and text. Every shape has an ID,
type, hex color, normalized stroke width and points; text additionally has plain
text. There is no executable HTML in drawing content.

## API contract and extension points

- GET /api/films/{film_id}/drawings lists ordered scenes.
- POST the same path accepts {time_us, schema_version: 1, shapes}.
- PUT /api/films/{film_id}/drawings/{scene_id} accepts the same plus revision.
- DELETE the scene path requires ?revision=N.
- Mutations reject deleting films and stale revisions (409).
- Shapes are limited to 100 per scene and 5000 total points, with at most 1000
  points per freehand stroke. Text is limited to 240 characters. Coordinates,
  colors, tool types, timestamps (0–24 hours), unknown fields and nonfinite values
  are validated. The API cannot currently check against the source's actual
  duration because the film model does not persist duration.

The overlay, renderer and editor are isolated in frontend/app/video-drawings.tsx;
the versioned API lives in backend/app/drawings.py. Add a compatible tool by
extending the typed shape validation, renderer and toolbar, with round-trip tests.
Breaking geometry changes require a new schema version, migration/reader support,
and compatibility tests; do not reinterpret existing v1 shapes. The current
database constraint explicitly accepts v1 only.

Future additions can include temporary fading laser strokes, graphical timeline
markers, exact frame stepping, automatic tracking, animated paths, private
audiences and exporting burned-in drawings. The media timestamp/scene IDs allow
these additions without flattening drawings into the original video. Those
features are not part of the initial implementation.

## Validation and deployment

Backend tests cover multiple scenes/timestamps, same-frame scenes, persistence,
bounded payloads, coach/player permissions, team isolation, stale revisions,
auditing and film cleanup. Disposable SQLite migration tests upgrade/downgrade
0011 and verify cascade behavior. Browser fixtures cover drawing, undo/redo,
draft switching, saving/reloading, pause/continue, same-frame selection, touch,
text, resizing and failed saves. A generated in-memory WebM test also verifies
the actual decoded-frame media timestamp and 4:3 letterbox geometry.

Migration 0011 must be applied through the normal authorized deployment workflow
before using drawing endpoints. No live migration was applied by implementation.
PostgreSQL concurrency uses parent-film row locks plus compare-and-swap revision
updates; direct concurrent PostgreSQL runtime testing and physical-device Safari
testing remain separate deployment checks.
