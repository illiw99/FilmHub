"""Render normalized clips sequentially, then remux their ordered packet streams."""

import json
import math
from pathlib import Path
import shutil
import subprocess
import time

from . import config
from .highlight_policy import MAX_OUTPUT

MAX_PIXELS = 4096 * 4096
MAX_SECONDS = 600
TIMEOUT = 900
RESERVE = 128 * 1024**2
LOCAL = [
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    "mov,matroska,webm",
    "-max_streams",
    "32",
]
CLEAN = ["-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1", "-sn", "-dn"]


class RenderFailure(Exception):
    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def run(command, deadline, heartbeat, *, probe=False):
    if heartbeat:
        heartbeat()
    if probe:
        deadline = min(deadline, time.monotonic() + 20)
    try:
        process = subprocess.Popen(
            command,
            stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdout=subprocess.PIPE if probe else subprocess.DEVNULL,
        )
    except OSError as exc:
        raise RenderFailure("render") from exc
    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise RenderFailure("timeout")
            try:
                output, _ = process.communicate(timeout=min(1, remaining))
                if process.returncode:
                    raise RenderFailure("format" if probe else "render")
                return output
            except subprocess.TimeoutExpired:
                if heartbeat:
                    heartbeat()
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()


def inspect(path, deadline, heartbeat):
    data = run(
        [
            config.FFPROBE_PATH,
            "-v",
            "error",
            "-max_alloc",
            "67108864",
            *LOCAL,
            "-show_entries",
            "stream=codec_type,start_time,duration,width,height:stream_disposition=attached_pic:"
            "format=format_name,start_time,duration",
            "-of",
            "json",
            str(path),
        ],
        deadline,
        heartbeat,
        probe=True,
    )
    try:
        info = json.loads(data)
        streams = info["streams"]
        video = next(row for row in streams if row["codec_type"] == "video")
        width, height = video["width"], video["height"]
        if (
            width < 2
            or height < 2
            or width > 8192
            or height > 8192
            or width * height > MAX_PIXELS
            or video.get("disposition", {}).get("attached_pic")
        ):
            raise RenderFailure("format")
        # ffmpeg subtracts the input's common origin. A video that begins
        # after its audio needs a leading gap, not an earlier first picture.
        container = info["format"]
        origin = float(container.get("start_time", 0))
        lead = float(video.get("start_time", origin)) - origin
        if not math.isfinite(lead) or lead < 0:
            raise RenderFailure("format")
        if video.get("duration"):
            duration = float(video["duration"]) + lead
        else:
            duration = float(container["duration"])
            if "webm" in container["format_name"]:
                # Matroska's duration includes a positive starting timecode.
                duration -= max(0, origin)
        if not math.isfinite(duration) or duration <= lead:
            raise RenderFailure("format")
        return duration, any(row["codec_type"] == "audio" for row in streams), width, height, lead
    except (KeyError, StopIteration, TypeError, ValueError) as exc:
        raise RenderFailure("format") from exc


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
        for i, (path, (length, audio, _, _, lead)) in enumerate(zip(paths, streams, strict=True)):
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
        seconds, audio, w, h, _ = inspect(pending, deadline, heartbeat)
        if not audio or (w, h) != (width, height) or abs(seconds - total) > 0.1 * len(parts):
            raise RenderFailure("render")
    finally:
        for item in [*parts, manifest]:
            item.unlink(missing_ok=True)
