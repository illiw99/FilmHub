# Film Hub product plan

A coach coming off the field should be able to create Saturday’s game, drop in the clips and start watching. At the next team meeting, the coach should be able to answer “Which passes did we miss?” and replay those snaps directly from the game statistics.

The organizing rule is **team → game → clips**. Opening a game gives the coach two views, **Clips** and **Stats**. A clip in the game list represents one play. A coach can save a shorter teaching excerpt inside that clip. The excerpt shares the play’s breakdown and contributes no additional play to the statistics.

## 1. Make the game library easy to scan

Show the active team, a compact list of recent games and one primary action, **＋ New game**. Each row shows the opponent or game title, date and clip count. Show an upload status only while a clip needs attention. Put search at the top, filters behind a filter button, and team and user administration in the team menu.

Use familiar symbols where the action is recognizable. **▶ / ⏸** controls playback, **↺** replays the current clip, **☆ / ★** marks it for review, and **⋯** opens a menu with named actions such as *Rename game* and *Move clip*. Keep visible words on **New game**, **Add clips**, **Clips** and **Stats** so a first-time user can find them. Give each icon button an accessible name, visible keyboard focus and a generous touch target. Use shape as well as color to show selection.

**Acceptance check.** On a phone and with a keyboard, a first-time coach can identify the active team, open the correct one of two games against the same opponent, and find New game without instructions. A player opening the library sees actions available to their role.

## 2. Create a game and put clips straight into it

Ask for the opponent or game name and show an editable date defaulted to today. Save directly into the new game with **Add clips** ready. Season, competition, tags and notes can be filled in later. Let a coach choose several files at once, see which ones are ready, and retry an individual failed upload. Keep the destination game visible during upload.

Manage clips where they are watched. A coach can rename a clip, change game order or move a misplaced clip to another game on the same team. The clip carries its notes, breakdown and saved excerpts. Existing unassigned uploads get an **Assign to game** action.

**Acceptance check.** Create a game, add three clips and play the first ready one while the others process. Move one to a second game, reorder the remaining two and refresh. Both games show the correct clips, counts and order.

## 3. Turn play breakdown into game statistics

Put **Log play** beside the video. Start with down, formation and result. Offer distance, offensive and defensive calls, tags and a coaching note in the expanded editor. Reuse recent calls and formations. **Save and next** lets a coach log a game in one pass. Players see the saved values when they watch.

Start **Stats** with a breakdown by down, formation usage and pass completions. Counts use distinct plays in the selected game. Show missing field values as *Unlogged*. For passing, give the coach a structured way to mark an offensive pass as complete, incomplete or intercepted. Calculate completion rate from those recorded attempts. Show the fraction alongside the percentage, and show “No recorded attempts” when the denominator is zero. Selecting a stat opens the clips behind it.

**Acceptance check.** Log two completions and one incompletion, then leave a fourth play unlogged. Stats shows **2/3 complete (67%)**. Select *Incomplete* to replay that one snap. Logging the fourth as an incomplete pass changes the figure to **2/4 (50%)**. Saving a teaching excerpt or replaying a clip leaves the counts intact.

## 4. Make repeat viewing effortless

Open a clip with the video, play/pause, previous, next and replay immediately available. Keep speed, loop and drawing tools within reach. On a phone, put the selected play’s details below the video. Preserve the current game, filter and clip when moving between Clips and Stats.

**Acceptance check.** If Clips 4 and 9 are the only incompletions, replay stays on 4, Next takes the coach to 9, and automatic advance stops there. Clearing the filter leaves 9 selected in the full game. A player can follow the same sequence on a phone without opening an editor.

## First delivery

Ship the library and the **New game → Add clips → Watch** path together. Test it with a coach on a phone using two games and a handful of sample clips. Then use that same footage to check the logging, statistics and replay steps above. These are delivery criteria for the redesign.
