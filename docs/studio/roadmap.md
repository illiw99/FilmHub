# Studio implementation roadmap

The 38 checkboxes track delivered behavior. **Must** marks the five highest priorities. All other boxes are **Want** and belong to the full goal. Unchecked means the complete outcome still needs verification, even when some behavior already exists. See [decisions](decisions.md) for the other 62 ideas.

Work in order within the chosen [goal](goals.md). Each numbered group may take several commits. Record test evidence under the group as described in the [brief](README.md). Use the [shared scenarios](verification.md) to check the whole workflow.

| Phase | Depends on |
| --- | --- |
| 1. Customization | Existing team access, uploads and play metadata. |
| 2. Presentation | Authorized play references and team permissions. The phone remote controls the presentation built in 2.2. |
| 3. Rosters | The field definitions and access rules from Phase 1. Logging can advance independently of presentation work. |
| 4. Scouting | Typed fields and permissions. Player attribution also needs 3.1. Use the same selection logic for adding report results to playlists. |
| 5. Player review | Playlist items for questions, roster tags for personal film and access checks for every view and export. |
| 6. Playback | Existing media and worker contracts. Measure the impact of all enabled derivatives, including highlight exports when present. |

## Phase 1 — Customizable workspaces and access

**Demonstration.** Two teams review separate batches in the same app. One keeps the familiar flag football breakdown. The other defines a rally outcome, saves a view and runs a report without football inputs.

### 1.1 Fields across the application

Start with one choice field called “Drill”. Create it for a team, enter it beside a video, edit it in Breakdown, reload, filter, save the filter, count the matches, replay them and export the values. Prove team isolation and old-client compatibility before expanding the field types.

- [x] **A02 Team-defined columns · Must** — Support choice, number (including decimals), checkbox, text and participant fields. Use stable IDs, team-scoped definitions, validation and distinct unset, false and zero values. Support current participant text first, then connect roster IDs in 3.1.
- [x] **G01 Consistent fields** — Use the same values and permissions across the logger, Breakdown, filters, saved views, Stats and CSV. Specifically exercise editing defensive call and coverage beside video and grouping by quarterback. Preserve unknown historical values on unrelated edits.

**A02, G01 — partial.** The choice checkpoint passed independent review.
`scripts/check-studio.py` with the production build, Chromium and original
WebM verified Q1 logged beside film, Q3 edited in Breakdown, reload, a
shared Serve preset, two matching IDs in order in replay and CSV, and
the flag team’s two Trips clips. A phone-sized member browser could filter
but could not edit. A second coach’s new field appeared without reload.
A stale catalog blocked incomplete export until retry. The CSV test kept
play IDs distinct from a team column named id.

`backend/tests/test_play_fields.py` verified isolated options, legacy
patches and presets, 422 with no partial changes, denied member edits,
transfer conflicts and trash restoration. The 0031 upgrade in
`backend/tests/test_migrations.py` preserved comments, drawings, a saved
filter and unknown scout values.

**G01 — verified. A02 — verified with the roster ID checks in 3.1.**
`scripts/check-studio.cjs` logged D# Call and Coverage beside flag film,
preserved the old receiver and replayed P1 by quarterback. On the other
team, the saved zero and false conditions returned only Q1, the 0.5 group
replayed only Q2 and Q3 stayed selected through an empty result. Missing
checkbox values had their own count. CSV kept the participant, quotes,
accented text and negative numbers. The 375 px check reverted invalid
input to blank and zero without a write or lingering error.
`backend/tests/test_play_fields.py` rejected invalid types and foreign
options atomically. Independent correctness and quality review passed.

### 1.2 Names and history

- [x] **A03 Terminology and aliases** — Give teams control of terms, display names and call abbreviations. Search by an alias and group by canonical ID. Reject ambiguous mappings without changing counts.
- [x] **A07 Bilingual field labels** — Provide English and German field labels, a predictable fallback and unchanged team-entered call names. Switching language must preserve saved filters, selections and totals.
- [x] **A08 Season-safe templates · Must** — Copy a setup forward. Rename a field and retire an option for the next season while old plays, filters, exports and reports remain interpretable. Keep prior versions readable. Never rewrite historical values just to change a label.

**A03, A07, A08 — verified.** `scripts/check-studio.cjs` searched FRX,
grouped FRX with Flood Right and replayed P1 and P2 in German. Both
original strings survived. A conflicting choice alias returned 409 and
left the revision unchanged. For the rally team, a 2027 season copy
renamed Drill to Skill and Serve to Service. The retired Return remained
visible on a prior entry and was unavailable for new entries. The old
Serve preset, CSV and German Übung report still identified Q1 and Q3.
The phone-sized browser opened version 2 read-only and returned to 3.

`backend/tests/test_templates.py`, `test_migrations.py` and
`test_account_concurrency.py` covered historical reads, retirement, team
boundaries, merge conflicts, upgrade safety and competing edits.
Independent correctness and quality review passed.
Two consecutive template failures blocked football edits and export.
Retry restored Q3. Composed and decomposed accents and Straße / STRASSE
returned the same two matches in the browser.

### 1.3 Access before workspace defaults

- [x] **J05 Scoped staff access · Must** — Allow an authorized manager to grant and revoke upload or tagging access to specific sessions. Demonstrate an upload-only operator and an assigned analyst. Enforce each action on the server, including media, imports, exports and direct API calls. Keep existing memberships, manager rights and the member editing toggle compatible.
- [x] **A10 Role-specific workspaces · Must** — Configure starting views and available tools for coaches, analysts and players. Recompute the workspace when team or access changes. Hiding or showing UI cannot grant access.

**J05 — verified.** `scripts/check-studio.cjs` assigned two members and
checked the manager screen at 375 px. A phone-sized operator could select only the
assigned session. A direct upload returned a receipt with no film ID.
An interrupted retry returned “Already saved” and left one clip.
The analyst changed coverage on P1 and exported the assigned clips.
Revoking access while an export was in flight returned 404 with no
download. Opening the team menu immediately after revocation removed
the playing video and the old upload target.

`backend/tests/test_staff.py` and `test_account_concurrency.py` verified
denials for foreign assignments, stale saves, uploads outside the session,
pCloud imports, child records, media ranges, exports and configuration
changes. A role change, move, team transfer, trash and restore could not
reinstate old assignments. The member editing toggle remained independent.
The 0034 upgrade retained existing roles. Independent correctness and
quality review passed after correcting stale team menu refreshes and
operator retry guidance.

**A10 — verified.** `scripts/check-studio.cjs` saved three workspaces on
a 375 px screen. German labels kept the draft. The coach opened Manage
videos, the analyst opened Breakdown and the player opened Clips. A
team switch restored the other team's defaults. A hidden Stats link kept
the selected play. An analyst could not change defaults. A stale save
prompted a refresh and left a concurrent manager's settings intact.

`backend/tests/test_workspaces.py` and `test_account_concurrency.py`
verified role changes, retained server permissions, team isolation and
competing writes. The 0035 upgrade preserved restricted access.
`scripts/check-navigation.cjs` verified that a refresh removed disabled
tools without losing the clip, a fabricated tool list could not elevate
a player and audit history displayed both languages. Independent review
passed after the audit log was changed to show the old and new settings.

### 1.4 Personal layouts

- [x] **A01 Saved coaching layouts** — Save, name, switch and reset a film-heavy meeting layout and a compact scouting layout. Remember column visibility, order and applicable panels. Handle narrow screens and retired fields gracefully.
- [x] **J04 Private cross-device workspace** — Restore personal layouts, filters and last watched play on another signed-in device for the same account and team. Protect shared team presets. Handle deleted plays, offline saves and existing browser preferences safely.

**A01, J04 — verified.** `scripts/check-studio.cjs` saved a wide Meeting
layout and a compact Scouting layout, restored column order, switched
and reset on a 375 px phone and resumed the right clip without autoplay.
The saved Trips filter returned two clips after an offline retry. Other
accounts and teams stayed separate. A personal save left Coach filters
unchanged. A late layout response preserved Play data, Discussion,
Stats and Breakdown links through Back and Forward.

`backend/tests/test_desk.py` and `test_account_concurrency.py` checked
atomic saves, competing devices, deletion, trash, transfer, merge and
grant changes. `scripts/check-navigation.cjs` skipped unavailable columns
and preserved browser presets during a stale save. Independent review
passed after fixing phone navigation and retry when playback returned
to the original clip during an outage. Lost responses before and after
a committed change returned 200 and 409 respectively on retry.

## Phase 2 — Playlists and presentation studio

**Demonstration.** Put six plays from three sessions in teaching order. Open a clean projection, control it from a phone, step back into the original sequence and return to the same lesson item. No source file or session order changes.

### 2.1 Organize and teach

- [x] **B01 Teaching playlists** — Create, name, reorder, persist and remove ordered references to permitted plays. Give each occurrence its own item ID so a repeated play can teach two points. Handle unavailable sources without exposing private metadata or inflating Stats.
- [x] **J09 Folders and collections** — Group sessions by week, opponent or tournament. Allow a session in multiple collections. Removing a reference or collection leaves the session and footage intact.
- [x] **B09 Quick add from anywhere** — Add a play, selected rows or an existing report result to a playlist without losing focus, filters, scroll or playback context. Show what was added and handle accidental retries.
- [x] **B08 Return to the drive** — Visit the original preceding and following plays, then return to the right playlist occurrence and position. Respect session boundaries and authorization. This works even without drive metadata.

**B01, J09, B09, B08 — verified.** `scripts/check-teaching.cjs` added
the two Trips results, repeated P1 and appended three selected rows.
Six distinct items from three sessions retained their order after a
reload. From the second P1 the viewer stepped to P2, then returned
to that occurrence at three seconds. Retrying after a lost response
added only one P1. Two collections shared S1. Removing one reference
and deleting its list left all original positions and the two Trips
results intact. The rally coach created a separate lesson and watched
the flag playlist as a German-speaking member with no editing controls.

`backend/tests/test_teaching.py` and `test_account_concurrency.py`
covered stale edits, permissions, transfers, unavailable sources,
simultaneous name collisions and idempotent retries. Independent review
verified phone focus, scroll, filter selection and playback after quick
add. An open lesson now rechecks sources on focus or media failure.
Trashing a source removed its title and video, and restoring it brought
back the same item. Seventeen Enter presses reached item 18 of 32 with
the active row in view and Next still focused. Repeated clips started at zero.
Correctness and quality review passed after these corrections.

The first [Actions run for quick add](https://github.com/illiw99/FilmHub/actions/runs/53027514389)
caught an ambiguous button lookup in `scripts/check-navigation.cjs`.
At 320 px the second button in a row opened quick add. The corrected
check distinguishes the two buttons in the first cell and clicks the
metric in the comparison cell. Independent testing verified the expected
comparison clip URL, visible player and noninteractive zero cell.

### 2.2 Present on two screens

- [x] **B05 Presenter view** — Show the coach private prompts, next item, remaining time and controls. Show the audience clean film and only the material deliberately revealed. Keep private notes out of the audience data and UI.
- [x] **B10 Animated drawing reveals** — Step through lesson-specific drawing layers, replay and reset them per occurrence. Preserve the original play drawings. Offer instant steps for reduced motion.

**B05, B10 — verified.** `scripts/check-presentation.cjs` opened a
six-item playlist and a separate projection in signed-in Chromium
contexts. The presenter saw the prompt, next item and remaining time.
The audience received only the active film, playback state and revealed
lines. Unrevealed strokes, private text and the next item stayed out
of its API responses. Two steps, reset and replay worked, including
instant steps with reduced motion. The repeated clip had its own notes
and layers, and the original drawing data stayed unchanged.

Keyboard seek, blocked autoplay, lost-response retry and a German
rally presentation at 375 px passed. `backend/tests/test_presentations.py`
and PostgreSQL concurrency tests covered authorization, stale commands,
trash, moves, missing files, revocation and expiry. Independent review
caught a lost draft and a stopped projection after a failed playlist
refresh. After correction a failed catalog refresh preserved both.
A separate failed cue check concealed the draft until a successful
retry, and Back prompted before discarding edits. A follow-up check
confirmed the drawing stayed on the paused frame at 3.25 seconds after
reauthorization. Correctness and quality review passed.

### 2.3 Phone remote

- [x] **B12 Phone presentation remote · Must** — Pair an authorized phone browser to one presentation with a short-lived, single-use QR challenge. Support play, pause, previous, next and reveal. Synchronize state on reconnect, handle duplicate inputs, show who controls the session and allow immediate revocation. Test stale, expired and unauthorized commands. Use the existing trusted origin and no native app.

**B12 — verified in emulation.** `scripts/check-remote.cjs` decoded
the on-screen QR from a screenshot and paired a separate signed-in
phone context. Presenter, projection and phone stayed on one item
through play, pause, reveal, offline navigation and reload. Losing the
pairing response recovered the same grant. Losing the first advance
response and retrying landed on item two exactly once.
A completed clip restarted from zero and a paused clip resumed in place.
A second login could only take over after revocation. Sign-out and
ending the presentation removed control. The phone received item counts and controls, with no
film ID, private notes or drawing data.

`backend/tests/test_remote.py` and the PostgreSQL concurrency checks
covered challenge expiry, cancellation, competing claims, other accounts,
stale commands, team switching and revocation. The browser checks used
both development origins and a temporary loopback HTTPS proxy with
the accounts deployment’s `/backend/` route. Keyboard and touch passed
at 320 and 375 px in German and English. Independent correctness and
quality review passed. No physical phone or external network was used.

## Phase 3 — Rosters and faster breakdown

**Demonstration.** A coach logs a catch for a guest with no account, disambiguates two players wearing 12 and fixes historic entries without destroying the original text.

### 3.1 Players without accounts

- [x] **D01 Season rosters** — Keep a stable player ID within a team and season-specific name, number, position and active status. Support incomplete records, number changes and duplicate names. A roster entry grants no login or film access.
- [x] **D02 Quick add while logging** — Search by name or number inside an existing participant field, disambiguate matches or create a minimal roster entry without leaving the play. Preserve drafts and the existing plain-text path. Do not silently link a name or number.
- [x] **D04 Match old entries to players** — Preview matches by team, season, label and actual plays. Confirm a subset, leave ambiguous entries unresolved and undo the links. Preserve raw `scout.receiver` and other original labels. Prevent cross-team references during moves and copies.

**D01, D02, D04 and A02 — verified.** `scripts/check-roster.cjs`
used the real browser and disposable API. Two players shared a name
and number. Two original labels read “#12”. The coach previewed P1,
chose one player by position, recovered a lost response and undid that
one link. The text survived. The coach confirmed R on P1 and P2,
changed R's number next season and exported the old label and stable
ID together. A guest caught a pass without an invitation. On the other
team, adding a number-only participant in the rally logger preserved
the draft after a failed save. Keyboard and touch checks included
320 px German and 375 px English.

Independent review found a stale choice after another editor changed
the receiver and a cached link after a season edit. The corrected
browser test rejected the choice, loaded “#99” and removed the old
season link immediately. Repeated Escape preserved an unsaved entry.
`backend/tests/test_roster.py`, populated migration and PostgreSQL
concurrency checks covered team, role and season scope, stale edits,
retries, inactivation, transfers, restoration and whole-team merges.
Independent correctness and quality review passed.

### 3.2 Reduce repeated entry

- [x] **G02 Copy selected fields** — Carry chosen values such as formation and motion to the next play with one action. Leave unselected fields alone, guard existing values and stop at session or incompatible template boundaries.
- [x] **G03 Missing-data queue** — Let a coach select a scope and fields to review, then jump between incomplete plays. A saved correction removes the play from the queue. Zero and false count as filled.
- [x] **G06 Personal shortcut pad** — Map personal keys and touch buttons to allowed field actions. Prevent keyboard collisions, respect input focus and permissions, support reset and make shortcuts discoverable.
- [x] **J01 Import existing breakdowns** — Map tabular breakdown columns to team fields and rows to stable play IDs. Preview changes, invalid values, conflicts, duplicates and unmatched rows. Confirm explicitly, report results and make retry safe. A title alone cannot identify a play.

**G02, G03, G06 and J01 — verified.** `scripts/check-logging.cjs`
used separate synthetic plays in the production browser with a disposable
API. Copy skipped an occupied formation, filled a blank on the next play
without changing other fields and stopped at the end. Correcting Motion
reduced the queue from three to two. The rally queue treated zero and
false as filled. Keyboard, input focus, touch, reset, private settings and
320 px German checks passed. CSV and TSV tests covered repeated titles,
stable IDs, invalid and foreign rows, conflicts, cancel and retry.

Independent review reproduced a failed logger draft overwriting a later
copy. Copy and import now wait for pending edits and link to each affected
play. Retrying saved the draft. An assigned analyst could select rows for
review without playlist controls. Revocation blocked confirmation without
writing. `backend/tests/test_breakdown.py`, `test_shortcuts.py` and
PostgreSQL checks exercised stale edits, access, concurrent changes and
rollback on a second-row audit failure. Independent correctness and
quality review passed.

## Phase 4 — Advanced scouting reports

**Demonstration.** Filter a session to a subset, inspect a tendency and replay exactly its contributing plays. Change the team being studied without reversing the meaning of offense. Repeat on a neutral team using only its mapped fields.

### 4.1 Report scope and metrics

- [x] **C01 Stats for selected snaps** — Make “whole session” and “current selection” explicit. Keep the same authorized, unique play IDs across totals, detail, replay, return navigation and CSV. An empty selection stays empty. Support existing cross-session reporting.
- [x] **A09 Custom statistics** — Choose qualifying plays and the subset counted using a bounded list of typed conditions and operations. Show numerator, denominator, missing cases and supporting plays. Reject invalid or inaccessible references and executable expressions. Display unavailable for a zero denominator.

**C01 and A09 — verified.** `scripts/check-metrics.cjs` used the
production browser with a disposable API and synthetic clips. The
session had three plays. Trips gave P1 and P2 in the report, sample CSV
and replay. Back restored the selection. Zero matches stayed empty,
even across a delayed response, and the whole session still supported
multi-session comparison. On a 320 px screen the English and German
rally report counted one win in two serves. Its CSV, source playback,
return navigation, reload, unavailable rate and deletion agreed.

Independent review found a repeated title numbered by filtered rank and
a calculation using newer observations than the open report. Tests now
keep the original P1 and P3 numbers and reject stale calculations until
a refresh. `backend/tests/test_metrics.py`, populated migration and
PostgreSQL concurrency tests covered ordered samples, inaccessible
references, zero, false, missing comparisons, invalid expressions,
retired choices, stale saves, transfers, retries and simultaneous reorder.
The outage
simulation kept its 503 response active until Retry. Across 36 independent
cases playback returned 206 and the retried settings request returned
200. All 428 backend tests passed with PostgreSQL enabled. Independent
correctness and quality review passed.

### 4.2 Opponents and tendencies

- [x] **J02 Opponent directory** — Resolve abbreviations, aliases and renames to a team-scoped opponent record. Review linked scout sessions and notes. Avoid automatic merges on similar names.
- [x] **C04 Scout either side** — Select either participant in a matchup, including games between other teams. Preserve that perspective across reversed home and away listings. Surface missing or ambiguous side mappings.
- [x] **C05 How predictable are we?** — Compare a formation's pass rate to the team's baseline at the same down and distance. Show both sample sizes, percentage-point difference, exclusions and small-sample warnings. Use logged data and hide the metric when the concepts are unmapped.

**J02, C04 and C05 — verified.** `scripts/check-scouting.cjs` used
two third-party games. Northern Lights and NL resolved to the same team
after a rename. South and Southern stayed separate. A confirmed O in
one fixture and D in the other both counted as the same team's offense.
Swapping home and away preserved the perspective. Replacing a participant
required a new confirmation. The directory recovered from 503, rejected
duplicate aliases and preserved a draft through a conflicting notes edit.
A separate review changed and restored a participant and the season.
Neither revived a cleared mapping. Closing the directory during a save
preserved the selected team and notes. The 320 px German browser,
team separation, CSV, replay and Back passed.

At first down and ten, Trips produced two passes in two plays against
a two-in-three baseline, +33.3 percentage points with a small-sample
warning. An unknown result had its own replay. A formation without
classified plays showed no rate. The generic team had no pass report.
`backend/tests/test_scouting.py`, populated migration and PostgreSQL
tests checked simultaneous changes, names, scoped access, retired links,
setup changes, team transfers and Trash. Independent correctness and
quality review passed.

### 4.3 Drives, sequences and players

- [x] **C07 Drive chart** — For a team using possessions, capture start, field position, gain, score and outcome. Open each drive's plays in original order and find empty red-zone drives using team-defined rules. Distinguish incomplete records from failed drives.
- [x] **C11 Play sequence reports** — Find what immediately followed a selected event in source order. Break at session and possession boundaries. Filtering out an intervening play must never invent adjacency.
- [x] **C09 Targets and catches by player** — Report catches, documented targets, drops, unknown attribution and rates linked to film. Use confirmed receiver meaning on eligible attempts. Exclude runs, sacks, spikes and throwaways from target counts. Never treat a missing target as a miss or fabricate a rate from catch-only data.

**C07, C11 and C09 — verified.** `scripts/check-drives.cjs` recorded
a three-play drive reaching the team's threshold of ten. A missing
score kept it incomplete. An explicit zero produced one empty drive
with a net gain of 11. Replay went P1, P2, P3 in order. With P2 hidden,
P1 had no visible successor. Starting a new possession at P3 broke
the other pair. A mobile team followed its own Drill event using
possession labels alone.

A linked catch alone showed no rate. Explicit confirmation yielded one
catch and one drop on two targets (50%), with the three source IDs in
CSV. A sack, run, spike, throwaway, defensive play and unassigned catch
never added a target. A lost save response retried once without changing
the revision twice. Returning from sample replay restored the draft.
A second login changed Catch to Drop before opening the editor. Refresh
showed Drop and confirming it produced 0/1. The independent reviewer
checked a stale write (409), read-only draft recovery after a conflict,
and two identical roster labels with matching ID prefixes at 320 px. The API, populated
migration and PostgreSQL race tests covered stale edits, scoped access,
order changes, season, transfer and Trash.

## Phase 5 — Personal player review

**Demonstration.** On a phone, revisit a tagged play, answer at a pause, ask about a specific moment and nominate the clip for a clean highlight.

### 5.1 Review and learn

- [x] **E03 My snaps** — Tag several participants and roles on a play, including off-ball roles. Let a user privately select a roster entry as a saved filter on film they may already view. Count the play once and never infer identity or access from a tag.
- [x] **E02 Pause and answer** — Pause a lesson item at a local timestamp, show the coach's question, accept an answer, then reveal the explanation and continue. Support phone controls and replay without premature disclosure.
- [x] **E05 Time-linked questions** — Ask at the current timestamp, notify the appropriate authorized coach in the app and jump back from a reply. Recheck access on notifications and deep links. Handle unavailable film and invalid timestamps.

**E03, E02 and E05 — verified.** `scripts/check-learning.cjs` used
a coach, player, manager and separate team on the disposable API. Morgan
played Setter and Decoy and Rae played Cover on the same rally. Each
personal queue contained the clip once. A reload restored the private
selection without changing the coach's filter or unlocking another team.

The first of two occurrences paused at four seconds. The API response
excluded the explanation. Seeking forward, an empty answer and a 503
could not reveal it. A submitted answer did. Playback continued and
replay asked again. The second occurrence remained independent. The
teacher's draft survived switching items. A question at 5.999 seconds
on a six-second play stayed at the end until explicit replay.

A phone question notified the coach, and a reply and bookmark returned
to four seconds. Revoking membership removed the open video, denied the
inbox, link and media endpoints, and kept the bookmark closed on a
fresh visit. Two replies racing in separate tabs left the unsent draft
available to copy or discard. Changing account on the same team blocked
the old draft. Tests included German at 320 px, invalid timestamps,
legacy migration and PostgreSQL write races.

### 5.2 Approved highlights

- [x] **J07 Approved highlight reels** — Allow nominations. Require coach approval and a recorded consent check for each item before export. Recheck access and approval at processing and download. Render clean footage without private overlays using a bounded job. Report failures and clean temporary files safely.

**J07 — verified.** In `scripts/check-highlights.cjs` a member nominated
two same-title clips on a phone. Submitting before approval or without
consent returned 409. The coach reordered by ID. Losing the response
left one job, and its owner downloaded a clean MP4. Decoded pixels
at both drawing times confirmed the requested order without overlays.
The originals' hashes were unchanged. Byte ranges returned 206.
Another team and a teammate could not download it. Withdrawal blocked
the original URL even after renewed consent.

The HTTPS browser also preserved a paused 3.5-second preview after
revalidation and held a disputed consent draft for explicit review.
`tests/test_highlights.py` covered removal and restoration, claim and
publication checks, interrupted work, limits, retries and cleanup.
FFmpeg tests included two silent clips and delayed audio and picture
in MP4 and WebM. PostgreSQL tests covered competing submissions.

## Phase 6 — Playback and storage

**Demonstration.** Review an uploaded batch on a slow connection during processing, inspect a single decoded frame and estimate whether the next batch fits.

### 6.1 Playback

- [x] **I04 Fast mobile previews** — Offer a lightweight derivative while normal playback prepares. Preserve the original, timestamp, permissions and byte-range seeking. Recover from preview failure or low disk without losing the source or blocking normal playback.
- [x] **I06 Frame stepping** — Step to actual adjacent video frames while paused, including variable frame rates and boundaries. Keep the existing quarter-second shortcut distinct. Explain unsupported playback instead of claiming approximate time steps are exact.

**I04 and I06 — verified.** `tests/test_previews.py`, concurrency,
transfer, worker and migration checks covered authorized 206 responses,
grant and file changes during frame lookup, missing derivatives, process
recovery, simulated low space, copy and delete. The full PostgreSQL and
FFmpeg run passed 501 tests. In the [real Chrome and worker
check](../local-development.md#frame-and-preview-checks) at 240,000 bytes/s
and 80 ms latency a teammate could view the preview and an outsider
received 404. A forced full encode failure and coach retry kept a paused
preview at 4.25 s and 0.75× through the return to full quality. The test
also recovered from preview errors and prepared an older play without
switching away from its original.

Chrome decoded the numbered markings on all eight frames forward and
backward, checking both ends, 0.1 s intervals and the variable sequence 0,
0.1, 0.4, 0.5, 1.1, 1.3, 1.8 and 2.7 s. Independent probes exercised nine
extra seeks and switching while playing. Quarter-second shortcuts,
unsupported timing and German phone controls were checked separately.
Navigation passed 318 tests with 11 archived skips. After the correction 48
related navigation tests passed with one archived skip, along with the
extended retry regression. A teammate also kept a paused frame at 2.25 s
after a failed status refresh, then picked up the coach’s successful retry.
Six related polling and help checks passed again. The full two-team HTTPS workflow, formatting,
type check and production build passed.

On this Linux container (i7-11700F, overlay with 49,903,570,944 bytes free,
two worker CPUs and a 2 GiB process limit),
`scripts/check-playback-load.py` uploaded six separate synthetic 12 s 720p
files of 3,999,541 bytes each. Chrome's median startup/seek measured 30/16
ms idle (3 trials), 31/17 ms while uploading five more files and processing
them (40 trials) and 23/16 ms for the first preview. Queue delay ranged
from 2.84 to 14.62 s and processing took 2.53–3.23 s. The first preview was
available after 3.73 s and full playback after 6.07 s, against 5.10 s for
full playback before previews. The fifth took 15.29/17.16 s. Sampled worker
and child RSS peaked at 259,559,424 bytes. Allocated media grew by
46,743,552 bytes with a 46,747,648-byte peak. The earlier run without
previews used 44,900,352 bytes and had the same loaded medians. These
figures characterize the test container only.

### 6.2 Capacity

- [ ] **J08 Storage forecast** — Estimate the next batch from recent source, playback and derivative sizes. Distinguish logical usage, physical storage, linked copies, trash, temporary work space and available capacity. Show assumptions, unknowns and a low-space warning to authorized staff without exposing other teams.

## Finish the chosen scope

For a full run, compare the verified IDs with the [decision table](decisions.md). Check each ID once, including all 33 Wants. These totals locate gaps even if the group order changes. A phase is only a stopping point when the user requested that phase alone.

| Phase | Required IDs | Running total | Evidence to collect at each checkpoint |
| --- | ---: | ---: | --- |
| 1. Customization | 9 | 9 | Reload a saved Serve filter and find Q1 and Q3 only. Keep the flag team's original data intact. Deny an upload-only operator access to another session. |
| 2. Presentation | 7 | 16 | Present six plays from three sessions. Return to the second occurrence of a repeated play, reconnect the phone and reject revoked control. |
| 3. Rosters | 7 | 23 | Log a guest without an account. Resolve one of two players wearing 12, undo the match and recover the original text. Retry an import without duplicate updates. |
| 4. Scouting | 8 | 31 | Verify Trips has two plays out of three, the pass-rate difference is +33.3 percentage points and Won among serves is 1/2. Confirm replay and CSV contain the correct IDs. |
| 5. Player review | 4 | 35 | Return to a question at four seconds, confirm a tag grants no access and prevent export when consent is withdrawn. |
| 6. Playback | 3 | 38 | Recover from a failed preview, step through known variable-rate frames and count a hard-linked copy once in physical usage. |

Before declaring a full run complete, have the evaluator check the integrated result against the [verification scenarios](verification.md). Trace every selected ID to working behavior and reproducible evidence. Repeat the six demonstrations on the final candidate, including the two-team workflow, permission failures and media recovery. Reopen any gaps, fix them and rerun affected checks.

Run `bash scripts/format.sh --check` and `bash scripts/check.sh` plus the applicable browser, migration and media checks. Confirm the final implementation is pushed to `origin/feat/film-hub-studio` and the required GitHub Actions checks passed on that exact SHA. Report all six totals, test results, commit hashes, CI links and limitations. Leave the feature branch checked out. Follow the [recovery steps](README.md#when-progress-stalls) for outstanding work.
