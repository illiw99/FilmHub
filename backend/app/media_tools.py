"""Shared file-only media probes and bounded, heartbeating FFmpeg processes."""

from fractions import Fraction
import json
import math
import subprocess
import time
from typing import NamedTuple

from . import config

MAX_PIXELS = 4096 * 4096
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


class Media(NamedTuple):
    duration: float
    audio: bool
    width: int
    height: int
    lead: float
    rate: float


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
            "stream=codec_type,start_time,duration,width,height,r_frame_rate:stream_disposition=attached_pic:"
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
        try:
            rate = float(Fraction(video.get("r_frame_rate", "0/1")))
        except (ValueError, ZeroDivisionError):
            rate = 0.0
        return Media(
            duration,
            any(row["codec_type"] == "audio" for row in streams),
            width,
            height,
            lead,
            rate,
        )
    except (KeyError, StopIteration, TypeError, ValueError) as exc:
        raise RenderFailure("format") from exc
