#!/usr/bin/env python3
"""Validate project agent configuration offline (Python 3.11+)."""

from pathlib import Path
import tomllib


def main():
    root = Path(__file__).resolve().parents[1]
    config = tomllib.loads((root / ".codex/config.toml").read_text())
    assert config.get("model") == "gpt-6.3-astra", (
        'Set model = "gpt-6.3-astra" at the top level of .codex/config.toml'
    )
    assert config.get("model_reasoning_effort") == "ultra", (
        'Set model_reasoning_effort = "ultra" at the top level of .codex/config.toml'
    )
    assert config["agents"]["enabled"] is True, "Subagents must be enabled"
    limit = config["agents"]["max_concurrent_threads_per_session"]
    assert type(limit) is int and limit >= 2, (
        "Session thread limit must be an integer of at least 2"
    )
    implementation_roles = {"generator", "backend", "frontend", "infrastructure"}
    evaluator_roles = {"verifier", "reviewer"}
    pins = {name: ("gpt-6.1-terra", "medium") for name in implementation_roles}
    pins.update({name: ("gpt-6.2-sol", "high") for name in evaluator_roles})
    names = set()
    for path in sorted((root / ".codex/agents").glob("*.toml")):
        role = tomllib.loads(path.read_text())
        for key in ("name", "description", "developer_instructions"):
            assert isinstance(role.get(key), str) and role[key].strip(), f"{path}: missing {key}"
        assert role["name"] == path.stem, f"{path}: filename/name mismatch"
        name = role["name"]
        assert name not in names, f"{path}: duplicate role"
        names.add(name)
        if name in pins:
            model, effort = pins[name]
            assert role.get("model") == model, f"{path}: set model = {model!r}"
            assert role.get("model_reasoning_effort") == effort, (
                f"{path}: set model_reasoning_effort = {effort!r}"
            )
        # Permission settings here would give a false impression of isolation.
        assert not {"sandbox_mode", "approval_policy", "mcp_servers"} & role.keys(), path
    expected = set(pins) | {"researcher"}
    assert names == expected, f"Unexpected roles: {names ^ expected}"
    for artifact in ("AGENTS.md", "docs/multi-agent-workflow.md"):
        assert (root / artifact).is_file(), f"Missing {artifact}"
    native_dir = root / ".github/agents"
    native_names = expected | {"coordinator"}
    native_paths = {
        path.name.removesuffix(".agent.md"): path for path in native_dir.glob("*.agent.md")
    }
    assert set(native_paths) == native_names, "Native agent roles do not match project roles"
    for name, path in native_paths.items():
        content = path.read_text()
        assert content.startswith("---\n") and "\n---\n" in content, f"{path}: missing front matter"
        header, body = content[4:].split("\n---\n", 1)
        fields = dict(line.split(": ", 1) for line in header.splitlines())
        assert fields.get("name") and fields.get("description"), (
            f"{path}: missing name or description"
        )
        assert "target" not in fields, f"{path}: leave the editor schema harness-neutral"
        assert fields["name"] == f"Film Hub {name.title()}", f"{path}: unexpected role name"
        effort = "medium" if name in implementation_roles else "high"
        assert fields.get("reasoning-effort") == effort, f"{path}: wrong reasoning effort"
        assert body.strip(), f"{path}: missing instructions"
    print(
        f"Agent setup valid: {len(names)} roles, session limit {limit}; at most 2 children per task."
    )


if __name__ == "__main__":
    main()
