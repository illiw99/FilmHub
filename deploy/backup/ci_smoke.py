"""Disposable Linux Docker runner only, invoked after the registry browser smoke."""

import json
from pathlib import Path
import re
import secrets
import subprocess
import sys
import tempfile


SEED = """
import os
import subprocess
from uuid import uuid4

from app.config import MEDIA_ROOT
from app.db import SessionLocal
from app.models import Film

film_id = str(uuid4())
video = MEDIA_ROOT / (film_id + ".mp4")
subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=64x64",
                "-frames:v", "3", "-c:v", "libx264", str(video)], check=True)
os.link(video, MEDIA_ROOT / (film_id + ".playback.mp4"))
with SessionLocal.begin() as db:
    db.add(Film(id=film_id, title="Recovery fixture", filename=video.name,
                size_bytes=video.stat().st_size, content_type="video/mp4", status="ready"))
"""


def check(*args, **kwargs):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, **kwargs).stdout


def fixture(project, service, destination, volume):
    ids = (
        check(
            "docker",
            "ps",
            "-q",
            "--no-trunc",
            "--filter",
            f"label=com.docker.compose.project={project}",
            "--filter",
            f"label=com.docker.compose.service={service}",
        )
        .decode()
        .split()
    )
    if len(ids) != 1:
        raise SystemExit("Expected one CI container per service")
    mounts = json.loads(check("docker", "inspect", "--format", "{{json .Mounts}}", ids[0]))
    if not any(m["Destination"] == destination and m.get("Name") == volume for m in mounts):
        raise SystemExit("Refusing non-fixture volume")
    return ids[0]


def smoke(project):
    if not re.fullmatch("filmhub-ci-[0-9]+-[0-9]+", project):
        raise SystemExit("Only run against a disposable GitHub Actions stack")
    backend = fixture(project, "backend", "/data", project + "-films")
    fixture(project, "db", "/var/lib/postgresql/data", project + "-postgres")
    check("docker", "exec", "-i", backend, "python", "-", input=SEED.encode())
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        key = root / "password"
        key.write_text(secrets.token_hex(32))
        env = dict(
            PATH="/usr/bin:/bin",
            HOME=temp,
            FILMHUB_PROJECT=project,
            FILMHUB_FILM_VOLUME=project + "-films",
            RESTIC_REPOSITORY=str(root / "repository"),
            RESTIC_PASSWORD_FILE=str(key),
        )
        check("restic", "init", cwd=root, env=env)
        for job in ("backup", "verify"):
            subprocess.run(
                [sys.executable, "-I", Path(__file__).with_name("filmhub.py").resolve(), job],
                check=True,
                cwd=root,
                env=env,
            )
        status = json.loads(
            check("docker", "exec", backend, "cat", "/data/films/.backup-status.json")
        )
        if not all(status[job]["success"] for job in ("backup", "verify")):
            raise SystemExit("Expected successful, app-readable status")


if __name__ == "__main__":
    smoke(sys.argv[1])
