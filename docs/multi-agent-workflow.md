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

## Native VS Code agents with Copilot or Codex

The eight [workspace definitions](../.github/agents/) are the shared VS Code
roles. In a Copilot session, select **Film Hub Coordinator** from the agent
picker. In a VS Code Codex Agent Host session, if the named roles appear in
the delegation catalog, ask: **“Use Film Hub Frontend to implement this and
Film Hub Verifier to check it.”** The current chat can coordinate those roles;
selecting a different top-level persona is not required for delegation.

The selected model and the harness determine what effort levels and tools a
role can use. The workspace roles request medium effort for implementation and
high for coordination, research and evaluation. They do not pin a model or a
`target`: that field selects an editor schema, not a session harness.

The Customizations editor and the delegation catalog are different surfaces.
A zero count in the Codex editor is not proof that a named delegate is
unavailable. Check the workspace, selected harness and whether the requested
role was actually invoked. Standalone Codex and integrations that do not
expose VS Code workspace roles can use the existing
[Codex roles](../.codex/agents/) as a fallback. Do not expect a VS Code
Markdown definition to register a standalone Codex CLI subagent.

References: [VS Code custom agent file reference](https://code.visualstudio.com/docs/agents/reference/custom-agent-file-reference)
and [subagent behavior by harness](https://code.visualstudio.com/docs/agents/run/subagents).
