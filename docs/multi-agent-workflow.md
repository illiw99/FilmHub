# Efficient automatic development agents

Start a new local Codex CLI or IDE session in this project and describe your task.
`AGENTS.md` selects the least expensive useful workflow. The main agent normally
investigates, implements, runs checks, and self-reviews. No background service is
started. Existing sign-in, model, reasoning, and permissions are inherited.
Project configuration may need to be trusted before the client loads it.

| Task | Default delegation |
| --- | --- |
| Questions, docs, small fixes, straightforward features | None |
| Difficult investigation | One focused researcher if needed |
| Substantial independent implementation across layers | One worker, main agent owns the other layer |
| Upload/media, schema integrity, security, broad API changes | One independent reviewer |

Six optional roles remain in `.codex/agents/`: researcher, backend, frontend,
infrastructure, verifier, reviewer. They are tools to select from, not six stages
to execute. The default is at most one child, with two concurrent children allowed
only when useful. The config caps concurrency at two; instructions limit total
child threads to two per user task unless the user requests more. One delegated
correction round reuses the existing thread. There is no hard token/cost ceiling.

Read the short [code map](code-map.md), then inspect only relevant source. Avoid
full-history handoffs, whole-repo scans, generated files, repeated passing checks,
and raw log dumps. Keep specialist returns around 200 words unless findings need
more detail. The coordinator runs known checks directly and owns integration.

Assignments include objective, acceptance criteria, relevant paths, allowed
operations, dependency inputs, and exclusive file ownership. Returns include
status, changed/inspected files, actionable findings, actual check results, and
remaining risks. Shared files have one writer. Review/checks use a stable result.
Workers never spawn children. Read-only roles are instruction-constrained and
inherit the parent's permissions; no separate OS sandbox or file lock is created.

Keep dependencies, ownership, state, and correction count in the coordinator plan.
Long tasks may use ignored `.codex/runs/<task>.md` ledgers without secrets.
Missing services/tools are unverified checks. If delegation is unavailable,
continue sequentially and disclose that limit.

## Validation

Run `python scripts/check-agents.py` for offline configuration validation.
In supported CLI sessions, `/subagents` shows delegated work. To smoke-test roles
explicitly, ask: “Use one researcher to trace upload validation without editing.”
Normal small tasks should create no child threads.

## Graphify

[Graphify](https://github.com/Graphify-Labs/graphify) (package `graphifyy`) builds a
queryable code knowledge graph. Its documentation describes deterministic local
AST parsing for code; semantic processing of docs and media can use a model.
It is not installed here. For this compact repository, a short code map and scoped
search are the starting point. Reconsider graph indexing if repeated dependency
tracing becomes expensive; compare total indexing, refresh, and query costs on
representative tasks before claiming savings. Exclude secrets, media, dependencies,
and generated files, and verify graph findings against current source.

Patterns: [JetBrains workflows](https://www.jetbrains.com/pages/ai-agents/architecture/agentic-workflows/)
and [multi-agent systems](https://www.jetbrains.com/pages/ai-agents/architecture/multi-agent-systems/).
Configuration: [official OpenAI subagent docs](https://learn.chatgpt.com/docs/agent-configuration/subagents).
