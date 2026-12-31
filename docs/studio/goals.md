# Copyable Codex goals

**For continuous development, copy only the first code block.** It covers all six phases in one goal. Choose the starter or a phase prompt only if you want an earlier stopping point. Use one chat to coordinate changes on `feat/film-hub-studio`.

See OpenAI's [long-running work guide](https://learn.chatgpt.com/docs/long-running-work) for `/goal` usage. The [Studio brief](README.md) defines how to work, the [roadmap](roadmap.md) defines completion and the [verification guide](verification.md) defines the evidence.

## Full roadmap

The [execution rules](README.md#how-to-run-a-goal) tell the agent how to move between tasks. The [completion checks](roadmap.md#finish-the-chosen-scope) cover all 38 features and the six demonstrations. Each progress update should identify the verified count, remaining gaps and the next action the agent is taking.

```text
/goal Build and verify all 38 selected Film Hub Studio features on feat/film-hub-studio only. Follow AGENTS.md and docs/studio/README.md. Use docs/studio/roadmap.md as the work queue and docs/studio/verification.md for acceptance. All 5 Must and 33 Want items are required. Start coding the first unfinished, unblocked item now. For a fresh start, implement Drill end to end so a saved Serve filter returns exactly Q1 and Q3 in Stats, replay and CSV after reload. Then finish the remaining field types and continue through all 16 groups across customization, presentation, rosters, scouting, player review and playback. Keep one uploaded file per play and support both flag football and a team with no football fields. After each change, test real behavior, get independent review, fix findings, record evidence by ID, commit, push and check CI for that SHA. Immediately begin the next ready item without asking me to continue. Plans, demos, green builds and phase endings are checkpoints. If blocked, try another approach, continue independent work and revisit the gap. Before finishing, audit all 38 IDs, run all six demonstrations and the integrated checks, fix regressions and confirm passing CI on the final pushed SHA. If no authorized work can advance, report the exact blocker and next action with the goal incomplete. Preserve unrelated edits. Never modify main or deploy.
```

## Small first delivery

Use this to test the design before committing to all the field types. A successful demonstration covers part of group 1.1. Leave incomplete checkboxes open.

```text
/goal On feat/film-hub-studio only, implement the first Drill choice field from docs/studio/roadmap.md group 1.1. Follow AGENTS.md and docs/studio/README.md. Prove a coach can define, log, edit, reload, filter, save, count, replay and export it using the Team B fixture in docs/studio/verification.md. Preserve Team A and deny cross-team access. Add regression tests, verify independently, record partial progress, commit, push and check CI. Stop at this working example. Leave main untouched.
```

## One phase at a time

Run these in order for the complete plan. When starting later, verify prerequisites against the branch first. Keep each run within its named phase. Report a genuine missing dependency if it prevents completion after other independent work.

### Phase 1 — Customization

```text
/goal Implement and verify only Phase 1 of docs/studio/roadmap.md on feat/film-hub-studio. Follow AGENTS.md and docs/studio/README.md. Start with Drill, then complete all nine outcomes for typed fields, season history, terminology, scoped access and personal layouts. Demonstrate both teams and direct API denial cases from docs/studio/verification.md. Record evidence, commit verified changes, push this branch and check CI. Leave main untouched.
```

### Phase 2 — Presentation

```text
/goal Implement and verify only Phase 2 of docs/studio/roadmap.md on feat/film-hub-studio. Follow AGENTS.md and docs/studio/README.md. Deliver all seven outcomes including reusable playlists, a private presenter view, clean projection and a revocable phone remote. Test repeated plays, context return, reconnect and access loss in separate browser contexts. Record evidence, commit, push this branch and check CI. Leave main untouched.
```

### Phase 3 — Rosters and logging

```text
/goal Implement and verify only Phase 3 of docs/studio/roadmap.md on feat/film-hub-studio. Follow AGENTS.md and docs/studio/README.md. Complete all seven outcomes. Log a catch for a guest without an account, disambiguate duplicate numbers, link and undo old labels, then exercise field copying, review queues, shortcuts and safe import retries. Record evidence, commit, push this branch and check CI. Leave main untouched.
```

### Phase 4 — Scouting

```text
/goal Implement and verify only Phase 4 of docs/studio/roadmap.md on feat/film-hub-studio. Follow AGENTS.md and docs/studio/README.md. Complete all eight outcomes. Prove selection, replay and export agree on play IDs, verify the numerical examples in docs/studio/verification.md and handle missing attribution and unmapped football concepts. Record evidence, commit, push this branch and check CI. Leave main untouched.
```

### Phase 5 — Player review

```text
/goal Implement and verify only Phase 5 of docs/studio/roadmap.md on feat/film-hub-studio. Follow AGENTS.md and docs/studio/README.md. Deliver My snaps, timed answers, time-linked questions and consent-checked highlight exports. Prove roster selection grants no access and revocation prevents restricted viewing or export. Record evidence, commit, push this branch and check CI. Leave main untouched.
```

### Phase 6 — Playback and storage

```text
/goal Implement and verify only Phase 6 of docs/studio/roadmap.md on feat/film-hub-studio. Follow AGENTS.md and docs/studio/README.md. Deliver mobile previews, accurate frame stepping and a storage forecast. Exercise the bounded CPU worker, seeking, failure recovery and hard-linked copies with synthetic media. Report measured performance and hardware limitations. Record evidence, commit, push this branch and check CI. Leave main untouched.
```

## Resume the full roadmap

Use this in a fresh chat after an interrupted full run. For a paused single-phase effort, reuse that phase's prompt to keep its scope.

```text
/goal Resume the full 38-feature Film Hub Studio goal on feat/film-hub-studio only. Follow AGENTS.md and the full-run instructions in docs/studio/README.md. Reconcile local changes, upstream commits, CI and evidence in docs/studio/roadmap.md. Preserve partial work and unrelated edits. Reopen regressions and unproven items. Immediately implement the first ready gap and continue through every remaining group without a phase handoff. Test each change against docs/studio/verification.md, get independent review, correct findings, record evidence, commit, push and check CI. Work around blocked items and return to them. Complete only with 38 verified IDs, six passing demonstrations, integrated checks and green CI for the final pushed SHA. If all remaining work is blocked, report the missing prerequisites and exact next steps as incomplete. Leave main untouched and do not deploy.
```
