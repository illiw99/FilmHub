"""Decode presentation timestamps, never approximate frames from nominal FPS."""

from functools import lru_cache
import json
import math
import subprocess
from threading import BoundedSemaphore

from fastapi import HTTPException

from . import config
from .media_tools import LOCAL, MAX_PIXELS

MAX_FRAMES = 18000
MAX_SECONDS = 600
TIMEOUT = 15
slots = BoundedSemaphore(1)


@lru_cache(maxsize=32)
def timing(path, fingerprint):
    # The stat signature is part of the key. Each path is authorized separately
    # before and after the probe. Do not retain timeouts or failed decodes.
    if not slots.acquire(blocking=False):
        raise HTTPException(503, "Frame timing is busy. Try again.")
    try:
        result = subprocess.run(
            [
                config.FFPROBE_PATH,
                "-v",
                "error",
                "-max_alloc",
                "67108864",
                "-max_pixels",
                str(MAX_PIXELS),
                *LOCAL,
                "-threads",
                "1",
                "-select_streams",
                "v:0",
                "-count_packets",
                "-read_intervals",
                f"%+#{MAX_FRAMES + 1}",
                "-show_frames",
                "-show_entries",
                "frame=best_effort_timestamp_time:frame_side_data=:stream=duration,nb_frames,nb_read_packets,start_time:format=duration",
                "-of",
                "json",
                str(path),
            ],
            stdin=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            timeout=TIMEOUT,
            check=True,
        )
        data = json.loads(result.stdout)
        stream = data["streams"][0]
        times = [float(frame["best_effort_timestamp_time"]) for frame in data["frames"]]
        seconds = float(data["format"]["duration"])
        if (
            not times
            or len(times) > MAX_FRAMES
            or int(stream["nb_read_packets"]) > MAX_FRAMES
            or int(stream.get("nb_frames", len(times))) != len(times)
            or not math.isfinite(seconds)
            or not 0 < seconds <= MAX_SECONDS
            or not all(math.isfinite(t) and 0 <= t < seconds for t in times)
            or any(t >= later for t, later in zip(times, times[1:]))
        ):
            raise ValueError
        return {"times": times, "duration": seconds}
    except (OSError, ValueError, TypeError, KeyError, IndexError, subprocess.SubprocessError):
        raise HTTPException(422, "Exact frame timing is unavailable for this video.") from None
    finally:
        slots.release()
