"""Run with python -m unittest discover -s deploy/backup -v (no Docker required)."""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

import filmhub


class BackupChecks(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.media = Path(temp.name)

    def test_inventory(self):
        original = self.media / "a.mp4"
        original.write_bytes(b"abc")
        data = {"schema": "v", "films": [["a", "a.mp4", 3, "ready"]]}
        with self.assertRaises(FileNotFoundError):
            filmhub.inventory_files(data, self.media)
        (self.media / "a.playback.mp4").write_bytes(b"converted")
        self.assertEqual(len(filmhub.inventory_files(data, self.media)), 2)
        for name, size in (("../a.mp4", 3), ("a.mp4", 4), (".backup-status.json", 3)):
            with self.assertRaises(ValueError):
                filmhub.inventory_files(
                    {"schema": "v", "films": [["a", name, size, "queued"]]}, self.media
                )
        original.unlink()
        original.symlink_to(self.media / "a.playback.mp4")
        with self.assertRaises(ValueError):
            filmhub.inventory_files(data, self.media)

    def test_reject_incomplete_candidate_before_pruning(self):
        def dump(db, path):
            path.write_bytes(b"fixture")
            return {"schema": "v", "films": [["a", "a.mp4", 3, "original"]]}

        (self.media / "a.mp4").write_bytes(b"abc")
        with (
            patch.dict(os.environ, FILMHUB_PRUNE="1"),
            patch.object(filmhub, "dump_database", side_effect=dump),
            patch.object(filmhub, "service", return_value="db"),
            patch.object(
                filmhub, "snapshots", return_value=[{"id": "abc", "tags": [filmhub.TESTED]}]
            ),
            patch.object(filmhub, "run", side_effect=[b'{"snapshot_id":"abcdef12"}', b"{}"]) as run,
            self.assertRaisesRegex(filmhub.BackupError, "differ"),
        ):
            filmhub.backup("test", self.media, self.media)
        self.assertEqual([call.args[1] for call in run.call_args_list], ["backup", "ls"])

    def test_space_preflight(self):
        with patch.object(filmhub.shutil, "disk_usage") as usage:
            usage.return_value.free = 1024
            with self.assertRaisesRegex(filmhub.BackupError, "Insufficient"):
                filmhub.check_space(self.media, 1024)

    def test_stale(self):
        for hours in (-37, 1):
            when = datetime.now(timezone.utc) + timedelta(hours=hours)
            with self.assertRaises(ValueError):
                filmhub.require_fresh({"time": when.isoformat()})

    def test_status(self):
        status = self.media / ".backup-status.json"
        status.write_text("invalid")
        filmhub.record(self.media, "verify", True, time.monotonic())
        first = json.loads(status.read_text())
        filmhub.record(self.media, "backup", False, time.monotonic())
        state = json.loads(status.read_text())
        self.assertEqual(state["verify"], first["verify"])
        self.assertFalse(state["backup"]["success"])
        self.assertEqual(status.stat().st_mode & 0o777, 0o644)
        self.assertEqual(list(self.media.iterdir()), [status])

    def test_wrong_volume(self):
        mounts = [{"Type": "volume", "Destination": "/data", "Name": "wrong"}]
        with (
            patch.dict(os.environ, FILMHUB_FILM_VOLUME="expected"),
            patch.object(filmhub, "run", return_value=json.dumps(mounts)),
            self.assertRaises(ValueError),
        ):
            filmhub.media_root("backend")


# Only Docker is doubled. The production shell snippets still run, including
# pg_export_snapshot, pg_dump, an independent initdb/pg_restore and FFmpeg.
DOCKER = r"""#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if args[0] == "ps":
    print(("a" if args[-1].endswith("backend") else "b") * 64)
elif args[0] == "inspect":
    if args[-2] == "{{.Image}}":
        print("sha256:" + args[-1])
    else:
        print(json.dumps([{"Destination": "/data", "Type": "volume", "Name": "test",
                           "Source": os.environ["TEST_SOURCE"]}]))
elif args[0] == "exec":
    assert args[4] == "b"*64
    os.execvp("sh", args[5:])
elif args[0] == "run":
    assert "--network=none" in args and "--rm" in args and "--cap-drop=ALL" in args
    i = args.index("--entrypoint")
    if args[i+1] == "sh":
        assert args[i+2] == "sha256:" + "b"*64 and "--mount" not in args
        args[i+4] = args[i+4].replace("/tmp", os.environ["TEST_SOCKET"])
        os.execvp("sh", ["sh", *args[i+3:]])
    else:
        assert args[i+1] == "ffmpeg" and "--read-only" in args
        mount = args[args.index("--mount") + 1]
        assert mount.endswith(",dst=/media,readonly")
        root = mount.split("src=")[1].split(",")[0]
        assert root != os.environ["TEST_SOURCE"] + "/films"
        os.execvp("ffmpeg", ["ffmpeg", *(a.replace("/media/", root + "/") for a in args[i+3:])])
else:
    raise AssertionError(args)
"""


@unittest.skipUnless(
    os.getenv("FILMHUB_TEST_RESTORE") == "1", "opt-in real PG17/Restic/FFmpeg drill"
)
class Drill(unittest.TestCase):
    def test_roundtrip(self):
        if not os.getuid():
            self.fail("Use an unprivileged user for initdb")
        with tempfile.TemporaryDirectory(dir="/tmp") as temp:
            root = Path(temp)
            films = root / "data/films"
            films.mkdir(parents=True)
            scratch = root / "work"
            scratch.mkdir()
            (root / "socket").mkdir()
            (root / "drill").mkdir()
            (root / "key").write_text(os.urandom(24).hex())
            (root / "docker").write_text(DOCKER)
            (root / "docker").chmod(0o700)
            env = dict(
                PATH=f"{root}:{os.environ['PATH']}",
                HOME=temp,
                LD_LIBRARY_PATH=os.getenv("LD_LIBRARY_PATH", ""),
                FILMHUB_PROJECT="fixture",
                FILMHUB_FILM_VOLUME="test",
                FILMHUB_PRUNE="1",
                RESTIC_REPOSITORY=str(root / "repo"),
                RESTIC_PASSWORD_FILE=str(root / "key"),
                TEST_SOURCE=str(root / "data"),
                TEST_SOCKET=str(root / "socket"),
                PGHOST=temp,
                PGDATA=str(root / "drill"),
                POSTGRES_USER="postgres",
                POSTGRES_DB="postgres",
            )

            def check(*args, **kwargs):
                return subprocess.run(
                    args,
                    cwd=scratch,
                    env=env,
                    check=True,
                    stdout=subprocess.PIPE,
                    timeout=90,
                    **kwargs,
                ).stdout

            def job(name):
                return check("python3", Path(filmhub.__file__).resolve(), name)

            check("restic", "init")
            check("initdb", "-D", root / "pg", "-U", "postgres", "-A", "trust")
            check(
                "pg_ctl",
                "-D",
                root / "pg",
                "-o",
                f"-k {temp} -c listen_addresses=''",
                "-l",
                root / "pg.log",
                "-w",
                "start",
            )
            try:
                video = films / "a.mp4"
                check(
                    "ffmpeg",
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=black:s=64x64",
                    "-frames:v",
                    "3",
                    "-c:v",
                    "libx264",
                    video,
                )
                playback = films / "a.playback.mp4"
                shutil.copyfile(video, playback)
                os.link(video, films / "b.mp4")
                os.link(playback, films / "b.playback.mp4")
                (films / "incomplete.pending.mp4").write_bytes(b"partial")
                size = video.stat().st_size
                check(
                    "psql",
                    "-U",
                    "postgres",
                    "-d",
                    "postgres",
                    "-v",
                    "ON_ERROR_STOP=1",
                    "-c",
                    f"""
                    CREATE TABLE alembic_version(version_num text);
                    INSERT INTO alembic_version VALUES ('v');
                    CREATE TABLE users(id int); INSERT INTO users VALUES (1);
                    CREATE TABLE teams(id int); CREATE TABLE games(id int);
                    CREATE TABLE clips(id int); CREATE TABLE comments(id int);
                    CREATE TABLE video_drawings(id int);
                    CREATE TABLE films(id text, filename text, size_bytes bigint, status text);
                    INSERT INTO films VALUES ('a','a.mp4',{size},'ready'),
                        ('b','b.mp4',{size},'ready'), ('d','gone.mp4',42,'deleting');
                """,
                )
                job("backup")
                job("verify")
                job("backup")
                status = films / ".backup-status.json"
                self.assertTrue(
                    all(json.loads(status.read_text())[k]["success"] for k in ("backup", "verify"))
                )
                records = json.loads(check("restic", "snapshots", "--json"))
                self.assertTrue(any(filmhub.TESTED in r["tags"] for r in records))
                self.assertNotIn("pending.mp4", str(records))
                self.assertNotIn(".backup-status.json", str(records))
                playback.unlink()
                with self.assertRaises(subprocess.CalledProcessError):
                    job("backup")
                state = json.loads(status.read_text())
                self.assertTrue(state["verify"]["success"])
                self.assertFalse(state["backup"]["success"])
                self.assertEqual(json.loads(check("restic", "snapshots", "--json")), records)
                self.assertEqual(list(scratch.iterdir()), [scratch / ".lock"])
            finally:
                check("pg_ctl", "-D", root / "pg", "-m", "fast", "-w", "stop")
