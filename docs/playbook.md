# Scout a game with the playbook

Open a game in **Clips**. Select the first play and select the **Open entry window** icon at the right end of the General, Offense and Defense tabs. Move that window to the second screen. The video stays in the original window. The board identifies the current game and clip so you can check which snap you are logging.

## Build the team’s call list

From the library, open **Playbook** to prepare presets before creating a game. Coaches can add, edit and delete presets. Players can browse them. Choose **Offense** and enter a formation and an offensive call. For example, enter _Trips_ and _Mesh_, name the preset _Trips Mesh_, then choose **Save preset**. Add another call under _Trips_ to build the list for that formation. On **Defense**, enter the defensive call, alignment and coverage. Presets belong to the team and are available across its games.

## Log the next snap

Start in **General** to record the unit, down and result. Open **Offense** for formations and offensive calls, or **Defense** for defensive calls, alignments and coverages. Choose a preset to fill several fields or type your own values. Edits save automatically. To correct a saved value, edit or clear its field.

Advance the player and check the clip title on the board. Open **Stats** afterward to count the recorded fields and replay matching clips. Each clip keeps its own values if a preset is subsequently removed.

## Recheck

1. Save two offensive calls under different formations. Change formation and inspect the call suggestions.
2. Use a preset on a new clip, change its result and reload. Confirm the saved values and the count in Stats.
3. With the second window open, change clips manually, allow automatic advance, and select a filtered group from Stats. Verify the board title and the destination of the next edit each time.
4. Sign in with a different team and check that its playbook contains only that team’s definitions.

In the workbook, the *Auswertung* sheet uses `INDIRECT` to count values from the selected game sheet. In the Playbook tab, selecting a formation narrows offensive call suggestions. On defense, the call narrows alignments, and the call and alignment together narrow coverages. You can also enter a new value when adding a preset. Film Hub stores presets in its database starting with migration 0016.
