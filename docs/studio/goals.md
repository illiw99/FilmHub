# Copyable Codex goals

Use **one** prompt at a time in this repository on `feat/film-hub-studio`. For continuous development use the first prompt. For a smaller review point use the starter or a single phase. All prompts refer to tracked files so a new chat can pick up the work.

See OpenAI's [long-running work guide](https://learn.chatgpt.com/docs/long-running-work) for `/goal` usage. The [Studio brief](README.md) defines how to work, the [roadmap](roadmap.md) defines completion and the [verification guide](verification.md) defines the evidence.

## Full roadmap

```text
/goal Implement all 38 selected Film Hub Studio features on feat/film-hub-studio only. Follow AGENTS.md and docs/studio/README.md. Start at the first unverified item in docs/studio/roadmap.md and continue through all six phases. Keep one uploaded file per play, preserve flag football and prove the same workflow with a non-football team. Apply docs/studio/decisions.md and docs/studio/verification.md. Implement, independently verify, record evidence, commit, push and check CI for each completed change. Continue past planning and phase boundaries. Never change main or deploy. Finish when every selected outcome is verified and CI passes, or report a concrete blocker after exhausting independent work.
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

For a paused single-phase effort, reuse that phase's prompt to keep its scope.

```text
/goal Resume the full Film Hub Studio roadmap on feat/film-hub-studio only. Follow AGENTS.md and docs/studio/README.md. Reconcile local changes, Git history, CI and test evidence against docs/studio/roadmap.md. Preserve unrelated edits, address verified regressions and continue from the earliest unfinished selected outcome through Phase 6. Implement and independently test each change, update evidence, commit, push and verify CI. Keep one file per play and both team configurations working. Leave main untouched and do not deploy. Report any genuine blockers without marking unfinished work complete.
```
