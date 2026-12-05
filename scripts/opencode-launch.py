#!/usr/bin/env python3
"""Start OpenCode with the first available Film Hub provider tier."""

import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
CODING = ("backend", "frontend", "generator", "infrastructure", "researcher")
REVIEW = ("reviewer", "verifier")


def select_tier(models, integrations):
    openai = next((i for i in integrations if i.get("id") == "openai"), {})
    connections = openai.get("connections", [])
    oauth = (
        len(connections) == 1
        and connections[0].get("type") == "credential"
        and connections[0].get("method") == "oauth"
        and not connections[0].get("status")
    )
    if oauth and {"openai/gpt-6.1-terra", "openai/gpt-6.2-sol"} <= models:
        return "openai", "openai/gpt-6.1-terra#low", "openai/gpt-6.2-sol#medium"
    if {"claude-agent/sonnet", "claude-agent/opus"} <= models:
        return "claude-agent", "claude-agent/sonnet", "claude-agent/opus"
    if "aqueduct/deepseek-v4-vision-exp-284b" in models:
        return (
            "aqueduct",
            "aqueduct/deepseek-v4-vision-exp-284b#low",
            "aqueduct/deepseek-v4-vision-exp-284b#high",
        )
    raise RuntimeError(
        "No complete provider tier available; connect ChatGPT or Claude Agent, or add the Aqueduct key."
    )


def main():
    os.chdir(ROOT)
    models = set(
        subprocess.check_output(
            ["opencode", "--standalone", "models"], text=True, timeout=60
        ).splitlines()
    )
    auth = json.loads(
        subprocess.check_output(
            ["opencode", "--standalone", "auth", "list", "--format", "json"], text=True, timeout=60
        )
    )
    tier, coding, review = select_tier(models, auth)
    if tier == "aqueduct" and not (ROOT / ".opencode/secrets/aqueduct-api-key").is_file():
        raise RuntimeError("Aqueduct key file is missing.")
    settings = {
        "model": review.split("#")[0],
        "agents": {name: {"model": coding} for name in CODING},
    }
    settings["agents"].update({name: {"model": review} for name in REVIEW})
    override = ROOT / ".opencode/opencode.json"
    lock_path = ROOT / ".opencode/film-hub-launch.lock"
    lock_path.parent.mkdir(exist_ok=True)
    with lock_path.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if override.exists():
            raise RuntimeError(f"{override} exists; preserve or remove it before launching.")
        try:
            override.write_text(json.dumps(settings, indent=2) + "\n")
            print(f"Film Hub provider tier: {tier}", file=sys.stderr, flush=True)
            return subprocess.call(["opencode", "--standalone", *sys.argv[1:]])
        finally:
            override.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, subprocess.SubprocessError, OSError, ValueError) as exc:
        print(f"OpenCode launch failed: {exc}", file=sys.stderr)
        sys.exit(1)
