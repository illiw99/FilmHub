# Recovering an upload

Return to the same session in the same browser tab, signed in to the same
account and team. After a refresh, **Add clips** opens with the unfinished
queue in its saved order. Nothing uploads automatically.

- For local videos, choose the original files again. Film Hub matches the
  name, byte length and modification time. If a copy has a different timestamp,
  remove its old row and add it as a new file.
- For pCloud, reopen the same link, unlock it if prompted and add the videos
  to the queue again. The link fingerprint, file ID, name and size must match.
  A different link pointing to the same folder does not resume the old queue.
- You can select the entire original batch. While any rows need reconnecting,
  only matching pending rows are filled. Already completed and unrelated
  selections are ignored. Reconnect or remove all missing rows before starting
  **Upload** or **Import**. **Clear queue** abandons the recovered list, not
  the saved clips.

Recovery resumes a **batch**, not a byte range. An interrupted video starts
from its first byte. If the server saved a clip but the response was lost,
the retry can return **Already saved** without creating a second clip.

## Storage and privacy

The current tab's `sessionStorage` holds pending filenames, sizes and either
local modification times or pCloud file IDs and SHA-256 fingerprints of the
trimmed share links. Keys include the account, team and destination session.
No file contents, passwords, share links or signed download URLs are stored
by the queue. Closing the panel keeps the queue. Completing or removing a
row drops its record. Confirming discard on Home, sign-out or a team switch
drops the active queue. Closing the tab can lose this recovery information.
If storage is unavailable or full, or Web Crypto is unavailable for a pCloud
share, keep the tab open: transfers still work in memory.

These matching fields help reconnect a selection; they do not prove the bytes
are identical. Check the original files before resuming, especially if several
cameras used identical filenames, sizes and timestamps.

## Duplicate checks and rollout

Apply Alembic revision `0028` and update the API before the browser app.
Older pCloud APIs reject the new field. Both upload endpoints accept optional
`skip_duplicates=true` (multipart field for `POST /api/films`, JSON boolean
for `POST /api/pcloud/import`). The browser sends it by default. Existing API
clients that omit it can still intentionally create multiple plays.

The API streams a SHA-256 digest of the original bytes during every new
upload, not the transcoded playback. A retry of a partial pCloud download
starts a fresh digest. With duplicate checks enabled, the server compares
that digest under the PostgreSQL play-order lock, scoped to the current
team and destination session (including ungrouped). A match returns the
existing clip with HTTP 200 and `duplicate: true`, preserving its title, order
and edits. No new file, row, upload audit or processing job remains. A new
clip returns HTTP 201 as before. File names do not affect this decision.
The full file still transfers before comparison.

Deleting clips and missing, non-regular, symlinked or wrong-size sources do
not block a replacement. Existing originals are assumed immutable; the API
does not re-hash their contents on every request. Moves and session copies
retain the digest. Migration leaves pre-existing footage untouched and its
digest null, so the first re-upload of legacy footage may create a new clip.
