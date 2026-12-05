#!/usr/bin/env python3
"""Check selection and the installed OpenCode CLI using disposable state."""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("launcher", ROOT / "scripts/opencode-launch.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)
models = {
    "openai/gpt-6.1-terra",
    "openai/gpt-6.2-sol",
    "claude-agent/sonnet",
    "claude-agent/opus",
    "aqueduct/deepseek-v4-vision-exp-284b",
}
oauth = {"type": "credential", "method": "oauth"}
key = {"type": "credential", "method": "key"}
auth = lambda connections: [{"id": "openai", "connections": connections}]
assert launcher.select_tier(models, auth([oauth]))[0] == "openai"
assert launcher.select_tier(models, auth([key]))[0] == "claude-agent"
assert launcher.select_tier(models, auth([oauth, {"type": "env"}]))[0] == "claude-agent"
assert launcher.select_tier(models - {"claude-agent/sonnet"}, auth([]))[0] == "aqueduct"
try:
    launcher.select_tier(set(), [])
except RuntimeError:
    pass
else:
    raise AssertionError("Missing models must fail closed")

with tempfile.TemporaryDirectory(prefix="film-hub-opencode-") as temp:
    root = Path(temp)
    project = root / "project"
    (project / "scripts").mkdir(parents=True)
    (project / ".opencode/secrets").mkdir(parents=True)
    shutil.copy(ROOT / "opencode.json", project / "opencode.json")
    shutil.copy(ROOT / "scripts/opencode-launch.py", project / "scripts/opencode-launch.py")
    (project / ".opencode/secrets/aqueduct-api-key").write_text("disposable-test-key")
    env = {
        k: v for k, v in os.environ.items() if not k.startswith(("OPENAI", "ANTHROPIC", "OPENCODE"))
    }
    for key in ("XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"):
        env[key] = str(root / key.lower())
    result = subprocess.run(
        [sys.executable, str(project / "scripts/opencode-launch.py"), "debug", "agents"],
        cwd=project,
        env=env,
        text=True,
        capture_output=True,
        timeout=120,
    )
    if result.returncode:
        raise AssertionError(f"CLI smoke failed ({result.returncode}): {result.stderr}")
    agents = {agent["id"]: agent for agent in json.loads(result.stdout)}
    for name in launcher.CODING + launcher.REVIEW:
        ref = agents[name]["model"]
        assert ref["providerID"] == "aqueduct", (name, ref)
        assert ref["id"] == "deepseek-v4-vision-exp-284b", (name, ref)
        assert ref["variant"] == ("high" if name in launcher.REVIEW else "low"), (name, ref)
    assert not (project / ".opencode/opencode.json").exists()
print("OpenCode tier selection and isolated CLI agent checks passed")
