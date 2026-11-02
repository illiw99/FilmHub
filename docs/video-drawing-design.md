# Video drawing design

Status: proposal for discussion; drawing is not implemented.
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

## Proposed Film Hub experience

1. A compact pen button in the existing video controls opens drawing mode and
   pauses on the current moment. No separate page or permanent sidebar.
2. A small toolbar over the video offers select/move, freehand, arrow, line,
   circle, rectangle and text, with color and stroke-width controls.
3. Undo/redo and delete-selected support corrections. Clear drawing is undoable.
   Touch and mouse use the same tools; touch scrolling is suppressed only on the
   drawing surface while drawing mode is active.
4. Save stores a drawing scene at that clip timestamp. A timeline marker lets
   viewers jump back to it. A scene can contain several shapes.
5. Proposed replay behavior: when playback crosses a saved scene, pause at its
   timestamp and show it. Play continues past that scene without immediately
   stopping again. Replay/seek back makes it eligible again. A show/hide drawings
   control allows uninterrupted viewing. Scrubbing shows matching markers without
   repeatedly triggering pause events.
6. Closing drawing mode, seeking or changing clips retains unsaved drawing drafts.
   Save/discard controls and navigation warnings must distinguish drawing drafts
   from play-information drafts.
7. Drawings stay aligned in normal, browser-width and browser-fullscreen views.
   Controls remain available during editing rather than fading mid-stroke.
   Native iOS video fullscreen may not support custom overlays; keep annotation
   editing in the inline/browser-width player if that limitation applies.
8. Coaches create/edit shared scenes; players view them. Saved scenes are visible
   to the same team that can view the clip. Store the author and audit changes.

Suggested follow-up: a temporary laser pen for live explanations, usable while
playing or paused. Its strokes fade and are not saved. Label this clearly so
temporary strokes cannot be confused with saved drawings.

## Proposed implementation

Use a vector overlay over the actual displayed video image, excluding black
letterbox bars. Store geometry in normalized image coordinates so resizing does
not move drawings off players. Render text as plain text, not supplied HTML.

Keep scenes as separate metadata linked to the film ID and media timestamp.
Do not modify uploaded footage or transcode it when saving a drawing. Existing
browser-to-API streaming stays unchanged; ordinary drawing needs no FFmpeg or GPU.
This is our proposed architecture, not a description of Hudl's internals.

Persist scene ID, film association, timestamp, versioned shape data, author,
creation/update times and an edit revision. Validate timestamps, coordinates,
tool types, text lengths and shape/point counts on the server. Apply team checks
and coach permissions on every read/write, reject stale edits rather than silently
overwriting another coach, and remove scene records with their film.

Likely integration points: player/overlay in `frontend/app/film-review.tsx`,
layout in `frontend/app/page.tsx`, styles in `frontend/app/globals.css`, API and
models under `backend/app/`, and an Alembic migration. Implementation should get
an independent review of access control, persistence and concurrent edits.

## Decisions to settle together

- Confirm pause-at-drawing replay versus showing drawings for a timed interval
  while the video keeps moving. The proposed first version uses pause-at-drawing.
- Confirm saved shared coach drawings first, with temporary laser pen next.
- Confirm the proposed initial tools and whether text is needed immediately.

Automatic tracking, moving graphics, private audiences, simultaneous collaborative
editing and video exports with drawings are later scope.

## Acceptance checks for implementation

- Create, edit, undo/redo, save and reload a scene at the intended timestamp.
- Preserve drafts across clips, view changes and failed saves; warn on leaving.
- Keep positions correct with letterboxing, resizing, touch and fullscreen.
- Verify pause behavior for playback, seeking, replay, repeat and next/previous.
- Verify player read-only access, team isolation, audit authorship and edit conflicts.
- Bound payloads and freehand point counts to keep playback and drawing responsive.
