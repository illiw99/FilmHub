"""Render normalized clips sequentially, then remux their ordered packet streams."""

from pathlib import Path
import shutil
import time

from . import config
from .highlight_policy import MAX_OUTPUT
from .media_tools import CLEAN, LOCAL, MAX_PIXELS, RenderFailure, inspect, run


MAX_SECONDS = 600
TIMEOUT = 900
RESERVE = 128 * 1024**2


def render(paths: list[Path], pending: Path, heartbeat=None):
    """Paths and manifest entries are generated server-side. No drawing or text inputs."""
    deadline = time.monotonic() + min(TIMEOUT, config.TRANSCODE_TIMEOUT_SECONDS)
    if shutil.disk_usage(pending.parent).free < MAX_OUTPUT * 2 + RESERVE:
        raise RenderFailure("storage")
    streams = [inspect(path, deadline, heartbeat) for path in paths]
    total = sum(row[0] for row in streams)
    if total > MAX_SECONDS:
        raise RenderFailure("duration")
    width = min(1280, max(s[2] for s in streams)) // 2 * 2
    height = min(720, max(s[3] for s in streams)) // 2 * 2
    scale = (
        f"scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1,"
        "setpts=PTS-STARTPTS,fps=30,format=yuv420p"
    )
    encode = [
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
    ]
    parts = []
    manifest = pending.with_suffix(".txt")
    budget = MAX_OUTPUT
    seconds_in = 0.0
    frames = 0
    try:
        for i, (path, (length, audio, _, _, lead, _)) in enumerate(
            zip(paths, streams, strict=True)
        ):
            # Round cumulative boundaries to video frames. PCM has exactly 1600
            # samples per frame at 48 kHz. Encode AAC only once to avoid inserting
            # encoder priming and padding at every join.
            seconds_in += length
            end = max(frames + 1, round(seconds_in * 30))
            length = (end - frames) / 30
            frames = end
            part = pending.with_suffix(f".{i}.mov")
            parts.append(part)
            # One decoder at a time bounds memory regardless of the reel length.
            # Silent and short audio tracks still align with the following play.
            silent = [] if audio else ["-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo"]
            run(
                [
                    *encode,
                    *LOCAL,
                    "-max_pixels",
                    str(MAX_PIXELS),
                    "-threads",
                    "2",
                    "-i",
                    str(path),
                    *silent,
                    "-map",
                    "0:v:0",
                    "-map",
                    "0:a:0" if audio else "1:a:0",
                    *CLEAN,
                    "-t",
                    str(length),
                    "-fs",
                    str(budget),
                    "-vf",
                    f"{scale},tpad=start={round(lead * 30)}:stop_mode=clone:stop=3",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "veryfast",
                    "-crf",
                    "23",
                    "-maxrate",
                    "5000k",
                    "-bufsize",
                    "10M",
                    "-threads",
                    "2",
                    "-af",
                    "aresample=48000:async=1:first_pts=0,apad,asetpts=N/SR/TB",
                    "-c:a",
                    "pcm_s16le",
                    "-ac",
                    "2",
                    "-ar",
                    "48000",
                    str(part),
                ],
                deadline,
                heartbeat,
            )
            budget -= part.stat().st_size
            if budget <= 0 or shutil.disk_usage(pending.parent).free < MAX_OUTPUT + RESERVE:
                raise RenderFailure("storage")
        with manifest.open("x", encoding="ascii") as output:
            for part in parts:
                output.write(f"file '{part.name}'\n")
        run(
            [
                *encode,
                "-f",
                "concat",
                "-safe",
                "1",
                "-protocol_whitelist",
                "file",
                "-i",
                str(manifest),
                "-map",
                "0:v:0",
                "-map",
                "0:a:0",
                *CLEAN,
                "-c:v",
                "copy",
                "-af",
                "asetpts=N/SR/TB",
                "-c:a",
                "aac",
                "-b:a",
                "128k",
                "-threads",
                "2",
                "-fs",
                str(MAX_OUTPUT),
                "-t",
                str(MAX_SECONDS),
                "-movflags",
                "+faststart",
                str(pending),
            ],
            deadline,
            heartbeat,
        )
        if pending.stat().st_size >= MAX_OUTPUT:
            raise RenderFailure("storage")
        seconds, audio, w, h, _, _ = inspect(pending, deadline, heartbeat)
        if not audio or (w, h) != (width, height) or abs(seconds - total) > 0.1 * len(parts):
            raise RenderFailure("render")
    finally:
        for item in [*parts, manifest]:
            item.unlink(missing_ok=True)
