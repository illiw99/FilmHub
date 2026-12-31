# Studio feature decisions

The original 100 choices are split between the [implementation roadmap](roadmap.md) and this register. The roadmap contains **5 Must** and **33 Want**. This page holds **24 Maybe** and **38 No**. There are no undecided items.

Only the selected outcomes belong to the full implementation goal. Preserve existing behavior even when a proposed extension was declined. A later explicit product decision can move an ID between lists. Keep the ID and update its acceptance criteria, dependencies and totals together.

| Phase | Must | Want | Total |
| --- | --- | --- | ---: |
| 1. Customization and access | A02, A08, A10, J05 | A01, A03, A07, G01, J04 | 9 |
| 2. Playlists and presentation | B12 | B01, B05, B08, B09, B10, J09 | 7 |
| 3. Rosters and logging | — | D01, D02, D04, G02, G03, G06, J01 | 7 |
| 4. Scouting | — | A09, C01, C04, C05, C07, C09, C11, J02 | 8 |
| 5. Player review | — | E02, E03, E05, J07 | 4 |
| 6. Playback and storage | — | I04, I06, J08 | 3 |

## Maybe later

Keep these ideas out of the implementation queue until explicitly chosen.

| Area | Deferred ideas |
| --- | --- |
| Customization | A11 Club template library |
| Presentation | B02 Mark in and out · B06 Side-by-side reps · B07 Teaching chapters |
| Scouting | C02 Ranges and exclusions · C06 Find the exceptions |
| Roster | D03 Free text and unknown players · D07 Separate targets and receptions · D08 Roster import · D09 Opponent roster |
| Player | E01 Position-group assignments · E04 Private position grades · E08 Personal home screen · E09 Private player notebook |
| Assistance | F02 Suggest the next situation · F03 Ask a film question · F04 Evidence-linked scout brief |
| Logging | G09 One-tap play presets |
| Practice | H02 Scout cards from film · H03 Reusable diagrams · H05 Call-to-film playbook |
| Video | I02 Synchronized camera angles · I05 Zoom and follow |
| Library | J03 Fast season browsing |

## No

These proposals are outside the approved product scope.

| Area | Declined ideas |
| --- | --- |
| Customization | A04 Conditional forms · A05 Flag and tackle presets · A06 Special teams and tries |
| Presentation | B03 Live search or fixed lesson · B04 Pre-snap reveal · B11 Published lesson versions |
| Scouting | C03 Replayable tendency tables · C08 Weekly opponent report · C10 Field maps · C12 Recent games versus season |
| Roster | D05 Link an account later · D06 Game-day numbers |
| Player | E06 Player self-review · E07 Learning progress |
| Assistance | F01 Breakdown consistency checks · F05 Automatic snap suggestions · F06 Scoreboard reading · F07 Find similar looks · F08 Dictate a breakdown · F09 Draft film quizzes · F10 Transcribe coaching notes · F11 Automatic player tracking |
| Logging | G04 Bulk edits with preview · G05 Spreadsheet paste · G07 Divide the breakdown · G08 Resolve competing edits |
| Practice | H01 Mistake to practice rep · H04 Practice script · H06 Install packages · H07 Field mode · H08 Tendency-based practice · H09 Practice versus game execution |
| Video | I01 Whole-game cutting · I03 Resume partial files · I07 Coach voice-over · I08 Practice capture remote · I09 Timeline thumbnails |
| Library | J06 Clean film exchange |

## Boundaries that affect implementation

- **One play per upload.** Keep current batch recovery. A dropped connection can retry a file. No long recording, timeline cutting or byte-level resume is required. A highlight reel is an approved output.
- **Generalization.** Keep current flag football defaults. Let a team configure its own names, fields and applicable reports. A new sport should not require another hard-coded branch of the application.
- **Catch attribution.** Preserve existing strings. Quick add, explicit matching and undo cover the selected work. A separate unknown-player workflow, roster spreadsheet importer and new pair of target and reception fields remain deferred. Report only what existing data and confirmed mappings support.
- **Personalization.** “My snaps” is a private saved selection on accessible film. A player tag never proves who owns an account. A teacher's timed question belongs to an item. It does not require player grading, progress tracking or general pre-snap mode.
- **Reporting.** Counts must explain their source plays. This does not require a separate tendency-table builder. A custom statistic uses validated, deterministic field conditions.
- **AI.** No inference service is required by any selected feature. If assistance is chosen later, start with a separate opt-in trial using synthetic structured data. Measure contention with normal viewing and processing on the home server before enabling it. Keep private team data local and retain human confirmation.
