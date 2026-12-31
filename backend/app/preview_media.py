"""Small mobile derivatives, kept separate from originals and full playback."""

from hashlib import sha256
import logging
import os
from pathlib import Path
import shutil
import stat
import time

from . import config
from .highlight_policy import stamp
from .media_tools import CLEAN, LOCAL, MAX_PIXELS, RenderFailure, inspect, run
from .models import Film

MAX_OUTPUT = 64 * 1024**2
MAX_SECONDS = 300
TIMEOUT = 90
logger = logging.getLogger(__name__)


def directory():
    root = config.MEDIA_ROOT.resolve()
    folder = root / ".previews"
    if folder.is_symlink() or folder.resolve().parent != root:
        raise OSError("Unsafe preview directory")
    return folder


def paths(film_id):
    if not film_id or Path(film_id).name != film_id or "." in film_id:
        raise OSError("Unsafe preview name")
    folder = directory()
    return folder / f"{film_id}.mp4", folder / f"{film_id}.pending.mp4"


def original(filename):
    if not filename or Path(filename).name != filename or filename.startswith("."):
        return None
    path = config.MEDIA_ROOT / filename
    return path if stamp(path) else None


def fingerprint(raw, preview):
    if raw and preview:
        return sha256((raw + preview).encode()).hexdigest()
    return None


def ready(film):
    if film.preview_status != "ready" or not film.preview_stamp or film.status == "deleting":
        return None
    try:
        path, _ = paths(film.id)
        source = original(film.filename)
        if source and fingerprint(stamp(source), stamp(path)) == film.preview_stamp:
            return path
    except OSError:
        pass
    return None


def discard(path):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return
    if not stat.S_ISREG(info.st_mode):
        raise OSError("Refusing to remove an unsafe preview")
    path.unlink()


def cleanup(film_id):
    for path in paths(film_id):
        discard(path)


def recover(film_id):
    try:
        _, pending = paths(film_id)
        discard(pending)
    except OSError:
        logger.warning("Cannot recover temporary preview for %s", film_id)


def encode(source, pending, heartbeat):
    # Bound a failed optional job before the normal transcode. Keep room for
    # normal playback, even when the preview hits its output size limit.
    reserve = max(config.MAX_UPLOAD_BYTES, source.stat().st_size * 2)
    if shutil.disk_usage(pending.parent).free < MAX_OUTPUT + reserve:
        return "skipped"
    deadline = time.monotonic() + min(TIMEOUT, config.TRANSCODE_TIMEOUT_SECONDS)
    before = inspect(source, deadline, heartbeat)
    if before.duration > MAX_SECONDS:
        return "skipped"
    # Preserve sparse input timestamps. Default CFR conversion otherwise
    # duplicates frames before their true timestamp, especially with WebM.
    scale = "scale=w='min(iw,640)':h='min(ih,360)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1"
    if 0 < before.rate <= 24:
        timing = ["-fps_mode", "vfr", "-enc_time_base", "1:90000"]
    else:
        scale += ",fps=24"
        timing = []
    run(
        [
            config.FFMPEG_PATH,
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-n",
            "-max_alloc",
            "268435456",
            "-filter_threads",
            "1",
            *LOCAL,
            "-max_pixels",
            str(MAX_PIXELS),
            "-threads",
            "2",
            "-i",
            str(source),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            *CLEAN,
            "-t",
            str(before.duration),
            "-fs",
            str(MAX_OUTPUT),
            "-vf",
            scale,
            *timing,
            "-bf",
            "0",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-threads",
            "2",
            "-crf",
            "28",
            "-maxrate",
            "750k",
            "-bufsize",
            "1500k",
            "-g",
            "48",
            "-c:a",
            "aac",
            "-ac",
            "2",
            "-b:a",
            "64k",
            "-movflags",
            "+faststart",
            str(pending),
        ],
        deadline,
        heartbeat,
    )
    if pending.stat().st_size >= MAX_OUTPUT:
        return "skipped"
    after = inspect(pending, deadline, heartbeat)
    if (
        after.width > 640
        or after.height > 360
        or after.rate > 24
        or abs(before.duration - after.duration) > 0.12
        or before.audio != after.audio
    ):
        return "failed"
    return "ready"


def process(sessions, film_id, filename, heartbeat):
    """Run outside all transactions. Publish only a complete file for the same source."""
    state = "failed"
    pending = None
    raw = None
    try:
        destination, pending = paths(film_id)
        destination.parent.mkdir(exist_ok=True, mode=0o700)
        discard(pending)
        source = original(filename)
        if source and (raw := stamp(source)):
            state = encode(source, pending, heartbeat)
        with sessions.begin() as db:
            film = db.get(Film, film_id, with_for_update=True)
            if not film or film.status == "deleting" or film.preview_status != "processing":
                return
            film.preview_status = state
            film.preview_stamp = None
            if state == "ready":
                if (
                    film.filename != filename
                    or raw != stamp(source)
                    or not (mark := stamp(pending))
                ):
                    film.preview_status = "failed"
                else:
                    os.replace(pending, destination)
                    film.preview_stamp = fingerprint(raw, mark)
    except Exception as exc:
        # A bad preview must never strand ordinary playback in processing.
        logger.warning(
            "Preview generation failed for %s (%s)",
            film_id,
            exc.reason if isinstance(exc, RenderFailure) else type(exc).__name__,
        )
        with sessions.begin() as db:
            film = db.get(Film, film_id, with_for_update=True)
            if film and film.preview_status == "processing":
                film.preview_status = "failed"
                film.preview_stamp = None
    finally:
        if pending:
            try:
                discard(pending)
            except OSError:
                logger.warning("Cannot remove temporary preview for %s", film_id)
