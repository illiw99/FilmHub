# Film Hub product plan

A coach coming off the field should be able to create Saturday’s game, drop in the clips and start watching. At the next team meeting, the coach should be able to answer “Which passes did we miss?” and replay those snaps directly from the game statistics.

The organizing rule is **team → game → clips**. Opening a game gives the coach three views, **Clips**, **Breakdown** and **Stats**. A clip in the game list represents one play. A coach can save a shorter teaching excerpt inside that clip. The excerpt shares the play’s breakdown and contributes no additional play to the statistics.

## 1. Make the game library easy to scan

Show the active team, a compact list of recent games and one primary action, **＋ New game**. Each row shows the opponent or game title, date and clip count. Show an upload status only while a clip needs attention. Put search at the top, filters behind a filter button, and team and user administration in the team menu.

Use familiar symbols where the action is recognizable. **▶ / ⏸** controls playback, **↺** replays the current clip, **☆ / ★** marks it for review, and **⋯** opens a menu with named actions such as *Rename game* and *Move clip*. Keep visible words on **New game**, **Add clips**, **Clips** and **Stats** so a first-time user can find them. Give each icon button an accessible name, visible keyboard focus and a generous touch target. Use shape as well as color to show selection.

**Acceptance check.** On a phone and with a keyboard, a first-time coach can identify the active team, open the correct one of two games against the same opponent, and find New game without instructions. A player opening the library sees actions available to their role.

## 2. Create a game and put clips straight into it

Ask for the opponent or game name and show an editable date defaulted to today. Save directly into the new game with **Add clips** ready. Season, competition, tags and notes can be filled in later. Let a coach choose several files at once, see which ones are ready, and retry an individual failed upload. Keep the destination game visible during upload.

Manage clips where they are watched. A coach can rename a clip, change game order or move a misplaced clip to another game on the same team. The clip carries its notes, breakdown and saved excerpts. Existing unassigned uploads get an **Assign to game** action.

In **Add clips**, coaches can resolve a public pCloud link to a direct download. Download that file to the device, then select it through the existing upload control to add it to the current game. Folder links are not supported.

Film Hub keeps the uploaded source alongside its playback copy. The playback copy is H.264 video capped at 1080p with AAC audio and fast-start metadata; retaining the source supports recovery and future re-encoding. Deleting a play removes both copies.

**Acceptance check.** Create a game, add three clips and play the first ready one while the others process. Move one to a second game, reorder the remaining two and refresh. Both games show the correct clips, counts and order.

## 3. Turn play breakdown into game statistics

**Log play** records the unit (offense or defense), down, formation and result beside the video. Open **More fields** for side, offensive and defensive calls, situation, distance in yards or a category, line to gain, play modifier, receiver and position, alignment, coverage, blitz, and coaching notes. The game and clip supply the date, tape and clip identity. Edits save automatically after a short pause. Clear a field to remove its value. Use the next-play control to advance through the current selection. For a second monitor, choose **Open entry window** and leave the video in the original window.

In **Breakdown**, each row is one clip. Use **Overview** for the most common fields, or switch to Situation, Offense, Defense or Outcome. Tab across a row or use Alt + Up/Down to keep the same column on the next clip. Select a suggestion or enter your own terminology. Rows save automatically. **Discard** cancels a pending row edit, and **Retry** resubmits after a failed save. Wait for save confirmation before closing the browser.

The scouting workbook’s *Auswertung* sheet counts offensive snaps, formations, sides and calls per tape. In **Stats**, choose a breakdown and a unit, then choose a second game or **All games**. The Total column combines selected games. **Count and % of column** shows how often a value occurred among eligible clips, including unlogged clips. Select a positive game count to replay its contributing clips in game order. **Export CSV** downloads the current breakdown, game columns and totals. Receivers, positions and defensive looks use the same report. Column values come from the team’s logged plays. A blank field appears as *Unlogged*. Replays and teaching excerpts add zero snaps to the totals.

For offensive snaps, Catch and Catch FD count as complete. Inc, Incomplete and Drop count as incomplete, and Pick counts as intercepted. A coach can set **Offensive pass** explicitly for ambiguous results such as TD. An explicit classification takes precedence. Defensive snaps, non-attempts and unclassified outcomes are excluded from the completion-rate denominator.

**Acceptance check.** Log two completions and one incompletion, then leave a fourth play unlogged. Stats shows **2/3 complete (67%)**. Select *Incomplete* to replay that one snap. Logging the fourth as an incomplete pass changes the figure to **2/4 (50%)**. Saving a teaching excerpt or replaying a clip leaves the counts intact.

## 4. Make repeat viewing effortless

Open a clip with the video, play/pause, previous, next and replay immediately available. Keep speed, loop and drawing tools within reach. On a phone, put the selected play’s details below the video. Preserve the current game, filter and clip when moving between Clips and Stats.

**Acceptance check.** If Clips 4 and 9 are the only incompletions, replay stays on 4, Next takes the coach to 9, and automatic advance stops there. Clearing the filter leaves 9 selected in the full game. A player can follow the same sequence on a phone without opening an editor.

## Coaching review

A coach can trim, rename or delete a teaching excerpt from its **⋯** menu under **Saved excerpts**. Keep the team’s terms consistent by reusing values offered in each breakdown column. For a season review, select **All games** in Stats and filter to offense or defense.

The separate watch, breakdown and report views follow Hudl’s football workflow. Its breakdown table also supports suggested values, keyboard entry and saving edits. [Hudl breakdown data](https://support.hudl.com/s/article/edit-breakdown-data-hudl-classic?language=en_US) · [Hudl football workflow guide](https://static.hudl.com/craft/New-Hudl-Football-23-PreSeason-4-Tips-Sheet.pdf)
