"""Check optional editor file mounts with Docker Compose v2; no daemon is needed."""

import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / ".devcontainer/devcontainer.json").read_text())
CODEX = ".codex/AGENTS.md"
COPILOT = ".copilot/copilot-instructions.md"
CLAUDE = ".claude/CLAUDE.md"


def check_mounts(project, home, expected):
    env = {**os.environ, "HOME": str(home), "COMPOSE_DISABLE_ENV_FILE": "1"}
    # Keep user-installed Compose plugins discoverable when overriding HOME.
    # This config belongs to the host CLI only, never to a container mount.
    env.setdefault("DOCKER_CONFIG", str(Path.home() / ".docker"))
    subprocess.run(["bash", "-c", CONFIG["initializeCommand"]], cwd=project, env=env, check=True)
    command = ["docker", "compose", "--env-file", os.devnull]
    for path in CONFIG["dockerComposeFile"]:
        command.extend(["-f", str(project / ".devcontainer" / path)])
    output = subprocess.check_output([*command, "config", "--format", "json"], cwd=project, env=env)
    services = json.loads(output)["services"]
    mounts = {v["target"]: v for v in services["workspace"]["volumes"]}
    assert mounts.pop("/workspace")["type"] == "bind"
    assert mounts.pop("/home/vscode/.codex")["source"] == "codex_data"
    assert mounts.pop("/home/vscode/.vscode-server")["source"] == "vscode_server_data"
    for target, source in expected.items():
        mount = mounts.pop(f"/home/vscode/{target}")
        assert mount["type"] == "bind" and mount["read_only"]
        assert not mount.get("bind", {}).get("create_host_path")
        assert mount["source"] == str(home / source)
    assert not mounts
    for name, service in services.items():
        if name != "workspace":
            assert str(home) not in json.dumps(service)
    fragment = (project / ".devcontainer/compose.instructions.yaml").read_text()
    assert "private-fixture" not in fragment and str(home) not in fragment


def main():
    with TemporaryDirectory() as temp:
        project = Path(temp) / "project"
        home = Path(temp) / "home with spaces #1"
        (project / "scripts").mkdir(parents=True)
        (project / ".devcontainer").mkdir()
        for path in (
            "compose.yaml",
            "compose.accounts.yaml",
            ".devcontainer/compose.devcontainer.yaml",
            "scripts/init-devcontainer.sh",
        ):
            shutil.copyfile(ROOT / path, project / path)
        # Stub the unrelated environment bootstrap; never use developer settings.
        (project / "scripts/init-env.sh").write_text("touch initialized\n")
        check_mounts(project, home, {})
        assert (project / "initialized").exists()
        assert not home.exists()

        aliases = {COPILOT: ".copilot/AGENTS.md", CLAUDE: ".claude/AGENTS.md"}
        for path in [
            CODEX,
            *aliases.values(),
            ".codex/auth.json",
            ".claude/settings.json",
            ".copilot/config.json",
        ]:
            (home / path).parent.mkdir(exist_ok=True, parents=True)
            (home / path).write_text("private-fixture")
        direct = {path: path for path in [CODEX, *aliases.values()]}
        check_mounts(project, home, {**direct, **aliases})
        for path in aliases:
            (home / path).touch()
            direct[path] = path
        check_mounts(project, home, direct)

        # A rebuild must not retain stale mounts or turn missing files into directories.
        for path in [CODEX, *aliases.values()]:
            (home / path).unlink()
        check_mounts(project, home, {path: path for path in aliases})
        for path in aliases:
            (home / path).unlink()
        (home / CLAUDE).mkdir()
        check_mounts(project, home, {})
        assert not (home / CODEX).exists()
    print("Optional Dev Container instruction mounts passed.")


if __name__ == "__main__":
    main()
