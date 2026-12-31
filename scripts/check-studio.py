"""Run the built UI against a new, loopback-only Studio stack and synthetic media."""

import os
import secrets
import socket
import subprocess
import sys
import ssl
import time
from contextlib import contextmanager, ExitStack
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
FRONTEND = ROOT / "frontend"
HOST = "127.0.0.1"


def port():
    with socket.socket() as sock:
        sock.bind((HOST, 0))
        return str(sock.getsockname()[1])


@contextmanager
def serve(command, path, health, verify=True):
    process = subprocess.Popen(command, cwd=path)
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError(f"{command[0]} exited during startup")
            try:
                if httpx.get(health, timeout=1, trust_env=False, verify=verify).is_success:
                    break
            except httpx.TransportError:
                pass
            time.sleep(0.1)
        else:
            raise TimeoutError(health)
        yield
    finally:
        process.terminate()
        try:
            process.wait(5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


@contextmanager
def worker(directory):
    from app.config import MEDIA_ROOT
    from app.db import engine

    if MEDIA_ROOT != directory / "films" or engine.url.database != str(directory / "test.db"):
        raise RuntimeError("The browser check requires an isolated worker and test database")
    process = subprocess.Popen([sys.executable, "-m", "app.worker"], cwd=BACKEND)
    try:
        for _ in range(150):
            if process.poll() is not None:
                raise RuntimeError("The disposable worker exited during startup")
            if (MEDIA_ROOT / ".worker.lock").exists():
                break
            time.sleep(0.1)
        else:
            raise TimeoutError("The disposable worker did not acquire its media lock")
        yield
        if process.poll() is not None:
            raise RuntimeError("The disposable worker exited during the browser run")
    finally:
        process.terminate()
        try:
            process.wait(5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def seed():
    from app.account_models import (
        INITIAL_TEAM,
        INITIAL_ORGANIZATION,
        User,
        Membership,
        OrganizationMembership,
        OrganizationAdmin,
        Team,
    )
    from app.accounts import password_hash
    from app.db import SessionLocal

    with SessionLocal.begin() as db:
        db.add(Team(id="rallies", name="Rallies"))
        for user, team, role in (
            ("coach", "rallies", "coach"),
            ("member", "rallies", "player"),
            ("flag", INITIAL_TEAM, "coach"),
            ("manager", INITIAL_TEAM, "player"),
            ("operator", INITIAL_TEAM, "player"),
            ("analyst", INITIAL_TEAM, "player"),
        ):
            db.add(
                User(
                    id=user,
                    email=user + "@example.com",
                    name=user,
                    password_hash=password_hash(os.environ["STUDIO_PASSWORD"]),
                    default_team_id=team,
                )
            )
            db.flush()
            db.add(OrganizationMembership(organization_id=INITIAL_ORGANIZATION, user_id=user))
            db.add(Membership(id=user, user_id=user, team_id=team, role=role))
        db.flush()
        db.add(OrganizationAdmin(organization_id=INITIAL_ORGANIZATION, user_id="manager"))
        db.add(Membership(id="visitor", user_id="coach", team_id=INITIAL_TEAM, role="player"))


def fixtures(directory, verify=True):
    from app.config import FFMPEG_PATH
    from app.db import SessionLocal
    from app.models import Film

    for number, color in enumerate(("red", "green", "blue", "yellow", "violet", "orange"), 1):
        subprocess.run(
            [
                FFMPEG_PATH,
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"color={color}:s=320x180:d=6",
                "-c:v",
                "libvpx",
                "-threads",
                "1",
                str(directory / f"{number}.webm"),
            ],
            check=True,
        )
    with httpx.Client(
        base_url=os.environ["API_PUBLIC_URL"],
        verify=verify,
        headers={"Origin": os.environ["CORS_ORIGINS"]},
        trust_env=False,
    ) as client:
        for user in ("flag", "coach"):
            client.post(
                "/auth/login",
                json={"email": user + "@example.com", "password": os.environ["STUDIO_PASSWORD"]},
            ).raise_for_status()
            game = (
                client.post(
                    "/api/games", json={"title": user, "session_type": "training", "season": "2026"}
                )
                .raise_for_status()
                .json()
            )
            numbers = (1, 2, 3, 5, 6) if user == "flag" else (1, 2, 3)
            for number in numbers:
                if number in (5, 6):
                    game = (
                        client.post(
                            "/api/games",
                            json={
                                "title": "District week" if number == 5 else "Tournament",
                                "session_type": "training",
                                "season": "2026",
                            },
                        )
                        .raise_for_status()
                        .json()
                    )
                video = directory / f"{number}.webm"
                play = (
                    client.post(
                        "/api/films",
                        data={
                            "title": "Practice" if number != 2 else "Return",
                            "game_id": game["id"],
                        },
                        files={"video": (video.name, video.read_bytes(), "video/webm")},
                    )
                    .raise_for_status()
                    .json()
                )
                # Exercise the supported original-WebM streaming path before the disposable worker starts.
                with SessionLocal.begin() as db:
                    db.get(Film, play["id"]).status = "original"
                if user == "flag" and number <= 3:
                    client.patch(
                        "/api/films/" + play["id"],
                        json={
                            "formation": "Trips" if number < 3 else "Bunch",
                            "result": ["Catch", "Drop", "Run"][number - 1],
                            "down": 1,
                            "distance": 10,
                            "scout": {"unit": "O", "receiver": "#12" if number == 1 else ""},
                        },
                    ).raise_for_status()
            client.post("/auth/logout").raise_for_status()
            client.cookies.clear()


def main():
    sys.path.insert(0, str(BACKEND))
    with TemporaryDirectory(prefix="studio-") as temp:
        directory = Path(temp)
        api_port = port()
        ui_port = port()
        api = f"http://{HOST}:{api_port}"
        ui = f"http://{HOST}:{ui_port}"
        # Match the trusted accounts deployment without binding outside loopback.
        tls = os.getenv("STUDIO_HTTPS_PROXY") == "1"
        verify = True
        origin = ui
        if tls:
            proxy_port = port()
            origin = f"https://{HOST}:{proxy_port}"
            cert = directory / "local.pem"
            key = directory / "local.key"
            subprocess.run(
                [
                    "openssl",
                    "req",
                    "-x509",
                    "-newkey",
                    "rsa:2048",
                    "-nodes",
                    "-days",
                    "1",
                    "-subj",
                    f"/CN={HOST}",
                    "-addext",
                    f"subjectAltName=IP:{HOST}",
                    "-out",
                    cert,
                    "-keyout",
                    key,
                ],
                check=True,
                capture_output=True,
            )
            verify = ssl.create_default_context(cafile=str(cert))
        os.environ.update(
            DATABASE_URL=f"sqlite:///{directory / 'test.db'}",
            MEDIA_ROOT=str(directory / "films"),
            AUTH_MODE="accounts",
            AUTH_COOKIE_SECURE=str(tls),
            CORS_ORIGINS=origin,
            AUTH_PUBLIC_URL=origin,
            API_PUBLIC_URL=origin + "/backend" if tls else api,
            SMTP_HOST="",
            HEALTH_ALERT_EMAIL="",
            STUDIO_PASSWORD=secrets.token_urlsafe(24),
            STUDIO_UPLOAD=str(directory / "4.webm"),
        )
        subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"], cwd=BACKEND, check=True
        )
        seed()
        with serve(
            [
                sys.executable,
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                HOST,
                "--port",
                api_port,
                "--no-access-log",
            ],
            BACKEND,
            api + "/health/ready",
        ):
            with ExitStack() as proxy:
                if tls:
                    proxy.enter_context(
                        serve(
                            [
                                "node",
                                "scripts/check-studio-proxy.cjs",
                                key,
                                cert,
                                proxy_port,
                                api_port,
                                ui_port,
                            ],
                            ROOT,
                            origin + "/backend/health/ready",
                            verify,
                        )
                    )
                fixtures(directory, verify)
                proxy.enter_context(worker(directory))
                with serve(
                    [
                        "node",
                        "node_modules/next/dist/bin/next",
                        "start",
                        "--hostname",
                        HOST,
                        "--port",
                        ui_port,
                    ],
                    FRONTEND,
                    ui + "/health",
                ):
                    subprocess.run(["node", "scripts/check-studio.cjs"], cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
