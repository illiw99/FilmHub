# Film Hub Studio

A coach uploads separate plays, tags them using the team's language, finds a pattern in the data, then teaches it from a phone-controlled presentation. A player can revisit their own reps even when some teammates have no Film Hub account.

This is the development plan for `feat/film-hub-studio`. For current behavior see the [product guide](../README.md) and [code map](../code-map.md).

| Start here | Use it to |
| --- | --- |
| [Codex goals](goals.md) | Start all six phases, work on one phase or resume a previous run. |
| [Roadmap](roadmap.md) | Pick the next piece of work and see exactly how to demonstrate it. |
| [Feature decisions](decisions.md) | Check what was selected, deferred or declined. |
| [Verification](verification.md) | Reproduce the same scenarios across teams, devices and releases. |

## The product boundary

**One uploaded source file is one play.** A session can contain a batch of already cut videos. A play has its own identity, order, metadata and local video clock. Lessons reference these plays. Previews and exported reels are derived media. Never require continuous game footage, game-wide timestamps, automatic splitting or full-game ingestion.

**Flag football is the first configuration.** Keep today's teams, plays, translations, filters and statistics usable without a setup project. A second team must be able to call its plays “rallies”, log “Drill” and “Outcome”, and review or present them without supplying a down, side, receiver or drive. Prove this with data in tests. No new sport picker or preset catalog is needed.

**A participant can exist without a login.** A coach can type “12”, choose a season roster entry or add a player while logging a catch. Preserve the text already recorded on old plays. A roster selection never creates an invitation, account, permission or identity claim.

## Build on the existing system

| Current starting point | Design rule for new work |
| --- | --- |
| [Game, Film, Clip and PlaybookOption](../../backend/app/models.py), [uploads](../../frontend/features/film/upload-plays.tsx) | Identify each play by `Film.id` and respect the existing order in `Film.position`. Keep ungrouped film and the legacy `Clip` excerpt API usable. Preserve [batch recovery](../upload-recovery.md), duplicate checks, media processing and direct streaming. |
| [API validation](../../backend/app/main.py), [presets](../../backend/app/filter_presets.py), [play data](../../frontend/features/film/play-metadata.tsx), [Breakdown](../../frontend/features/library/scout-sheet.tsx) | Team choices already exist for fixed fields. Add typed definitions with stable field and option IDs, scope and version. Keep existing typed columns and `scout` values readable. Use a shared field contract across clients, API validation, filters, reports and exports. |
| [Result classification](../../frontend/features/library/play-result.ts), [Stats](../../frontend/features/library/game-stats.tsx), [filters](../../frontend/features/library/play-filters.tsx) | Map optional concepts such as completion or possession explicitly. Labels and translations are presentation data. Only offer a metric when the inputs have meaning for that team. Explain missing observations and use the same authorized play IDs for counts, replay and export. |
| [Team access](../../backend/app/team_access.py), [accounts](../accounts.md), [transfers](../../backend/app/session_transfers.py) | Scope each new record and check parent references on the server. Review new models against existing scoping rules. Define what happens on switch, transfer, trash and restore. Never carry another team's private preferences, grants or roster links into a copy. |
| [Home deployment](../home-server.md), [worker](../../backend/app/worker.py), [resource limits](../../compose.home.yaml) | Support the existing self-hosted CPU deployment. Keep ordinary viewing, tagging and reporting functional without a GPU, AI model, external service or additional open port. |

Use additive, tested changes. Introduce compatibility mappings before changing consumers. Keep existing API clients, team data, coaching shortcuts and saved views working. Avoid a platform rewrite or a second app for another sport.

## How to run a goal

The full goal covers **all 38 selected outcomes in 16 groups**. The first example, every group and each phase are checkpoints. A starter or single-phase prompt narrows the scope only when the user explicitly chooses it. Keep the [feature decisions](decisions.md) intact.

1. Confirm `git branch --show-current` is `feat/film-hub-studio` and the configured upstream is `origin/feat/film-hub-studio`. Protect unrelated edits. If the branch is wrong, switch safely to the existing feature branch before editing. Resolve an unsafe checkout without discarding changes.
2. Read [AGENTS.md](../../AGENTS.md) and any instructions for the paths involved. Reconcile the requested scope with the roadmap, recent commits, tests and Actions for the pushed commits. Treat a checked item with a regression or missing evidence as unfinished. Reuse working behavior wherever it already meets the criteria.
3. Pick the earliest unfinished item whose prerequisites are ready. Reproduce the gap or add a failing regression test, then implement the smallest change a coach or player can exercise. Include persistence, API, permissions, UI, translations and tests as applicable. Move from planning into implementation in the same run.
4. Follow the repository's generator and independent evaluator workflow. Review correctness first, then quality. Fix and retest material findings. Use [verification](verification.md) to choose tests and realistic browser checks.
5. Add evidence beneath the roadmap group in the implementation commit. Update the product guide and code map when behavior changes. Check the ID only after its complete behavior passes review and applicable local checks. Leave partial items open. A passing build, a mock alone or a new control without working behavior cannot establish completion.
6. Commit verified changes, push only this feature branch and inspect Actions for each pushed SHA. Track pending runs in the run ledger. Continue safe independent work while CI runs. Investigate failed jobs, repair regressions and recheck the corrected commit. A failed or pending required check keeps the affected work open for final acceptance.
7. After every change, look for the next unfinished item in scope, including gaps in earlier groups. Start it immediately. At each phase boundary in a full run, exercise that phase's demonstration, fix regressions, report verified IDs out of 38 and begin the next ready group. Keep progress updates separate from the final handoff.

### When progress stalls

| Situation | Next action |
| --- | --- |
| The first Drill example passes | Keep group 1.1 open. Implement the remaining field types and consistent editing. Continue to season history, access and saved layouts. |
| A later feature supplies a dependency | Complete participant text support now and integrate roster IDs in 3.1. Test Serve counts now and calculate “Won among serves” in 4.1. Record the later check and revisit it as soon as its dependency lands. |
| A check fails or an approach stalls | Reproduce it, distinguish baseline issues from regressions, diagnose the cause and try a materially different fix. Re-run the failing case and neighboring behavior. Keep the acceptance criteria intact. |
| A prerequisite is unavailable | Record the affected IDs, exact gap and attempted recovery. Run available checks and advance other ready items, even in a later phase. For example, phone pairing trouble need not stop roster work. Distinguish emulation from physical-device evidence. |
| Only CI remains | Wait for active runs and inspect their results. If CI cannot be observed, record the affected SHA and the missing access. Leave that check unresolved. |

Before any full-run handoff, scan all six phases for unchecked items, unresolved evidence or regressions. If any authorized implementation, test, repair or verification can advance the goal, do it now. If every remaining path requires an external change or user decision, report the affected IDs, attempts, exact prerequisite and first action on resume. Keep the goal incomplete. Honor an explicit user pause or change of scope.

## Resume after an interruption

A fresh chat should be able to resume from this branch and the roadmap alone. Use `git status -sb`, `git log --oneline main..HEAD`, `git diff` and `git diff --cached` to distinguish committed work from local changes. Compare the upstream with local HEAD. Check for verified local commits awaiting a push and inspect outstanding runs. Reproduce unfinished behavior before replacing any partial implementation. Continue from the first actionable gap without repeating completed phases.

Use this format for a short progress note beneath the relevant roadmap group. Replace the placeholders with actual observations.

```text
<IDs> — <partial or verified>. <Test path and case> expected <result> and observed <result>.
<Relevant failure or denial case and result>. Review — <verdict or gap>.
Remaining work, if any — <dependency, attempted recovery and next reproducible step>.
```

Keep private data, credentials, footage and machine-specific state out of tracked progress notes.
