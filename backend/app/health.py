"""Read-only, platform-wide operations snapshots. Never return raw operational files."""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import stat
import time

from sqlalchemy import func, select

from . import config
from .account_models import Organization, Team, now
from .models import outside_session_trash, Film


def safe_worker_lock(info):
    return stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_size == 0


def worker_status():
    try:
        info = (config.MEDIA_ROOT / ".worker.lock").lstat()
        if not safe_worker_lock(info):
            raise ValueError
        last_seen = datetime.fromtimestamp(info.st_mtime, timezone.utc)
    except (OSError, ValueError, OverflowError):
        return {"online": False, "last_seen": None}
    return {
        "online": timedelta(0) <= now() - last_seen <= timedelta(seconds=90),
        "last_seen": last_seen,
    }


def disk_status():
    try:
        usage = shutil.disk_usage(config.MEDIA_ROOT)
    except OSError:
        return None
    return dict(
        total_bytes=usage.total,
        used_bytes=usage.used,
        free_bytes=usage.free,
        low=usage.free <= usage.total / 10 or usage.free < config.MAX_UPLOAD_BYTES,
    )


def backup_result(item, max_age):
    if not isinstance(item, dict):
        return {"invalid": True}
    success, duration = item.get("success"), item.get("duration_seconds")
    try:
        at = datetime.fromisoformat(item.get("at"))
    except (TypeError, ValueError):
        return {"invalid": True}
    if (
        at.utcoffset() != timedelta(0)
        or at > now() + timedelta(minutes=5)
        or type(success) is not bool
        or type(duration) is not int
        or not 0 <= duration <= 2**53 - 1
    ):
        return {"invalid": True}
    return dict(at=at, success=success, duration_seconds=duration, stale=now() - at > max_age)


def backup_status():
    # The backup job replaces a small JSON marker atomically. Never follow links,
    # block on a FIFO, reflect extra fields, or parse an unbounded file.
    path = config.MEDIA_ROOT / ".backup-status.json"
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                raise ValueError
            raw = os.read(fd, 4097)
            if len(raw) > 4096:
                raise ValueError
            payload = json.loads(raw)
            if not isinstance(payload, dict) or not {"backup", "verify"}.intersection(payload):
                raise ValueError
        finally:
            os.close(fd)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError, RecursionError):
        return {"invalid": True}
    limits = {"backup": timedelta(days=2), "verify": timedelta(days=40)}
    return {key: backup_result(payload[key], age) for key, age in limits.items() if key in payload}


def queue_status(db):
    counts = dict.fromkeys(("queued", "processing", "failed", "deleting"), 0)
    counts.update(
        db.execute(
            select(Film.status, func.count())
            .join(Team)
            .where(Team.deleted_at.is_(None), Film.status.in_(counts), outside_session_trash())
            .group_by(Film.status)
        ).all()
    )
    return counts


def team_storage(db):
    """Logical totals include retained trash and count linked copies for each owner."""
    rows = db.execute(
        select(
            Organization.id,
            Organization.name,
            Team.id,
            Team.name,
            Team.deleted_at,
            func.count(Film.id),
            func.sum(Film.size_bytes),
        )
        .select_from(Organization)
        .outerjoin(Team, Team.organization_id == Organization.id)
        .outerjoin(Film, Film.team_id == Team.id)
        .group_by(Organization.id, Organization.name, Team.id, Team.name, Team.deleted_at)
        .order_by(Organization.name, Organization.id, Team.name, Team.id)
    )
    clubs, teams = {}, {}
    for club_id, club, team_id, team, deleted, count, size in rows:
        group = clubs.setdefault(club_id, dict(id=club_id, name=club, teams=[]))
        if team_id:
            teams[team_id] = dict(
                id=team_id,
                name=team,
                trash=deleted is not None,
                films=count,
                original_bytes=int(size or 0),
                playback_bytes=0,
                incomplete=False,
            )
            group["teams"].append(teams[team_id])

    # The DB has no rendition sizes. Stat only published playback files, never
    # walk the volume. Bound filesystem work even on a large, slow volume.
    deadline = time.monotonic() + 5
    playbacks = select(Film.team_id, Film.id).where(Film.status == "ready")
    for team_id, film_id in db.execute(playbacks.execution_options(yield_per=500)):
        if team_id not in teams:  # team created between the two read statements
            continue
        item = teams[team_id]
        if time.monotonic() > deadline or Path(film_id).name != film_id:
            item["incomplete"] = True
            continue
        try:
            info = (config.MEDIA_ROOT / f"{film_id}.playback.mp4").lstat()
            if not stat.S_ISREG(info.st_mode) or not info.st_size:
                raise ValueError
            item["playback_bytes"] += info.st_size
        except (OSError, ValueError):
            item["incomplete"] = True
    return list(clubs.values())
