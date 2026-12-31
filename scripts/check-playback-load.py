"""Measure browser decode and concurrent uploads on disposable Linux storage."""

import json
import os
import platform
import resource
import runpy
import subprocess
import shutil
import sys
import time
from contextlib import ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread

SCRIPTS = Path(__file__).resolve().parent
harness = runpy.run_path(str(SCRIPTS / "check-studio.py"))
ROOT, BACKEND = harness["ROOT"], harness["BACKEND"]


def limits():
    os.sched_setaffinity(0, sorted(os.sched_getaffinity(0))[:2])
    resource.setrlimit(resource.RLIMIT_AS, (2**31, 2**31))


def rss(pid):
    task = Path(f"/proc/{pid}/task")
    try:
        private_and_shared = int((task / str(pid) / "statm").read_text().split()[1]) * os.sysconf(
            "SC_PAGE_SIZE"
        )
        children = {
            int(child) for path in task.glob("*/children") for child in path.read_text().split()
        }
    except (OSError, ValueError, IndexError):
        return 0
    return private_and_shared + sum(rss(child) for child in children)


def usage(root):
    blocks = {}
    for path in root.rglob("*"):
        try:
            if path.is_file():
                stat = path.stat()
                blocks[stat.st_dev, stat.st_ino] = stat.st_blocks * 512
        except FileNotFoundError:
            pass
    return sum(blocks.values())


def measure(pid, root, stop, results):
    while not stop.is_set():
        results["max_worker_rss_bytes"] = max(results["max_worker_rss_bytes"], rss(pid))
        results["peak_growth_bytes"] = max(
            results["peak_growth_bytes"], usage(root) - results["initial_bytes"]
        )
        stop.wait(0.05)


def main():
    sys.path.insert(0, str(BACKEND))
    with TemporaryDirectory(prefix="studio-load-") as temp, ExitStack() as reservations:
        directory = Path(temp)
        media = directory / "originals"
        db = directory / "check.db"
        port, sock = harness["reserve"](reservations)
        api = "http://127.0.0.1:" + port
        os.environ.update(
            DATABASE_URL=f"sqlite:///{db}",
            MEDIA_ROOT=str(media),
            AUTH_MODE="accounts",
            AUTH_COOKIE_SECURE="false",
            CORS_ORIGINS=api,
            AUTH_PUBLIC_URL=api,
            API_PUBLIC_URL=api,
            SMTP_HOST="",
            HEALTH_ALERT_EMAIL="",
            STUDIO_PASSWORD=os.urandom(24).hex(),
        )
        from app.config import MEDIA_ROOT
        from app.db import engine

        if engine.url.database != str(db) or MEDIA_ROOT != media:
            raise RuntimeError("The benchmark needs disposable storage.")
        free = shutil.disk_usage(directory).free
        if free < 2 * 1024**3:
            raise RuntimeError("Need at least 2 GiB free on the disposable filesystem.")
        harness["playback_sample"](directory)
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, check=True
        )
        harness["seed"]()
        sock.close()
        with harness["serve"](
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                api.rsplit(":", 1)[1],
                "--no-access-log",
            ],
            BACKEND,
            api + "/health/ready",
        ):
            worker = subprocess.Popen(
                [sys.executable, "-m", "app.worker"], cwd=BACKEND, preexec_fn=limits
            )
            stop = Event()
            results = {
                "initial_bytes": usage(media),
                "max_worker_rss_bytes": 0,
                "peak_growth_bytes": 0,
                "free_bytes": free,
                "platform": platform.platform(),
                "logical_cpus": os.cpu_count(),
            }
            monitor = Thread(target=measure, args=(worker.pid, media, stop, results), daemon=True)
            monitor.start()
            try:
                for _ in range(100):
                    if (media / ".worker.lock").exists():
                        break
                    if worker.poll() is not None:
                        raise RuntimeError("Worker startup failed.")
                    time.sleep(0.1)
                else:
                    raise TimeoutError("Worker did not acquire its media lock.")
                results["worker_cpus"] = sorted(os.sched_getaffinity(worker.pid))
                subprocess.run(
                    ["node", str(SCRIPTS / "check-playback-load.cjs")],
                    cwd=ROOT,
                    check=True,
                    timeout=240,
                )
                results["final_growth_bytes"] = usage(media) - results["initial_bytes"]
                assert worker.poll() is None
            finally:
                stop.set()
                monitor.join()
                worker.terminate()
                try:
                    worker.wait(10)
                except subprocess.TimeoutExpired:
                    worker.kill()
                    worker.wait()
            assert 0 < results["max_worker_rss_bytes"] < 2**31
            print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
