# Generator–verifier development workflow

Give Codex a coding task with an observable outcome. For example, “Preserve the
selected clip after refresh, and check that opening its URL in a new tab restores
the same clip.” The coordinator gives those outcomes to both a lightweight
generator and a separate evaluator. Questions and prose-only edits stay with
the coordinator. See the [project instructions](../AGENTS.md).

```mermaid
flowchart TD
    A[Coordinator defines acceptance criteria] --> G[Generator implements change]
    G --> V[Evaluator inspects candidate and runs checks]
    V -->|PASS| P[Coordinator commits and pushes]
    V -->|REVISE| O[Same generator fixes reported defect]
    O --> V
    V -->|BLOCKED| B[Coordinator investigates missing prerequisite]
    B -->|Resolved| V
```

| Work | Role | Model and reasoning effort |
| --- | --- | --- |
| Implement and revise assigned files | `backend`, `frontend`, `infrastructure`, or cross-layer `generator` | `gpt-6.1-terra`, medium |
| Design and run checks, evaluate corrections | `verifier` | `gpt-6.2-sol`, high |
| Evaluate changes involving uploads, media access, data integrity, security or broad API contracts | `reviewer` | `gpt-6.2-sol`, high |

For a visual change, give both roles the reference image when available, along
with the viewport and UI state to compare. The evaluator checks a render against
those criteria alongside relevant interaction tests. Record any visual check the
environment could not run.

The evaluator checks a stable candidate and supplies evidence for its verdict.
A revision request names the failed criterion, how to reproduce the failure,
and the observed and expected outcomes. The same two threads handle the correction
and recheck. The coordinator investigates a failure that persists after the first
correction. A missing prerequisite for required verification keeps the task open.

## Configuration and validation

Start a new Codex session in the trusted project to load the configuration.
The project default reasoning effort is high; the researcher inherits its model and effort.
Each coding and evaluation role specifies its model and reasoning effort
directly in its [role file](../.codex/agents/). The default session concurrency is two children in [config.toml](../.codex/config.toml);
a session may allow more across independent tasks. The workflow still limits each task
to two child threads. All roles inherit the parent
session's permissions and follow the file ownership assigned by the coordinator.

Run `python scripts/check-agents.py` to check the role inventory and model
routing offline. To exercise the handoff, give Codex a scoped coding change and
inspect the two child threads in a supported session. The evaluator's report
should identify the checks run and the verdict on the final candidate.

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

## Native VS Code / GitHub Copilot agents

Choose **Film Hub Coordinator** from the agent picker in a Copilot session.
The repository also provides independently selectable specialists in
`.github/agents/`. They request medium reasoning for implementation and high
for research and evaluation when the selected model supports it; no model is
pinned, so the selected model and available tools remain controlled by VS Code
and the account. Custom agent delegation availability depends on the active
harness and settings; if unavailable, run the stages sequentially and report
the limitation. These files do not depend on `.codex/`; Codex roles remain an
alternative for Codex sessions. Native customizations affect newly selected
agents, not a guarantee of changing an already running conversation.

Reference: [VS Code custom agent file reference](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference).
