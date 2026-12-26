#!/usr/bin/env python3
"""Opt-in host backup and isolated restore drill for the Portainer stack."""

import argparse
from datetime import datetime, timedelta, timezone
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import shutil
import stat
import subprocess
import sys
import tempfile
import time

TAG = "filmhub-v1"
TESTED = "filmhub-tested"
# One statement, identical on the exported PG snapshot and restored database.
INVENTORY = """
SELECT jsonb_build_object(
    'schema', (SELECT version_num FROM alembic_version),
    'users', (SELECT count(*) FROM users),
    'teams', (SELECT count(*) FROM teams),
    'games', (SELECT count(*) FROM games),
    'clips', (SELECT count(*) FROM clips),
    'comments', (SELECT count(*) FROM comments),
    'drawings', (SELECT count(*) FROM video_drawings),
    'films', COALESCE((SELECT jsonb_agg(jsonb_build_array(
        id, filename, size_bytes, status) ORDER BY id COLLATE "C") FROM films), '[]')
);
"""
# Never connect a restore client to the live stack or a configurable database.
# The postgres image supplies a fresh anonymous PGDATA volume, removed by --rm.
DRILL = """
dir=$(mktemp -d "$PGDATA/drill.XXXXXXXX")
initdb -D "$dir" -U postgres --auth-local=trust --auth-host=reject >/dev/null
pg_ctl -D "$dir" -o "-k /tmp -c listen_addresses=''" -w start >/dev/null
trap 'pg_ctl -D "$dir" -m fast -w stop >/dev/null' EXIT
pg_restore --exit-on-error --no-owner --no-acl -h /tmp -U postgres -d postgres
psql -XqAt -v ON_ERROR_STOP=1 -h /tmp -U postgres -d postgres -c "$1"
"""


class BackupError(ValueError):
    """A message safe to display in the service journal."""


def run(*args, **kwargs):
    # No command output (filenames, remote URLs, database errors) in the journal.
    return subprocess.run(
        args,
        check=True,
        stdout=kwargs.pop("stdout", subprocess.PIPE),
        stderr=subprocess.DEVNULL,
        **kwargs,
    ).stdout


def service(project, name):
    ids = (
        run(
            "docker",
            "ps",
            "-q",
            "--no-trunc",
            "--filter",
            f"label=com.docker.compose.project={project}",
            "--filter",
            f"label=com.docker.compose.service={name}",
        )
        .decode()
        .split()
    )
    if len(ids) != 1 or not re.fullmatch("[0-9a-f]{64}", ids[0]):
        raise BackupError(f"Expected exactly one running {name} service")
    return ids[0]


def media_root(backend):
    mounts = json.loads(run("docker", "inspect", "--format", "{{json .Mounts}}", backend))
    (mount,) = [m for m in mounts if m["Destination"] == "/data"]
    if mount["Type"] != "volume" or mount["Name"] != os.environ["FILMHUB_FILM_VOLUME"]:
        raise BackupError("Unexpected media volume")
    media = Path(mount["Source"]) / "films"
    if not media.is_absolute() or media.resolve(strict=True) != media or not media.is_dir():
        raise BackupError("Unsafe media path")
    return media


def dump_database(db, dump):
    # Container-local socket: no published port, DSN or password on the host.
    command = ["docker", "exec", "-i", "--user", "postgres", db, "sh", "-ec"]
    connect = ' -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
    with subprocess.Popen(
        [*command, "exec psql -XqAt -v ON_ERROR_STOP=1" + connect],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    ) as sql:
        try:
            sql.stdin.write(
                b"SET idle_in_transaction_session_timeout = '2h';\n"
                b"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n"
            )
            sql.stdin.flush()
            snapshot = sql.stdout.readline().decode().strip()
            if not re.fullmatch("[0-9A-Fa-f-]+", snapshot):
                raise BackupError("Could not export a database snapshot")
            with dump.open("xb") as output:
                run(
                    *command,
                    'exec pg_dump -Fc --snapshot="$1"' + connect,
                    "dump",
                    snapshot,
                    stdout=output,
                    stdin=subprocess.DEVNULL,
                )
            result, _ = sql.communicate((INVENTORY + "COMMIT;\n").encode())
        finally:
            # Close the exporter even on a failed dump / interrupted backup.
            if sql.poll() is None:
                sql.stdin.close()
                try:
                    sql.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    sql.kill()
        if sql.returncode or not dump.stat().st_size:
            raise BackupError("Database inventory or dump failed")
        return json.loads(result)


def inventory_files(inventory, media):
    if not inventory["schema"]:
        raise BackupError("No migration revision")
    files = {}
    for film_id, filename, size, status in inventory["films"]:
        # Deleting rows are durable worker jobs; cleanup tolerates absent files.
        if status == "deleting":
            continue
        if status not in {"queued", "processing", "original", "ready", "failed"}:
            raise BackupError("Unknown film state")
        paths = [(filename, size)]
        if status == "ready":
            paths.append((film_id + ".playback.mp4", None))
        for name, expected in paths:
            if not name or Path(name).name != name or name.startswith(".") or name in files:
                raise BackupError("Unsafe or duplicate filename")
            info = (media / name).lstat()
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_size <= 0
                or (expected is not None and info.st_size != expected)
            ):
                raise BackupError("Missing or incomplete film")
            files[name] = (
                info.st_size,
                info.st_dev,
                info.st_ino,
                info.st_mtime_ns,
                info.st_ctime_ns,
            )
    return files


def snapshots(project):
    records = json.loads(run("restic", "snapshots", "--json", "--host", project, "--tag", TAG))
    return sorted(records or [], key=lambda s: timestamp(s["time"]), reverse=True)


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def require_fresh(snapshot):
    age = datetime.now(timezone.utc) - timestamp(snapshot["time"])
    if not -timedelta(minutes=5) <= age <= timedelta(hours=36):
        raise BackupError("Backup is stale or dated in the future")


def backup(project, media, work):
    print("Exporting database and checking film inventory", flush=True)
    dump = work / "database.dump"
    inventory = dump_database(service(project, "db"), dump)
    files = inventory_files(inventory, media)
    manifest = work / "manifest.json"
    manifest.write_text(
        json.dumps(
            {
                "inventory": inventory,
                "media": str(media),
                "sizes": {name: info[0] for name, info in files.items()},
            }
        )
    )
    targets = {str(media / name): info[0] for name, info in files.items()}
    for path in (manifest, dump):
        targets[str(path)] = path.stat().st_size
    paths = work / "paths"
    paths.write_bytes(b"".join(os.fsencode(name) + b"\0" for name in targets))
    print("Writing encrypted candidate", flush=True)
    previous = snapshots(project)
    parent = ["--parent", previous[0]["id"]] if previous else []
    output = run(
        "restic",
        "backup",
        "--json",
        "--host",
        project,
        "--tag",
        "filmhub-candidate",
        "--files-from-raw",
        paths,
        *parent,
    )
    snapshot = json.loads(output.splitlines()[-1])["snapshot_id"]
    if not re.fullmatch("[0-9a-f]{8,64}", snapshot):
        raise BackupError("Missing snapshot ID")
    # Originals are immutable; the worker installs playbacks via atomic rename.
    # Reject races, omitted inputs (even exit 0), unexpected files and symlinks.
    listing = [json.loads(line) for line in run("restic", "ls", "--json", snapshot).splitlines()]
    saved = {
        node["path"]: node.get("size") if node["type"] == "file" else None
        for node in listing
        if node.get("type") not in {None, "dir"}
    }
    if saved != targets or inventory_files(inventory, media) != files:
        raise BackupError("Snapshot and source files differ")
    header = listing[0]
    if header["hostname"] != project or header["tags"] != ["filmhub-candidate"]:
        raise BackupError("Unexpected snapshot identity")
    require_fresh(header)
    run("restic", "tag", "--set", TAG, snapshot)
    if os.getenv("FILMHUB_PRUNE") == "1" and files and any(TESTED in s["tags"] for s in previous):
        print("Applying scoped retention (last successful drill is pinned)", flush=True)
        run(
            "restic",
            "forget",
            "--host",
            project,
            "--tag",
            TAG,
            "--group-by",
            "host",
            "--keep-tag",
            TESTED,
            "--keep-daily",
            "7",
            "--keep-weekly",
            "4",
            "--keep-monthly",
            "6",
            "--prune",
        )


def isolated(service_id):
    image = run("docker", "inspect", "--format", "{{.Image}}", service_id).decode().strip()
    if not re.fullmatch("sha256:[0-9a-f]{64}", image):
        raise BackupError("Unexpected Docker image ID")
    return [
        "docker",
        "run",
        "--rm",
        "-i",
        "--pull=never",
        "--network=none",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
    ], image


def decode_sample(backend, media, inventory):
    ready = [(f[1], f[0] + ".playback.mp4") for f in inventory["films"] if f[3] == "ready"]
    samples = ready or [(f[1],) for f in inventory["films"] if f[3] == "original"]
    if not samples:
        raise BackupError("No playable video for the recovery drill")
    command, image = isolated(backend)
    for name in samples[0]:
        frames = run(
            *command,
            "--read-only",
            "--user=1000:1000",
            "--memory=1g",
            "--mount",
            f"type=bind,src={media},dst=/media,readonly",
            "--entrypoint",
            "ffmpeg",
            image,
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-protocol_whitelist",
            "file",
            "-format_whitelist",
            "mov,matroska,webm",
            "-threads",
            "2",
            "-i",
            f"/media/{name}",
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-f",
            "framemd5",
            "pipe:1",
            timeout=120,
        )
        if not any(line.startswith(b"0,") for line in frames.splitlines()):
            raise BackupError("No video frame decoded")


def check_space(directory, needed):
    # Leave headroom for write activity, file system metadata and Restic cache.
    if shutil.disk_usage(directory).free < needed + max(2 * 1024**3, needed // 10):
        raise BackupError("Insufficient free space for the recovery drill")


def verify(project, backend, work):
    print("Checking repository and restoring latest complete snapshot", flush=True)
    records = snapshots(project)
    if not records:
        raise BackupError("No complete backup")
    latest = records[0]
    require_fresh(latest)
    run("restic", "check")
    stats = json.loads(run("restic", "stats", "--json", "--mode", "restore-size", latest["id"]))
    check_space(work, stats["total_size"])
    run("restic", "restore", latest["id"], "--target", work, "--verify")
    (manifest,) = work.rglob("manifest.json")
    data = json.loads(manifest.read_text())
    media = work / data["media"].lstrip("/")
    if not media.resolve(strict=True).is_relative_to(work) or media.resolve() != media:
        raise BackupError("Unsafe restore location")
    print("Restoring to isolated PostgreSQL and comparing rows", flush=True)
    command, image = isolated(service(project, "db"))
    archive = manifest.parent / "database.dump"
    # Anonymous PGDATA normally shares Docker's local volume filesystem.
    check_space(media_root(backend), archive.stat().st_size * 8)
    with archive.open("rb") as dump:
        inventory = json.loads(
            run(
                *command,
                "--user=postgres",
                "--entrypoint",
                "sh",
                image,
                "-ec",
                DRILL,
                "verify",
                INVENTORY,
                stdin=dump,
            )
        )
    if inventory != data["inventory"]:
        raise BackupError("Restored database differs")
    sizes = {name: info[0] for name, info in inventory_files(inventory, media).items()}
    if sizes != data["sizes"]:
        raise BackupError("Restored films differ")
    print("Decoding restored video", flush=True)
    decode_sample(backend, media, inventory)
    require_fresh(latest)
    if TESTED not in latest["tags"]:
        run("restic", "tag", "--add", TESTED, latest["id"])
    for previous in records[1:]:
        if TESTED in previous["tags"]:
            run("restic", "tag", "--remove", TESTED, previous["id"])


def record(media, job, success, started):
    status = media / ".backup-status.json"
    state = {}
    try:
        with os.fdopen(os.open(status, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)) as source:
            old = json.loads(source.read(4096))
            for key in ("backup", "verify"):
                if key in old:
                    entry = old[key]
                    state[key] = {
                        field: entry[field] for field in ("success", "at", "duration_seconds")
                    }
    except (FileNotFoundError, TypeError, KeyError, ValueError):
        pass
    state[job] = {
        "success": success,
        "at": datetime.now(timezone.utc).isoformat(),
        "duration_seconds": int(time.monotonic() - started),
    }
    with tempfile.NamedTemporaryFile(mode="w", dir=media, delete=False) as output:
        try:
            json.dump(state, output)
            output.flush()
            os.fchmod(output.fileno(), 0o644)  # App runs as UID 1000.
            os.replace(output.name, status)
        finally:
            Path(output.name).unlink(missing_ok=True)


def main(job):
    started = time.monotonic()
    project = os.environ["FILMHUB_PROJECT"]
    if not re.fullmatch("[a-z0-9][a-z0-9_-]*", project):
        raise BackupError("Expected a Compose project name")
    # Both template instances use the same private systemd StateDirectory.
    with open(".lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        backend = service(project, "backend")
        media = media_root(backend)
        success = False
        try:
            if not os.environ.get("RESTIC_REPOSITORY") or not os.environ.get(
                "RESTIC_PASSWORD_FILE"
            ):
                raise BackupError("Missing repository configuration")
            with tempfile.TemporaryDirectory(dir=Path.cwd()) as temp:
                if job == "backup":
                    backup(project, media, Path(temp))
                else:
                    verify(project, backend, Path(temp))
            success = True
        finally:
            if media.resolve(strict=True) != media:
                raise BackupError("Media directory changed")
            record(media, job, success, started)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", choices=("backup", "verify"))
    args = parser.parse_args()
    os.umask(0o077)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        main(args.job)
    except (Exception, KeyboardInterrupt) as error:
        reason = str(error) if isinstance(error, BackupError) else type(error).__name__
        if isinstance(error, subprocess.CalledProcessError):
            reason = f"{error.cmd[0]} exited {error.returncode}"
        print(f"{args.job} failed: {reason}", file=sys.stderr)
        sys.exit(1)
    print(f"{args.job} succeeded")
