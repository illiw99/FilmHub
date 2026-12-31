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

1. Confirm `git branch --show-current` is `feat/film-hub-studio` and the configured upstream is `origin/feat/film-hub-studio`. Protect unrelated edits. If the branch is wrong, switch safely to the existing feature branch before editing. Resolve an unsafe checkout without discarding changes.
2. Read [AGENTS.md](../../AGENTS.md) and any instructions for the paths involved. Reconcile the requested scope with the roadmap, recent commits, tests and Actions for the pushed commits. Treat a checked item with a regression or missing evidence as unfinished. Reuse working behavior wherever it already meets the criteria.
3. Pick the earliest incomplete group in scope. Identify the smallest useful change a coach or player can exercise. Write down its expected result and failure cases, then implement through persistence, API and UI as needed. Keep related schema, permissions, translations and tests together.
4. Follow the repository's generator and independent evaluator workflow. Review correctness first, then quality. Fix and retest material findings. Use [verification](verification.md) to choose tests and realistic browser checks.
5. Check an item only when its whole outcome works. In the same commit, add a short evidence line beneath its group with the relevant IDs, test paths or test names and observed result. Record partial work without checking the item. Update current product docs and the code map when behavior changes.
6. Commit only verified changes, push only this feature branch and inspect Actions for that SHA. Fix regressions in scope. Use Git history for commit IDs and the run ledger for CI links, remaining risks and the next step. Avoid follow-up commits just to record a commit's own hash.
7. Continue into the next authorized group without waiting for routine confirmation. If blocked, record the exact missing prerequisite, attempts and next action, then advance independent work in scope. Never mark blocked work complete. Stop at the requested boundary and report evidence, commits, CI and any remaining blockers.

## Resume after an interruption

A fresh chat should be able to resume from this branch and the roadmap alone. Use `git status -sb`, `git log --oneline main..HEAD` and `git diff` to distinguish committed work from local changes. Check for verified local commits awaiting a push and inspect the last pushed run. Reproduce unfinished behavior before replacing any partial implementation.

Use this format for a short progress note beneath the relevant roadmap group. Replace the placeholders with actual observations.

```text
<IDs> — <partial or verified>. <Test name or path> demonstrated <observable result>.
Remaining work or blocker, if any — <next reproducible step>.
```

Keep private data, credentials, footage and machine-specific state out of tracked progress notes.
