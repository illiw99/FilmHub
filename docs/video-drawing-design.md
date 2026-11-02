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

Coaches use the **pen icon** beside the timebar to pause and open a compact
icon-only freehand toolbar. It contains pen settings, undo, redo and clear.
Click the toolbar pen to choose color, thickness and solid, dashed or dash-dotted
strokes. There are no save/check or close/X controls.

All strokes in one open drawing session share one fixed frame timestamp and one
scene, including strokes added after an automatic save. The frame remains locked
until playback, replay, Enter/Space, a seek/forward action, a clip change or clicking
the main pen closes drawing mode. Playback commands resume the stream. Opening
the pen at an existing dot edits that scene rather than creating another one.

Nonempty changes automatically save after a stroke is complete, with a short
debounce; writes serialize per video and retain newer strokes while an earlier
request is pending. Autosave lives above the player so it continues through clip
and library navigation. Empty new sessions create no scene or timestamp. Clearing
a saved scene removes it automatically; undo/redo persists the resulting state.

Saved drawings have fixed dots directly on the seek track. Clicking one pauses
and shows that frame; pressing Play continues without immediately stopping again
on the same drawing. Normal playback stops once at each encountered drawing. On browsers with decoded-
frame callbacks, the matching frame is paused without seeking back from a later
frame. A timer/seek fallback remains for older browsers. While stopped on a drawing,
the blue playhead thumb is hidden and the timeline uses the yellow drawing dot
and exact scene time. Deleting the point keeps that frame time fixed while the
yellow marker disappears and the blue thumb returns in the same position. The drawing/marker fade out while
deletion saves; successful deletion continues playback, while failed deletion
restores visibility and retains the pending edit.
While paused on a drawing, coaches can press **D** to delete the current scene.
Pointer-clicked buttons release focus so Space remains a playback shortcut
rather than activating the previously clicked pen. Keyboard-tabbed controls keep
normal accessible focus behavior. The shortcut ignores typing fields and is disabled while editing or playing.
Several timestamps per video are supported. Multiple scenes at an identical
timestamp share one dot; repeated clicks cycle those scenes. Rewinding makes
later scenes eligible for playback again.

Drawings align in normal, browser-width and browser-fullscreen layouts, including
letterboxed media. Failed writes retain unsaved strokes and show an error;
reopening the pen retries. Refresh/close warns while unsaved changes remain.
Signing out/session expiry clears local drafts. Native iOS video fullscreen does
not host custom overlays; use inline or browser-width mode for editing.

Players can use the timeline dots but have no pen/editing controls. Every endpoint
checks the parent film's team; coach mutations are audited with actor identity,
film, scene, timestamp, revision and shape count. Revision conflicts reject stale
edits rather than overwriting another coach.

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

The initial UI creates freehand strokes. The renderer/API retain other shape
types for future extensions and compatibility. Shapes use normalized coordinates within the displayed video image, excluding
letterbox bars. The SVG renderer scales them with the image. Scene schema v1
supports freehand, line, arrow, rectangle, ellipse and text. Every shape has an ID,
type, hex color, normalized stroke width, points, and an optional style
(solid by default, dashed or dash-dotted); text additionally has plain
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
autosave is isolated in frontend/app/use-drawing-autosave.ts, and the versioned
API lives in backend/app/drawings.py. Add a compatible tool by
extending the typed shape validation, renderer and toolbar, with round-trip tests.
Breaking geometry changes require a new schema version, migration/reader support,
and compatibility tests; do not reinterpret existing v1 shapes. The current
database constraint explicitly accepts v1 only.

Future additions can include additional editor tools, temporary fading laser
strokes, exact frame stepping, automatic tracking, animated paths, private
audiences and exporting burned-in drawings. The media timestamp/scene IDs allow
these additions without flattening drawings into the original video. Those
features are not part of the initial implementation.

## Validation and deployment

Backend tests cover multiple scenes/timestamps, same-frame scenes, persistence,
bounded payloads, coach/player permissions, team isolation, stale revisions,
auditing and film cleanup. Disposable SQLite migration tests upgrade/downgrade
0011 and verify cascade behavior. Browser fixtures cover drawing, undo/redo,
draft switching, saving/reloading, pause/continue, same-frame selection, touch,
stroke styles, resizing and failed saves. A generated in-memory WebM test also verifies
the actual decoded-frame media timestamp and 4:3 letterbox geometry.

Migration 0011 must be applied through the normal authorized deployment workflow
before using drawing endpoints. No live migration was applied by implementation.
PostgreSQL concurrency uses parent-film row locks plus compare-and-swap revision
updates; direct concurrent PostgreSQL runtime testing and physical-device Safari
testing remain separate deployment checks.
