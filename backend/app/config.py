import os
from pathlib import Path
from sqlalchemy import URL


def _storage():
    media = Path(os.getenv("MEDIA_ROOT", "/data/films"))
    # Explicit URLs (including disposable migration tests) own their storage pair.
    if url := os.getenv("DATABASE_URL"):
        return media, url

    database = os.getenv("POSTGRES_DB", "filmhub")
    # Only the development bind mount includes this ignored opt-in marker.
    # Alembic, the API and the worker must make the same choice at startup.
    marker = Path(__file__).resolve().parents[1] / ".studio-local"
    if marker.is_file():
        if database == "filmhub_studio":
            raise RuntimeError("Studio requires a separate development database.")
        database = "filmhub_studio"
        studio = media.with_name("studio-films")
        original, target = media.resolve(), studio.resolve()
        if original.is_relative_to(target) or target.is_relative_to(original):
            raise RuntimeError("Studio requires a separate media directory.")
        media = studio
    return media, URL.create(
        "postgresql+psycopg",
        username=os.getenv("POSTGRES_USER", "filmhub"),
        password=os.getenv("POSTGRES_PASSWORD", "filmhub_local_only"),
        host=os.getenv("POSTGRES_HOST", "db"),
        port=int(os.getenv("POSTGRES_PORT", "5432")),
        database=database,
    )


MEDIA_ROOT, DATABASE_URL = _storage()
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_MB", "512")) * 1024 * 1024

CORS_ORIGINS = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")

TRANSCODE_TIMEOUT_SECONDS = int(os.getenv("TRANSCODE_TIMEOUT_SECONDS", "21600"))
FFMPEG_PATH = os.getenv("FFMPEG_PATH", "ffmpeg")

AUTH_MODE = os.getenv("AUTH_MODE", "development")
FILMHUB_PROXY_KEY = os.getenv("FILMHUB_PROXY_KEY", "")
FILMHUB_COACH_USERS = {
    user.strip() for user in os.getenv("FILMHUB_COACH_USERS", "").split(",") if user.strip()
}

FFPROBE_PATH = os.getenv("FFPROBE_PATH", "ffprobe")

AUTH_COOKIE_SECURE = os.getenv("AUTH_COOKIE_SECURE", "true").lower() == "true"
AUTH_SESSION_DAYS = int(os.getenv("AUTH_SESSION_DAYS", "14"))
AUTH_SESSION_IDLE_MINUTES = int(os.getenv("AUTH_SESSION_IDLE_MINUTES", "30"))
AUTH_PUBLIC_URL = os.getenv("AUTH_PUBLIC_URL", "http://localhost:3000").rstrip("/")
SMTP_HOST = os.getenv("SMTP_HOST", "")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USERNAME = os.getenv("SMTP_USERNAME", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM = os.getenv("SMTP_FROM", "filmhub@localhost")
SMTP_STARTTLS = os.getenv("SMTP_STARTTLS", "true").lower() == "true"
HEALTH_ALERT_EMAIL = os.getenv("HEALTH_ALERT_EMAIL", "").strip()
