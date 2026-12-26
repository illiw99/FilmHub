"""Opt-in API-side monitor; never run from a request or in the transcode loop."""

import asyncio
from contextlib import asynccontextmanager, suppress
import fcntl
import logging
import os
import stat
import time

from . import config, health
from .db import SessionLocal

logger = logging.getLogger(__name__)
_delivery_failed = False
COOLDOWN_SECONDS = 3600
_last_attempt = {}


def recipient():
    from .accounts import Email

    if not (config.HEALTH_ALERT_EMAIL and config.SMTP_HOST and config.SMTP_FROM):
        return None
    try:
        return Email(email=config.HEALTH_ALERT_EMAIL).email
    except ValueError:
        return None


def status():
    if not config.HEALTH_ALERT_EMAIL:
        return "off"
    if not recipient():
        return "misconfigured"
    return "failed" if _delivery_failed else "enabled"


def issues(sessions):
    disk = health.disk_status()
    if not disk or disk["low"]:
        yield "storage", "Check media volume capacity and available space."
    if not health.worker_status()["online"]:
        yield "worker", "Check the transcoding worker and its shared media volume."
    backups = health.backup_status()
    if backups.get("invalid"):
        yield "marker", "Check the backup status file."
    for key in ("backup", "verify"):
        if key in backups and (not backups[key].get("success") or backups[key].get("stale")):
            yield key, f"Check the {key} job and its last result."
    try:
        with sessions() as db:
            if health.queue_status(db)["failed"]:
                yield "processing", "Review failed videos in Operations before retrying."
    except Exception:
        yield "queue", "Check database connectivity and the video queue."


def claim_stamp(kind):
    # A separate, empty timestamp per category survives restarts, so a failed
    # SMTP connection cannot cause a retry storm or mask a different incident.
    path = config.MEDIA_ROOT / f".health-alert-{kind}"
    flags = os.O_WRONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    try:
        descriptor = os.open(path, flags | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        descriptor = os.open(path, flags)
    else:
        os.close(descriptor)
        return True
    try:
        fcntl.flock(descriptor, fcntl.LOCK_EX)
        info = os.fstat(descriptor)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size:
            raise OSError
        if 0 <= time.time() - info.st_mtime < COOLDOWN_SECONDS:
            return False
        os.utime(descriptor)
        return True
    finally:
        os.close(descriptor)


def claim(kind):
    current = time.monotonic()
    if current - _last_attempt.get(kind, -COOLDOWN_SECONDS) < COOLDOWN_SECONDS:
        return False
    try:
        if not claim_stamp(kind):
            return False
    except OSError:
        # A full or read-only media volume must not silence its own warning.
        logger.warning("Cannot persist health notification cooldown; using process memory.")
    _last_attempt[kind] = current
    return True


def check(sessions=SessionLocal):
    from .accounts import send_email

    global _delivery_failed
    address = recipient()
    if not address:
        return
    try:
        messages = [message for kind, message in issues(sessions) if claim(kind)]
        if messages:
            _delivery_failed = not send_email(
                address, "Film Hub: check Operations", "\n".join(messages)
            )
            if _delivery_failed:
                logger.warning("Health notification delivery failed; check SMTP settings.")
    except Exception:
        _delivery_failed = True
        logger.warning("Health notification check failed; check media storage and SMTP settings.")


async def monitor():
    while True:
        await asyncio.sleep(60)  # allow the worker to start after backend readiness
        await asyncio.to_thread(check)


@asynccontextmanager
async def monitoring():
    if not recipient():
        yield
        return
    task = asyncio.create_task(monitor())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
