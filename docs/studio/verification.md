# Studio verification guide

Use the relevant scenarios for each change. These are acceptance criteria for future implementations. They make no claim that the current application passes them. Extend existing tests where practical and keep all data synthetic.

## Reusable test library

In disposable storage create two teams in one club and an unrelated club. Give one account different roles on the two teams. Include a second user on the same team. Use separate, short, playable files with distinguishable frames, including two with identical display titles. Keep all identifiers below as fixture aliases.

**Team A** keeps the existing flag football setup. Upload three files in order to session S1. Use the same down and distance, offensive perspective and possession for this controlled example. Add S2 and S3 with independent ordered plays for multi-session tests.

| ID | Formation | Result | Receiver evidence |
| --- | --- | --- | --- |
| P1 | Trips | Catch | Legacy text “#12”, later confirmed as player R |
| P2 | Trips | Drop | Player R explicitly confirmed as the intended receiver |
| P3 | Bunch | Run | No receiver |

**Team B** uses generic sessions and calls each play a rally. Create choice fields Drill and Outcome. Upload Q1, Q2 and Q3 separately in one batch. Set Q1 and Q3 to Serve, Q2 to Return. Set Outcome to Won, Lost and Lost respectively. Never require football data. Use the same display name for one field in both teams, with different internal IDs and options.

## Acceptance scenarios

### Configuration and compatibility

- Create Drill, log Q1 in the player, edit Q3 in Breakdown, reload and save a Serve filter. The two results are Q1 and Q3 in order. Verify filter restoration, replay and two CSV rows. “Won among serves” is 1/2 when custom statistics are enabled.
- Add a decimal, a checkbox, a label with accents and an optional participant. Round-trip 0, 0.5, false and missing distinctly. Reject invalid types, unknown options, cross-team IDs and conflicting aliases without partial writes. Export quoted text safely.
- Switch English and German. Rename a choice in the next season and retire an older choice. A previous report still explains the original plays and a previous saved filter resolves them. Updating another field preserves unrecognized legacy text.
- Exercise an upgrade with pre-existing plays, saved presets, drawings and comments, plus a clean install in disposable databases. Test retained APIs and current clients including proxy and development modes when authentication changes. Preserve [upload recovery](../upload-recovery.md) and intentional duplicate behavior.

### Access, privacy and cross-device behavior

Test server responses and persisted results as well as visible controls. Start from the [existing account rules](../accounts.md).

| User or action | Required result |
| --- | --- |
| Upload-only operator assigned S1 | Upload to S1. Deny unrelated session access, film review, tagging, exports and grants beyond that scope. |
| Assigned analyst | Allow authorized review and tagging in S1. Deny changes to S2, team configuration, media deletion and grant management. |
| Existing member, coach, club manager and maintainer | Preserve current grants and the member edit setting. Maintainer status alone grants no film. |
| Switch teams or revoke access in another tab | Reject stale actions, clear inaccessible state and recheck downloads, playback, links and remote controls. |
| Another device, another user or another team | Restore only the correct private workspace. Check that personal layouts, roster selections and private notes cannot be read across accounts or teams. |
| Copy, move, trash or restore a session | Keep authorized film readable. Remap or explicitly resolve incompatible team-specific fields and players. Never expose a foreign record, stale link, private note or orphaned media job. |

Check the unrelated club even when team names, jersey numbers and play titles match. Cover denial through direct requests with mismatched parent and child IDs. Check background jobs and cache keys as well as HTTP handlers.

### Teaching and presentation

1. Build `P1 → P2 → P1` plus plays from S2 and S3. Reorder and reload. Open context from the second P1, view the next original play P2, then return to the second occurrence. Confirm distinct teaching layers and unchanged originals. Remove or restrict a source in a disposable copy and recover gracefully.
2. Open presenter, clean projection and phone in separate browser contexts. Pair, advance once, pause, reveal, disconnect and reconnect. Verify the projection receives no private prompts, even in network payloads. Validate reduced motion, keyboard navigation, focus and browser autoplay restrictions.
3. Try an expired challenge, a second use, another account without control rights and a second controller competing for control. Require an explicit handover or reject it. Replay a command after reconnect and confirm it advances only once. Revoke, sign out, switch teams and end the presentation. Each invalidates control.
4. Use the deployed origin pattern in a disposable setup without changing public bindings. Record whether the phone was emulated or physical. A simulated viewport cannot establish real network or device behavior.

### Players, import and learning

- Create two roster records with number 12 and one guest with no account. A text match alone must never pick a player. Preview and confirm just P1, then undo. The original “#12” survives. Change R's number next season and verify the old label and attribution remain explainable.
- Carry only formation to the next play. Check an existing value, a blank, the last play and typing inside a text box. Fix a missing field and check the queue. Try a mapped import with duplicate rows, invalid values, repeated titles and a foreign play ID. Cancel with zero writes. Confirm valid changes and retry without duplication.
- Tag two participants on P1 and one in two roles. Each appropriate queue includes P1 once. A roster filter never unlocks restricted media. Pause a lesson at 4 seconds in a longer play, answer, reveal and return from a question link to that local time. Revoke access and retest the link and notification.
- Nominate a highlight. Confirm unapproved, withdrawn and missing-consent items cannot be exported or downloaded. Inspect a successful synthetic export for private text, graphics and source mutations. Exercise failure, cleanup and retry.

### Scouting arithmetic

- Whole S1 contains three plays. Filtering to Trips yields **P1 and P2 only**. Selection Stats, exported plays and replay must agree on both IDs. Clear, return, narrow to zero and switch sessions. A duplicate playlist item must not change the sample.
- Trips has two passes in two plays. The same-situation baseline including Trips is two in three. The difference is **+33.3 percentage points** to one decimal. Show both sample sizes and flag the tiny sample. Preserve an explicit unknown category for unmapped results. A zero denominator has no rate.
- After confirmation R has one catch, one drop and two documented targets, or **50%**. Repeat with catch-only data and no documented intended-receiver semantics. Show catches and the coverage gap, withholding a misleading target rate. Add unassigned attempts, defensive plays, spikes, sacks and throwaways as separate edge cases. Keep target eligibility distinct from existing pass classification.
- Remove P2 from view. P3 never becomes the immediate successor of P1. Break a possession between P2 and P3 and check again. Test missing boundaries, incomplete drives and a drive with no score. Reverse home and away for a second opponent game and confirm the same perspective.
- Use only Drill and Outcome on Team B. No drive chart, down filter or football-only statistic is required. Check that names and aliases never merge the two teams' samples.

### Playback under load

The target host has a Ryzen 5 5600G (6 cores, 12 threads), 16 GB RAM, integrated Vega 7, a 1 TB NVMe drive, two 6 TB disks and 1 Gbit Ethernet. Raw capacity is not usable free space. Inspect the actual media filesystem. Do not assume a RAID layout, dedicated GPU or available inference budget.

- Respect the [home worker](../../compose.home.yaml) limits of two CPUs and 2 GB memory. Start with one bounded job at a time. Compare an idle baseline with an upload batch, viewing and a queued derivative. Record hardware, sample sizes, startup and seek times, peak memory, processing time, queue delay and disk growth. Label estimates or tests on different hardware.
- Check authenticated HTTP byte ranges, failed preview, missing derivative, worker restart, low space and recovery. Confirm ordinary playback, original files and timestamps survive. Use frame-numbered constant and variable frame rate material for stepping forward and back at both ends.
- Compare a real file and a hard-linked session copy on disposable storage. Account for physical blocks once, include retained trash and temporary overhead, and verify the empty-history and unavailable-space cases. Never fill a live disk to simulate failure.

## Commands and evidence

Use the [development guide](../local-development.md) and [contribution checks](../../CONTRIBUTING.md) for setup. Run focused tests during each change and the relevant wider checks before handoff.

| Change | Check |
| --- | --- |
| Backend | `cd backend && python -m pytest -q`. Extend [API](../../backend/tests/test_api.py), [presets](../../backend/tests/test_filter_presets.py), [transfers](../../backend/tests/test_session_transfers.py), [migrations](../../backend/tests/test_migrations.py) and [worker](../../backend/tests/test_worker.py) coverage as relevant. |
| Frontend | Read [frontend instructions](../../frontend/AGENTS.md). Run `cd frontend && npm run typecheck` and `npm run build` in that directory. Avoid concurrent writers to `.next`. |
| Browser | Follow [browser navigation checks](../local-development.md#browser-navigation-checks). Exercise desktop and phone, English and German, keyboard and touch, loading, empty, denied, failed and restored states. Pair mocked tests with a real disposable API and media for permissions, streaming and multi-device behavior. |
| Integrated changes | From the root run `bash scripts/format.sh --check` and `bash scripts/check.sh`. Run both [Compose validation commands](../../CONTRIBUTING.md) on the host for Compose changes. |
| Agent setup | `python scripts/check-agents.py` and, for editor mounts, `python scripts/check-devcontainer-instructions.py`. |

For each group record the IDs, actual tests and observable result in the roadmap. Keep detailed reproduction notes in the run ledger. Distinguish passed, failed, unavailable and pending checks. Report exact commit and Actions link after pushing. Never use live footage, production migrations or deployment as a test.
