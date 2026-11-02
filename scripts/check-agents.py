#!/usr/bin/env python3
"""Validate project agent configuration offline (Python 3.11+)."""

from pathlib import Path
import tomllib


def main():
    root = Path(__file__).resolve().parents[1]
    config = tomllib.loads((root / ".codex/config.toml").read_text())
    assert config["agents"]["enabled"] is True, "Subagents must be enabled"
    assert config["agents"]["max_concurrent_threads_per_session"] == 2
    expected = {"researcher", "backend", "frontend", "infrastructure", "verifier", "reviewer"}
    names = set()
    for path in sorted((root / ".codex/agents").glob("*.toml")):
        role = tomllib.loads(path.read_text())
        for key in ("name", "description", "developer_instructions"):
            assert isinstance(role.get(key), str) and role[key].strip(), f"{path}: missing {key}"
        assert role["name"] == path.stem, f"{path}: filename/name mismatch"
        assert role["name"] not in names, f"{path}: duplicate role"
        names.add(role["name"])
        # Permission settings here would give a false impression of isolation.
        assert not {"sandbox_mode", "approval_policy", "mcp_servers"} & role.keys(), path
    assert names == expected, f"Unexpected roles: {names ^ expected}"
    for artifact in ("AGENTS.md", "docs/multi-agent-workflow.md"):
        assert (root / artifact).is_file(), f"Missing {artifact}"
    print(f"Agent setup valid: {len(names)} roles, 2 concurrent subagents.")


if __name__ == "__main__":
    main()
