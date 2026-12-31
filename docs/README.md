# Film Hub product plan

For planned Studio changes, see the [Studio development brief](studio/README.md).
Its roadmap tracks future work separately from the workflows described here.

A coach coming off the field should be able to create Saturday’s game, drop in the clips and start watching. At the next team meeting, the coach should be able to answer “Which passes did we miss?” and replay those snaps directly from the game statistics.

The organizing rule is **club → team → game → clips** in accounts mode. Opening a game for review offers **Clips**, **Breakdown** and **Stats**. A clip in the game list represents one play.

A club manager can limit a member to selected sessions under **Team members
→ Team roster → Session access**. Choose **Upload only** to collect local
files or **Analyst** for review and tagging. See [staff access](accounts.md#session-access)
for how to revoke access or restore full membership.

Under **Team members → Team roster → Role workspaces**, a club manager can
choose where coaches, analysts and players start and which tools appear.
Sessions and playback stay available for everyone with review access.
Use **Save workspaces** to apply the selected defaults to this team.

Select the **Film Hub** mark or name to return to Sessions. Use the back arrow
instead to return to your previous view. Opening a clip from the main **Clips** tab
and returning keeps your filter choices and playlist position.

On phones and tablets, use the row below the player to switch between **Clips**,
**Play data**, **Discussion** and **Stats** without restarting the video. The
team's role settings determine which tabs appear, including **Breakdown**.
On a wide screen, the logger and
comments sit beside the player. In **Clips**, search directly or open **Filters**
for General, Offense, Defense, tags and **For review**. Close the filters to see
more rows. Remove an active filter by its label or clear all filters.

In a session’s **Search clips** box, typing only updates the suggestions.
The current video, playlist and result count stay unchanged until you press
**Enter** or choose a suggestion. For example, type **Spread** and press **Enter**.
If only the formation matches exactly, **Formation: Spread** stays active and
the box clears. Type **Slant** and press **Enter** again to show only clips
matching both filters. For partial or ambiguous matches, Enter keeps the words
as a text filter. Use the arrow keys and Enter, or tap a suggestion, to choose
a particular field instead. Escape closes the suggestions without applying one.
The count beside **Columns** shows matching clips / total clips.

## Team fields

In the library’s **Clips** tab, a coach can expand **Team fields** and add a
choice, number, checkbox, text or participant field. For a choice such as
*Drill*, enter one option per line. Log a value on the **General** tab beside
the video or in **Breakdown → Overview**. Members can edit when the team
allows statistics editing.

Enter decimals with a point or comma. **Clear** returns a checkbox to
**Unset**. Filters and reports count **No**, zero and missing values
separately. A participant can be a name or number such as *#12*. Entering
it creates no account or invitation.

Use **Filters → General** to select *Serve*. Save the selection under
**Filter presets**. **Export clips as CSV** downloads each matching play
once with its ID, session, order and field values. In session **Stats**,
choose *Drill* under **Breakdown** and select a count to replay its clips.
For flag football, edit **D# Call** and **Coverage** on the **Defense** tab
or in **Breakdown → Situation**. Choose **Quarterbacks** in **Stats** to
compare the logged names.
A single session with team-specific values cannot be copied or moved to
another team. Export the data before deciding whether to clear those values.

### Report scope and custom statistics

Choose **Stats → Current selection** to use the clips that match the
session filters. **Review sample** replays them in session order.
**Sample CSV** includes their IDs. An empty selection stays empty.
Choose **Whole session** to bring back every play and compare games.
After opening a count, use Back to return to the report.

In **Custom statistics**, set *Qualifying plays* to **Drill equals Serve**
and *Counted plays* to **Outcome equals Won**. Choose **Calculate**.
For one win and one loss, the result is 1 / 2, or 50%. Open a count to
replay those clips. **Statistic CSV** marks the counted, qualifying and
missing cases for each play in the sample.

All conditions in each group must hold. Leave the first group empty to
qualify every clip. Use **Is missing** or **Is logged** to check whether
a value exists. Zero and No are recorded values. Exact text comparisons
use the logged text. A comparison that cannot be decided because of
missing data is listed separately and left out of the denominator.
There is no rate when the denominator is zero. Coaches can name and
save the rules for their team.

### Opponents and tendencies

Open **Stats → Opponent directory** in a Match or Scout session.
Create each side with its schedule name and any exact aliases. Similar
names stay separate. Rename an entry to keep the old name as an alias.
Choose **Confirm matchup** only when both sides match. For football,
choose the team whose attacking plays were logged as O. Leave the side
unmapped if you do not know. No position on the schedule implies who
was on offense.

Choose **Team to study** to see confirmed sessions and notes. The team
stays the same when home and away are reversed. Open a count to review
the clips. **Current selection** narrows the directory report to the
filtered plays of the current session. Changing a participant to a
different team requires a new confirmation.

In **How predictable are we?**, choose a formation, down and distance.
The comparison uses offensive plays in this session with a recognized
pass or run at that down and distance. It includes the selected formation
in the baseline. A difference of +33.3 percentage points means a 100%
pass rate for the formation and 66.7% overall in the three-play example.
The report flags samples below ten, separates unknown results and
withholds the difference when there is no rate. Open a count to review
the plays or download **Pass rate CSV** to check each inclusion.

### Possessions, sequences and receivers

In **Stats**, expand **Drives, sequences and receivers**. If your team
uses a generic setup, open **Possessions and sequences** instead. You
can use labels alone or enable **Record field position and scoring**
for a drive chart.

Use **Log a possession** to give
each drive its own label. Enter each play's starting distance to the goal
and its gain in the same units. The last play records the result and
total points for the drive. Enter zero for a scoreless drive. A blank
score means the record is incomplete. A coach can set the session's red
zone distance. A play reaches that zone if it starts inside the threshold
or its logged gain takes it there. The empty-drive filter requires a
complete drive with zero points. Narrowing a report to part of a drive
keeps it out of that total.

Choose an **Event field** and **Event value** in the next play report.
Only immediate neighbors in the same recorded possession form a pair.
Removing an intervening play from view cannot turn its neighbors into
a pair.

For flag football, link **Receiver** to a roster entry first. Confirm
the intended receiver on individual eligible attempts. A catch alone
does not confirm a target. **Targets and catches** shows the completion
rate only for documented targets. A run, sack, spike, throwaway or
defensive play never counts as a target. Open any count to replay its
source clips.

### Names and seasons

Open **Clips → Team fields → Names and seasons**. Enter the singular and
plural in English and German. A team that calls its clips *rallies* can
turn off **Show flag football fields and reports**. Its own fields remain
available in the logger, filters, Breakdown, Stats and CSV. Existing teams
keep the flag football defaults.

Expand a field to translate its name. A blank translation falls back to
English and then to the original name. Use **Call abbreviations** for
saved offensive and defensive calls. Search finds a call by its name or
abbreviation. Stats groups both under the same saved call. A name already
used by another choice in this field stays reserved, including in history.

**Save team defaults** applies to sessions without a season copy. To keep
this year's names, choose **Copy to a new season**, enter the season exactly
as it appears on the session and save. Choose that copy under **Start from**
to prepare next year. Rename fields and options, mark old choices **Retired**
and save under the new season. A saved season copy is read-only. Retired
choices remain readable and filterable. **Previous version** shows earlier
settings without changing the current setup or the recorded values.

## Teaching with existing clips

Open **Sessions → Playlists and collections**. Coaches and club managers
can create and edit lists. Team members can play them. Session-limited
staff stay in the assigned library.

- Use **Collections** to group sessions by week, opponent or tournament.
  Add the same session to several collections. Select its name to open it.
- Use **Playlists** to arrange up to 500 clips in teaching order. Choose
  **New playlist**, give it a name and add source clips. Each addition
  has its own place, even when the same play comes up twice. Use the
  arrows to move an item or the × to remove just that occurrence.
- Choose **Add to playlist** beside the clip controls or a report count.
  In **Breakdown**, use the list icon on each row, then **Add selected to
  playlist**. Check the titles and destination before adding. If the
  response is interrupted, **Retry** checks the same addition.
- Choose **Original sequence** to review neighboring clips in the same
  session. **Return to playlist** restores the lesson item and video time.
  Ungrouped clips have no source session to browse.

Lists point to the existing clips and sessions. Removing an item or
deleting a list leaves footage, session order and Stats intact. A hidden
source shows as **Source unavailable**. Restoring a trashed session on
the same team brings back its references.

### Present a lesson on two screens

Sign in as a coach or club manager. Select a playlist item and choose
**Prepare lesson**. Type a private prompt. Pause on the frame you want
to discuss, choose **Draw a layer** and draw directly on the video. Each
stroke adds one step. Use **Undo layer** to remove the last stroke and
**Save teaching notes** before leaving. Repeating a clip gives you a fresh
set of steps. Your original film drawings stay separate.

Set the time in minutes and choose **Start presentation**. Keep the
presenter window on your own screen. It shows your prompt, the next item
and your remaining time. Choose **Open projection** and move that window
to the audience display. Share only the projection window. Keep both
windows signed in to your account on the same team.

Control playback from the presenter window. If the audience browser
blocks playback, tap its play prompt once. **Reveal next layer** shows
one more stroke. **Reset layers** hides the strokes and **Replay layers**
shows them in order. With reduced motion enabled, each stroke appears
in full. Moving to another item pauses playback and clears the reveals.
Choose **End presentation** when you're done.

### Control the presentation from a phone

Open the team's existing HTTPS address on both devices. A localhost
address only works on that computer. Sign in to the same account on
the phone, select the presenting team and leave that browser signed in.

1. Choose **Pair phone** on the presenter screen. Scan the code with the
   phone and open the link in the signed-in browser within 90 seconds.
2. Check that the presenter shows the phone is connected. The phone can
   play, pause, step between items and reveal one layer. It shows the
   item number and controls. Keep the presenter screen open.
3. If the phone loses its connection, wait for the current item to
   return. **Retry** repeats an unconfirmed command safely.
4. Choose **Revoke phone** to disconnect, then create a fresh code
   to pair another phone. Each code works once. Ending the presentation,
   changing teams or signing out also ends control.

### Keep a season roster

Open **Season roster** on the active team. A coach or manager can add
a player with just a name or number. This creates no account, invitation
or access to clips. Use **Add season** on an existing row when a player
returns with a new number. Mark a player inactive to keep earlier
attributions and remove them from future selections.

While logging, type a participant as usual or use the roster button
under the field. Search by name or number. If two people share both,
check their position and the short ID before selecting. **New player**
and **Save and select** add a guest while keeping the play open.
Selecting a player preserves existing text. Editing that text removes
the link, and **Remove link** keeps the recorded text.

To match old labels, choose a season and **Match old entries**. Pick a
field, narrow the list by the original text, and preview the clips.
Choose a player and check just the clips you recognize. **Confirm links**
applies that selection. **Undo links** reverses the last batch while
the matching screen is open. CSV includes both the original labels and
the linked IDs. Moving a play to another session, changing its season,
or moving or copying a session to another team leaves its text available
for matching again. A whole-team merge moves the roster with its clips.

### Personal review and coaching questions

In a session, choose **Tag players** in the General tab. Select a season
roster entry, describe the role and choose **Add role**. Repeat for
teammates or a second role, then save. A decoy, blocker or covering
player can be included without a Film Hub login.

**My snaps** in the session library remembers your own roster selection
for this team. It combines tags with existing linked participants and
includes each accessible clip once. Selecting someone does not link them
to your account or change permissions. Choose the empty option to clear
your selection.

Open a playlist, pause on a teaching moment and choose **Add question
at current time**. Check the time in seconds, write a question and its
explanation, and save. This applies to one occurrence even if the same
clip appears twice. A player enters an answer before the explanation
appears. Continue the lesson or replay the question. Film Hub does not
grade answers.

For a question of your own, pause a clip and open **Discussion**.
**Ask at this moment** sends the question and its local time to team
coaches in Film Hub. See open questions or new replies under
**Questions** in the session library. Opening a reply returns to that
moment. Links work only while the person viewing them can still open
the question and its clip.

### Approved highlights

Select **Nominate this clip** while watching **My snaps** or choose
**Highlights** in the session library. Find a play by its session or
clip name, preview it and select **Nominate clip**. A nomination brings
the clip to the team's attention. Only a coach can approve it for export.

Coaches review the source, tick **Coach approval** and record that
they checked consent for this clip. Select **Save review**. Both checks
are required for **Add to reel**. Arrange up to 12 distinct clips with
**Move earlier** and choose **Export clean reel**. A reel may run up
to ten minutes. The worker combines the original video and sound in
order, leaving coaching notes, drawings and questions out of the MP4.
The source clips stay separate.

Return to **Highlights** to check progress or download your own export.
Only one of your jobs can run or wait in the queue at a time. If a job
fails, check its message, correct the cause and review the selection
before trying again. Exports expire after 24 hours.

Use **Withdraw consent** if a clip can no longer be shared. A change
to either review check invalidates existing exports containing the clip.
Renewing approval requires a fresh export. Copies already downloaded
remain outside Film Hub's control.

### Log a session

Open **Breakdown tools** in the session's Breakdown tab. Finish pending
edits first.

- **Missing data** checks the whole session or the rows you selected.
  Choose the fields to review and open an incomplete clip to correct it.
  Zero and an unchecked, logged checkbox count as filled. Return to the
  tool in this tab to see what remains.
- **Copy fields** starts from a clip you choose. Pick the fields you
  want and check the next clip. Copy fills only empty values and stops
  at the end of the session. A player label can be copied as text.
  Confirm the actual player on the destination clip separately.
- **Import breakdown** accepts pasted data or a UTF-8 CSV or TSV file.
  Use the exported `id` column, one row per clip, up to 250 rows and
  1 MB. Map each desired field once. Blank cells leave values unchanged.
  Review the changes, resolve invalid rows and confirm replacements
  before importing. If a response is lost, retry the same confirmation.

Open **Shortcut pad** in the play logger to assign a value to a number
key from 1 to 9. Use the key outside text entry and controls, or tap
the shortcut. Signed-in accounts keep their own pad per team. In proxy
and development modes the browser stores it locally. Remove a shortcut
or reset the pad to free its keys.

## 1. Make the game library easy to scan

Show the active team, a compact list of recent sessions and one primary action, **＋** (New session). Each row shows the session title, date, optional week and an aligned session type. Leave clip totals out of this list; show processing and failure notices when needed. Put search at the top, filters behind a filter button, and team and user administration under **My profile** (the photo or initials in the upper right).

Use familiar symbols where the action is recognizable. **▶ / ⏸** controls playback, **↺** replays the current clip, **☆ / ★** marks it for review, and **⋯** opens a menu with named actions such as *Rename game* and *Move clip*. Label **New session** in the empty library and use the **＋** button in the Sessions toolbar. Keep visible words on **Add clips**, **Clips** and **Stats** so a first-time user can find them. Give each icon button an accessible name, visible keyboard focus and a generous touch target. Use shape as well as color to show selection.

**Acceptance check.** On a phone and with a keyboard, a first-time coach can identify the active team, open the correct one of two sessions against the same opponent, and find New session without instructions. A player opening the library sees actions available to their role.

For repeat matchups, search by the displayed date or type a date such as
`2026-10-17` in **Search sessions** or **Find session**. Session pickers
show the date alongside repeated titles. If both title and date match,
look for the week, season or a short session ID.

When clips in a session share a name, use the play number to tell them
apart. It follows the full game order even in a filtered list. In
**Manage videos**, check the clip and session names before confirming
deletion. Moving a selection skips clips already in the destination.

## 2. Create a game and put clips straight into it

Choose **＋** (New session) and a kind. The date starts at today and can be changed.

- **Match** and **Scout:** enter both team short names in playing order. Neither side is prefilled. For example, enter `SAI` at home and `PAN` away for **SAI vs PAN**. Swap the teams if necessary. Use a custom title if you want to highlight a particular event. The short names belong to this session only, not a team directory.
- **Training**, **Camp** and **Other:** enter a descriptive name. Use the optional focus, location or event field when it helps identify the footage.

**Week** is optional. Enter just the number, for example `3`. Film Hub shows
**Week 3** beside the session details without changing its title. Search for
`Week 3` (or `Woche 3` in German) in the session list or the Clips session
picker. Clear the number when a week no longer applies.

In **Sessions**, use the sort menu next to search to sort by season
and week in ascending or descending order. To start
with that order every time, go to **Profile → Preferences → Default session
order**. The link in **Filters** takes you straight there. Your default
is saved for your profile in this browser. Changing the sort menu in
Sessions won't overwrite it.

Both weekly orders group sessions by season first. For example,
Week 1 of FLAM 27/28 stays separate from Week 1 of FLAM 26/27. Seasons
with recognizable years appear newest first, followed by named seasons
without a year, then **No season**. Within each season the selected order
applies to the week numbers. **No week** comes last in both directions.
Film Hub does not infer a week from a title or date. Ungrouped uploads are
separate from sessions and remain at the end. Use the season filter to
show only one competition. Other sort orders keep their existing layout.

Pick a season from the team’s list or type a new one such as `FLAM 26/27`.
Press Enter to save a choice, or save the session with the new season.
Use **×** beside a choice to remove it. With the keyboard, highlight it
with the arrow keys and press Delete. Confirm the removal. Tab moves directly
from the season to the date.
Removing a season from the choices does not rename past sessions or remove
their videos. Those sessions still appear in season filters. Add tags and
notes as needed. Creating a session from the library opens **Add clips**.

Coaches and club managers can use the **pencil** on a session row to edit
it without opening the player. Saving keeps the current library filters.
Select the rest of the row to watch clips. To move or copy a session,
open it first and use **Edit session details** there.

When editing an older session you can keep the original title and participants
without having to reconstruct the matchup. When changing the kind, check any
warning about details that will be replaced before saving.

To remove a session, choose its **pencil → Delete session**. Check the
saved title, week and clip count before confirming **Move to Trash**.
Choose **Sessions → Session Trash → Restore session** to bring it back
within 30 days. [Session Trash](accounts.md#removing-and-restoring-sessions)
is separate from individual video deletion and Team Trash.

Open a session and choose **Add clips** to upload. **Manage videos** is for filtering, selecting, moving and deleting existing videos, not for uploads. A coach can rename a clip, change game order or move a misplaced clip to another game on the same team. The clip carries its notes and breakdown. Existing unassigned uploads get an **Assign to game** action.

In **Add clips → pCloud**, paste a shared file or folder link and select
**Open link**. Only protected shares ask for a password. Choose a folder
(including its subfolders) or just the top-level files when offered. Select
the MP4 or WebM clips, add them to the queue, check the order and start the
import. The server downloads the selected files directly, one at a time.
**Stop after current file** leaves the remaining queue ready to resume.
Temporary pCloud errors are retried automatically. If a batch still pauses,
choose **Retry and continue** to resume without uploading completed clips again.
After a refresh, reopen the same session in the same tab and choose the
original files or reconnect the same pCloud link. Check the pending list
and start the transfer again. Individual files restart from the beginning.
For new uploads, identical content already saved in that session shows as
**Already saved**. See [upload recovery and duplicate checks](upload-recovery.md)
for older clips, expired links and browser storage limits.

Film Hub keeps the uploaded source alongside its playback copy. Full
playback uses fast-start H.264 video up to 1080p with AAC audio. An
optional mobile preview of the same play can be ready sooner. Permanently
deleting a play also removes its playback copy and preview.

#### Reviewing individual frames and watching on slow connections

While a play is processing, choose **Watch mobile preview** when it
appears. You can keep watching while the full copy finishes. **Use full
quality** and **Use mobile preview** keep the position and playback
speed, including when paused. The preview is limited to 640 × 360 and
24 frames per second. It shares the play's permissions.

If a preview fails, wait for normal playback or retry it. A coach can
request a preview for an older play or rebuild a missing preview. Long
clips, low free space and unsupported files can prevent generation.
A preview failure leaves the original intact. If full processing fails,
you can keep watching a ready preview while a coach retries processing.
Use **Check status** to see whether full quality is available again
without losing your place.

Select the filmstrip beside the title to pause and open **Frame
stepping**. Choose **Previous frame** or **Next frame**. The frame
number and time refer to the current video. Switch to full quality to
see frames omitted from the preview. The arrows on the keyboard still
move a quarter second, or half a second with Ctrl. If Film Hub cannot
confirm a frame, it explains the problem and leaves ordinary seeking
available.

Once permanent deletion starts, Film Hub stops accepting changes to the
play, including discussion comments and saved excerpts. If the player
advances while you're writing about a deleted play, your unsent comment
appears above the next play with its original label. Copy it before
refreshing or switching teams. For a temporary connection error, retry the post.

**Acceptance check.** Create a game, add three clips and play the first ready one while the others process. Move one to a second game, reorder the remaining two and refresh. Both games show the correct clips, counts and order.

## 3. Turn play breakdown into game statistics

The play logger has three data tabs plus **Discussion**, where the latest comment appears first. Start in **General** for situation, unit, down and distance. Use **Offense** for formation, motion, side, play and receiver. Use **Defense** for alignment, blitz and assignment. Log **Result** once per play, from the perspective of the team with the ball. In the clip filters, find **Result** under **General** for either unit. The game and clip supply the date, tape and clip identity. Edits save automatically after a short pause. Clear a field to remove its value. Use the next-play control to advance through the current selection. For a second monitor, select the **Open entry window** icon at the right end of the tab bar and leave the video in the original window.

For a two-screen session, the entry window shows the current game and clip. Type a new field choice and press Enter to save it for your team. [Playbook setup and logging checks](playbook.md)

The standalone Playbook manager is hidden from library navigation. If it is
restored, changing presets or units, cancelling an edit, or leaving the manager
asks before discarding a changed preset; cancelling keeps the draft. Changing
language does not discard it. The retained manager browser regressions use a
disposable test-only navigation button; see `scripts/check-navigation.cjs`.

### Breakdown

In a session, **Breakdown** lists the plays for that session. On the main
**Clips** tab, select the table icon to review all matching clips across
the active team’s sessions, including ungrouped clips. Use the same filters
as the player. Select a clip name to return to its video.

Everyone can read the workbook and open the same play-data tabs.
Coaches and club managers can edit. For members, a manager can enable
**Allow members to edit statistics** in that team's settings. This does
not grant video or playbook administration.

Each row represents one clip. Open **Overview** for the most common fields,
or choose **Situation**, **Offense**, **Defense** or **Outcome**. The first
column stays in view as you scroll across the sheet. Select a clip name there
to replay it.

**Defense** shows **Alignment**, **Blitz**, **Assignment**, **Result** and
**Comment**. Result is shared across tabs. The defensive comment is separate
from the offensive comment in **Outcome**. Set the unit in **Overview**;
find **D# Call** and **Coverage** in **Situation**.

- Use Tab across a row and Alt + ↑/↓ to move between clips in the same column.
  Press Enter to save a text field. The information button lists these shortcuts.
- Edits save automatically. **Discard** drops the pending changes in one row.
  If a save fails, the clip column shows the problem and the retry controls.
  **Retry all** resubmits eligible failed rows without resending successful edits.

### Stats

Set **O/D** from your team’s perspective: **Offense** when your team has
the ball, **Defense** when the opponent has it. A **Run TD** on offense is
a touchdown scored; the same result on defense is a touchdown allowed.
Clips without a unit stay out of both summaries. Check the number of
results logged before interpreting a zero.

- **Offense:** Compare completions with attempts. Open **Catches by receiver**
  to see who caught the passes. A receiver on a drop or run gets no catch.
  A completed pass without a receiver still counts under *Unlogged*.
- **Defense:** Review touchdowns and first downs allowed, then break down
  the opponent’s snaps by down. **Down 1** means the play started on first
  down. **Catch FD** or **Run FD** means the play earned a first down.
  The distance-to-go marker alone does not mean the offense converted.

The summaries describe the current session. Use the report controls to
choose a field, filter by unit and compare with another game or **All games**.

Each bar shows the value’s share of eligible clips in **its own column**.
For example, **2 (67% of 3)** means two of three clips in that game. The
**Total** column uses combined counts, not an average of game percentages.
Blank fields count as *Unlogged*. Replaying a clip never changes the totals.

Trend markers describe the current session’s most frequent down, situation
and phase of play when supported by the data. Select a nonzero game count
to replay the matching clips in game order. **Export CSV** downloads the
current breakdown, game columns and totals using the selected count or
percentage format.

### How Result affects passing statistics

| Result | Offensive passing |
| --- | --- |
| Catch, Catch FD, Catch TD | Completion and attempt |
| Inc, Incomplete, Drop, Spike | Incomplete attempt |
| Pick, Interception | Intercepted attempt |
| Run, Run FD, Run TD, Sack | No pass attempt |

Use **Catch TD** or **Run TD** when you know how a touchdown was scored.
**TD** alone counts as a touchdown, not proof of a catch. Film Hub can
use a previously saved pass classification for an ambiguous result.
Changing the result clears that old classification, including when an API
client updates only `result`. Changing just spacing or capitalization keeps it.
Clients that supply an explicit `pass_outcome` can still update or clear it.
No separate pass entry is required. A **PAT** is not a touchdown or a first down.
An explicitly logged pass on a PAT still counts in this passing breakdown.

### Meeting review example

For **RIV vs LAK**, log four offensive snaps with **Incomplete**, **Catch**,
a blank result and **Catch FD**. Only three attempts have a result, so the
summary reads **2/3 (67%)**. Record **Inc** on the third play and it becomes
**2/4 (50%)**.

Open **Stats** and select **Incomplete passes** to replay plays 1 and 3
in order. This shortcut appears when the offense has at least one
incompletion. **Pass completions** opens the full breakdown, including
interceptions. Playback leaves the totals unchanged.

Pause play 3 before the throw, choose **Draw**, label the safety and
mark the play with the star. In **Discussion**, ask the quarterback
which receiver was available underneath. A player can open
**Clips → Filters → General → For review**, replay the marked snap
and read the question in **Discussion**.

## 4. Make repeat viewing effortless

Use your mouse or browser **Back** and **Forward** buttons to move between
library and session views. For example, open a session, switch to
**Breakdown**, then **Stats**. Back returns to **Breakdown**; Back again
returns to **Clips**. Choosing another clip or letting playback advance
updates the current entry instead of adding a step for every play.

Back also retraces workbook groups, profile tabs and administration
sections. If you open a clip from a Stats report, Back restores your report
and comparison in the same tab. Links identify the view and selected clip,
not your search terms or report filters. Use **← Library** to go straight
to the library instead of stepping back through session views.

Open a clip with the video, play/pause, previous, next and replay immediately available. On desktop, select **?** by the clip title to see keyboard shortcuts. Press Escape or click outside to close the list. Keep speed, loop and drawing tools within reach. On a phone, put the selected play’s details below the video. Preserve the current game, filter and clip when moving between Clips and Stats.

On the main **Clips** tab or in **Sessions → Clips**, use **↑ / ↓** for the previous or next clip in the filtered list. Press **← / →** to step backward or forward **0.25 seconds**, or **Ctrl + ← / →** for **0.5 seconds**. Both stay within the current clip. **Space** plays or pauses, **R** replays, **L** toggles repeat and **M** toggles sound. Focused fields keep their normal controls; the focused timeline uses the arrows for precise 0.01-second adjustments instead.

Clip filters are grouped into General, Offense and Defense like the play logger. In either **Clips** view, choose **General → ★ For review** to see starred plays. Selections across groups, search, tags, review marks and statistic selections combine; switching groups does not filter by unit. Group counts show hidden selections, and Clear filters restores the full session. Text typed in a field filter matches that field case-insensitively; choosing a suggestion matches that value exactly. Comment filters match text within the corresponding offense or defense comment. Logger choices remain editable: type to narrow suggestions, the best exact, prefix, or substring match is highlighted automatically; press Enter to choose it or use arrow keys to select another, or press Enter on a new value to add it to the playbook.

**Acceptance check.** If Clips 4 and 9 are the only incompletions, replay stays on 4, Next takes the coach to 9, and automatic advance stops there. Clearing the filter leaves 9 selected in the full game. A player can follow the same sequence on a phone without opening an editor.

## Coaching review

Keep the team’s terms consistent by reusing values offered in each breakdown column. For a season review, select **All games** in Stats and filter to offense or defense.

The separate watch, breakdown and report views follow Hudl’s football workflow. Its breakdown table also supports suggested values, keyboard entry and saving edits. [Hudl breakdown data](https://support.hudl.com/s/article/edit-breakdown-data-hudl-classic?language=en_US) · [Hudl football workflow guide](https://static.hudl.com/craft/New-Hudl-Football-23-PreSeason-4-Tips-Sheet.pdf)
# Library and session editing

The Sessions view opens session creation and editing in an in-page dialog. The
dialog can be closed with Close, Cancel, or Escape when it is not saving.
In **Clips → Filters → Sessions**, choose **Season**, **Session type**
and sessions, then use **Find session** below the list to narrow the choices.
Searching that list does not clear a selection.

Signed-in reviewers can open **Clips → Private workspace** to save the
current filter for this team. On another device, choose **Restore private
filter**. This leaves shared and browser presets alone. **Sessions →
Resume last clip** opens the most recent clip you played on that team.

Inside a session, open **Columns** to show, hide and move columns.
Select **Wide video** for a meeting view. Name it and choose **Save new
layout**. You can save up to 30 layouts per team. Switch with **My
layouts**, save edits with **Update layout** or choose **Restore defaults**
to keep your named layouts and return to the original view.

Open **Filter presets** to save or reuse the current filters:
- **My filters** are local to this browser, account and team. On a shared
  device, only import older browser presets that belong to you. They had
  no recorded owner. Import moves them to your local list, not the team.
- **Coach filters** are shared with the active team. Members can apply
  them. Coaches and club managers can create, rename, replace and delete
  them. Renaming does not replace the filters. An unsaved name is kept if
  another coach changes that preset; reselect it before overwriting.

The main **Clips** tab searches across the team’s sessions. Its play fields,
session selection, type, session tags, and play tags combine as an
intersection. The viewer plays the filtered playlist in its displayed order;
previous, next, and automatic advance stay within those results. Opening a
result in its session and returning retains the library filters. The language
selector is also available before sign-in and stores the selected language in
the browser. Both **Clips** views use the same filter fields and matching rules;
the clip logger, playback and drawing controls use the selected language without
changing saved scouting values.
