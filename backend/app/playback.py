"""Use the same on-disk source for streaming and checking teaching availability."""

from . import config


def playback_path(film_id, status, filename):
    path = config.MEDIA_ROOT / (f"{film_id}.playback.mp4" if status == "ready" else filename)
    if path.resolve().parent == config.MEDIA_ROOT.resolve() and path.is_file():
        return path
    return None
