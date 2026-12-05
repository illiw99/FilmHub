# OpenCode setup

Start the project with `python scripts/opencode-launch.py`. This launches a
standalone OpenCode v2 server and selects the first available complete tier:
ChatGPT connector, Claude Agent, then Aqueduct. The seven Film Hub roles and
handoff workflow mirror `.codex` and `AGENTS.md`. The launcher temporarily writes
an ignored `.opencode/opencode.json` and refuses to overwrite an existing one.
Only one launcher may run per checkout at a time.

1. Run OpenCode, choose `/connect`, select OpenAI and sign in with ChatGPT.
   The launcher accepts OpenAI only when its sole detected connection is OAuth;
   remove other OpenAI connections or environment API keys if they make the
   connection ambiguous.
2. Install Claude Code 2.1.248 or later, run `claude auth login`, then connect
   Claude Agent with `/connect`. Claude Code must run on the same machine as
   OpenCode; Claude Agent is unavailable in remote workspaces.
3. Put the Aqueduct key in `.opencode/secrets/aqueduct-api-key` and restrict
   file permissions to your user. The path is ignored by Git. The configured
   endpoint is `https://aqueduct.ai.datalab.tuwien.ac.at/v1`. The picker lists
   the other configured Aqueduct chat models.

The launcher uses the available model catalog and connection metadata, not a
live health check. It cannot detect expired credentials, quota exhaustion, or
network errors. It selects a tier only at startup; it does not switch providers
or replay tasks after a runtime failure. Use `/models` to switch an existing
session manually and inspect the session before continuing. Restart through the
launcher to route new child roles to the newly available tier. Existing sessions
may retain their previously selected model.

The OpenAI tier uses the Codex role model and effort settings. Claude uses
Sonnet for implementation and Opus for evaluation. Aqueduct uses DeepSeek low
for implementation and high for evaluation; these are separate agents even
when they use the same model. OpenCode's documented cross-provider model hook
cannot switch providers during a request.

References: [OpenCode providers](https://opencode.ai/docs/providers/),
[Claude Agent](https://opencode.ai/docs/claude-agent/), and
[plugin session hooks](https://opencode.ai/docs/build/plugins/server/).
