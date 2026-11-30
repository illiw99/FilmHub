# Film Hub team film room

Film Hub is a private, Hudl-inspired film room for a flag football team. A coach preparing for practice should be able to open Saturday’s game, find every third down from Trips, and show the players those snaps in sequence. The same play the coach breaks down at a desk should open on a player’s phone with the video, call and coaching note together.

## From the library to the field

| Where | What the team should be able to do |
| --- | --- |
| Team library | Recognize a game by opponent, date and competition. See how many plays are ready. Find practices alongside games, narrow by season or session type, and put loose uploads into the right game. |
| Game | Open one game to watch film or manage its plays. A coach can batch-upload, correct game details, move a misplaced play and set game order. Moving a play carries its breakdown and clip references with it. |
| Play viewer | Select a row to see its video and fields together. Step, slow down, replay or draw on a frame. Keep the selected row visible as the video advances. On a phone, put the video first and the selected play’s information directly below. |
| Clips | Mark the start and end of a teaching moment, name it, and return to the source play in one action. Let a coach adjust or remove the excerpt independently of the recording. |
| Teams and people | Give each team its own film, roster and vocabulary. A maintainer invites people and manages membership. A coach manages the team's film. A player watches, filters and reads coaching notes. A person who belongs to two teams should see which team is active before uploading or inviting anyone. |

A **game** groups plays from one event. Practices and camps use the same structure. A **play** is the unit the team logs and filters, usually one uploaded recording of a snap. A **clip** is a named time range within a recording. Two clips from the same play can illustrate different points while sharing that play’s down, calls and result.

## Log a play once

Give each fact its own field so the team can ask a precise question later. A coach can record the down on a first pass through the game, leave unknowns blank and fill in the calls after practice. A blank distance means “unrecorded.” Zero is a recorded distance.

| Play field | Example | How the team uses it |
| --- | --- | --- |
| Down | 3rd or PAT | Pick a down. Track extra-point attempts separately. |
| Distance to gain | 7 yards | Find long-yardage situations using a numeric range. |
| Formation | Trips Right | Reuse the same formation name across games. |
| Offensive call | Flood | Find every time the offense ran a particular call. |
| Defensive call | Cover 2 | Compare the responses to a coverage or pressure. |
| Result | Incomplete | Compare outcomes for the same formation or call. |
| Tags and review star | Red zone, ★ | Add context and mark a play for the next team meeting. |
| Coaching note | “Check the flat defender before throwing deep.” | Explain what to look for when the player rewatches the snap. |

**Example review.** Plays 4 and 16 are third down, Trips Right, with 7 and 9 yards to gain. Play 9 has the same formation on second down. Filtering by third down, Trips Right and at least 5 yards should return plays 4 and 16 in game order. Next from play 4 should go to play 16. Clearing the filters should restore the full game with play 16 still selected. A coach can use “distance unrecorded” to find rows that still need breakdown.

Start with the shared fields above. If the team needs its own field, such as a yes/no **Blitz** flag, give it a name, type and team owner. A coach should be able to add it to the table and filter on it. Older plays should have a blank value until someone logs it.

## What works today

- **Library and games.** Coaches can create Match, Training, Camp and Other sessions, upload plays in batches, and assign ungrouped plays to a session. Game cards show dates, participants, play counts and processing information. The library supports search, session-type and tag filters.
- **Film review.** The game viewer supports keyboard navigation, slow playback, looping, automatic advance and frame drawings. A session/play link opens the selected play for a teammate with access. The current game table uses natural title order.
- **Play breakdown.** Coaches can save every field in the table above. Players get a read-only breakdown. Down, formation, result, tag and the shared review star have dedicated filters. Search also covers distance, calls and notes. Numeric range filters, team-defined fields and playback limited to filter matches are planned.
- **Clips and accounts.** The API stores named timestamp ranges. The game viewer currently hides the segment editor and list. Invitation-only accounts support coach and player memberships. Maintainers can issue invitations, change roles, disable accounts and revoke sessions. Team creation and switching still need a user interface.

## Build order and acceptance checks

| Priority | Deliverable | How the team can tell it works |
| --- | --- | --- |
| 1 | Review a filtered game end to end | Run the three-play example above. The table, count, Previous, Next and automatic advance agree. At the last match, playback stops. Zero matches gives the coach a way to clear the filters. |
| 2 | Keep the game library organized | Find two games against the same opponent by season and date. Move a misplaced play and verify its breakdown and clips still open. Reorder plays, refresh, and see the saved game order. |
| 3 | Bring teaching clips into the viewer | Save two excerpts from one play, reopen them on a phone, adjust one range and delete the other. The original play and its breakdown still open. |
| 4 | Manage teams, users and team-specific fields | Create a second team, invite a player, and give a coach membership in both teams. Switching teams changes the library and available fields. The player can watch their own team’s play. A direct video link from the other team denies access. |

Use these checks with a coach’s desktop and a player’s phone. The library should open directly into film. Keep upload and breakdown actions close to the game, and account administration in its own view.
