"""Platform-only operations, worker heartbeat and strictly simulated notifications."""

import asyncio
from datetime import timedelta
import json
import os
import smtplib
import subprocess
import time
from types import SimpleNamespace

import pytest
from test_accounts import login, ORIGIN

from app import accounts as account_service
from app import config, health, health_alerts, worker
from app.account_models import INITIAL_TEAM, Organization, Team, now
from app.models import Film

pytest_plugins = ("test_accounts",)
DIAGNOSTICS = "/admin/diagnostics"
STORAGE = DIAGNOSTICS + "/storage"


def film(identifier, status="ready", team_id=INITIAL_TEAM):
    return Film(
        id=identifier,
        team_id=team_id,
        title="Private title",
        filename=f"{identifier}.mp4",
        content_type="video/mp4",
        size_bytes=1234,
        status=status,
        processing_error="private log detail",
    )


def test_diagnostics_permissions_and_projection(accounts, monkeypatch):
    client, sessions = accounts
    for path in (DIAGNOSTICS, STORAGE):
        assert client.get(path).status_code == 401
    for user in ("other", "player"):
        login(client, user)
        for path in (DIAGNOSTICS, STORAGE):
            assert client.get(path).status_code == 403
        client.post("/auth/logout", headers=ORIGIN)
    login(client, "ops")  # platform maintainer without film access
    with sessions() as db:
        db.add_all([film(f"x-{n:03}", "failed") for n in range(102)])
        db.add_all([film(value, value) for value in ("queued", "processing", "deleting")])
        db.get(Team, "other").deleted_at = now()
        db.get(Film, "other-film").status = "failed"
        db.commit()
    monkeypatch.setattr(config, "HEALTH_ALERT_EMAIL", "secret@example.test")
    monkeypatch.setattr(config, "SMTP_HOST", "secret.host")
    monkeypatch.setattr(config, "SMTP_FROM", "mailer@example.test")
    monkeypatch.setattr(smtplib, "SMTP", lambda *a, **k: pytest.fail("No mail on GET"))
    for path in (DIAGNOSTICS, STORAGE):
        result = client.get(path)
        assert result.status_code == 200 and result.headers["cache-control"] == "private, no-store"
        for private in ("secret", "private log", "Private title", ".mp4", str(config.MEDIA_ROOT)):
            assert private not in result.text
    data = client.get(DIAGNOSTICS).json()
    assert data["queue"] == {"queued": 1, "processing": 1, "deleting": 1, "failed": 102}
    assert len(data["processing_failures"]) == 100
    assert {row["team_id"] for row in data["processing_failures"]} == {INITIAL_TEAM}
    assert data["alerts"] == "enabled"
    assert data["backups"] == {}
    assert data["worker"] == {"online": False, "last_seen": None}
    assert not list(config.MEDIA_ROOT.iterdir())


def test_disk_and_logical_storage_are_distinct(accounts, monkeypatch):
    client, sessions = accounts
    login(client)
    with sessions() as db:
        db.add(Organization(id="second", name="Empty club"))
        db.get(Team, "other").deleted_at = now()
        db.add_all([film("copy1"), film("copy2", team_id="other"), film("broken"), film("../bad")])
        db.commit()
    root = config.MEDIA_ROOT
    source = root / "copy1.playback.mp4"
    source.write_bytes(b"12345")
    os.link(source, root / "copy2.playback.mp4")
    (root / "broken.playback.mp4").symlink_to(source)
    (root.parent / "bad.playback.mp4").write_bytes(b"ignored")
    empty, club = client.get(STORAGE).json()
    assert empty["teams"] == []
    first, trash = club["teams"]
    assert first["films"] == 3 and first["original_bytes"] == 3702
    assert first["playback_bytes"] == trash["playback_bytes"] == 5
    assert trash["trash"] and trash["original_bytes"] == 1239
    assert first["incomplete"] and not trash["incomplete"]
    disk_usage = health.shutil.disk_usage
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", 5)
    for free, low in [(0, True), (10, True), (11, False)]:
        monkeypatch.setattr(
            health.shutil,
            "disk_usage",
            lambda path: SimpleNamespace(total=100, used=100 - free, free=free),
        )
        assert client.get(DIAGNOSTICS).json()["disk"] == {
            "total_bytes": 100,
            "used_bytes": 100 - free,
            "free_bytes": free,
            "low": low,
        }
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", 12)
    assert health.disk_status()["low"]
    monkeypatch.setattr(health.shutil, "disk_usage", disk_usage)
    monkeypatch.setattr(config, "MEDIA_ROOT", root / "missing")
    assert client.get(DIAGNOSTICS).json()["disk"] is None


def test_backup_projection_rejects_bad_markers(accounts):
    client, _ = accounts
    login(client)
    path = config.MEDIA_ROOT / ".backup-status.json"
    recent = dict(success=True, at=now().isoformat(), duration_seconds=10, password="private")
    path.write_text(json.dumps({"backup": recent}))
    result = client.get(DIAGNOSTICS).json()["backups"]
    assert set(result) == {"backup"}
    assert result["backup"]["success"] and not result["backup"]["stale"]
    assert "password" not in result["backup"]
    for key, days in [("backup", 3), ("verify", 41)]:
        path.write_text(
            json.dumps({key: {**recent, "at": (now() - timedelta(days=days)).isoformat()}})
        )
        assert health.backup_status()[key]["stale"]
    for invalid in (
        None,
        4,
        {},
        {**recent, "success": 1},
        {**recent, "duration_seconds": True},
        {**recent, "at": "2020-01-01"},
        {**recent, "at": (now() + timedelta(days=1)).isoformat()},
    ):
        path.write_text(json.dumps({"backup": invalid, "verify": {**recent, "success": False}}))
        result = client.get(DIAGNOSTICS).json()["backups"]
        assert result["backup"] == {"invalid": True}
        assert result["verify"]["success"] is False
    for raw in (b"{", b"[]", b"{}", b"[" * 4097, b"\xff", b"[" * 1600 + b"]" * 1600):
        path.write_bytes(raw)
        assert health.backup_status() == {"invalid": True}
    path.unlink()
    path.symlink_to(config.MEDIA_ROOT / "missing")
    assert health.backup_status() == {"invalid": True}
    path.unlink()
    os.mkfifo(path)
    assert health.backup_status() == {"invalid": True}
    path.unlink()
    path.mkdir()
    assert health.backup_status() == {"invalid": True}


@pytest.mark.parametrize("kind", ["fifo", "symlink", "hardlink", "nonempty"])
def test_worker_rejects_unsafe_lock_without_writing(tmp_path, monkeypatch, kind):
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    stamp = tmp_path / ".worker.lock"
    private = tmp_path / "other-file"
    private.touch()
    os.utime(private, (1000, 1000))
    if kind == "fifo":
        os.mkfifo(stamp)
    elif kind == "symlink":
        stamp.symlink_to(private)
    elif kind == "hardlink":
        os.link(private, stamp)
    else:
        stamp.write_bytes(b"not a lock")
    # Guard the regression test itself against a blocking open without a FIFO reader.
    original_open = os.open

    def checked_open(path, flags, mode):
        assert flags & os.O_NONBLOCK
        return original_open(path, flags, mode)

    monkeypatch.setattr(worker.os, "open", checked_open)
    monkeypatch.setattr(worker, "recover_interrupted", lambda: pytest.fail("Unsafe lock accepted"))
    with pytest.raises(OSError):
        worker.main()
    assert health.worker_status() == {"online": False, "last_seen": None}
    assert private.stat().st_mtime == 1000


def test_worker_does_not_update_lock_linked_after_start(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "MEDIA_ROOT", tmp_path)
    clock = SimpleNamespace(monotonic=lambda: clock.seconds, seconds=100)
    monkeypatch.setattr(worker, "time", clock)
    monkeypatch.setattr(worker, "recover_interrupted", lambda: None)

    def process(**kwargs):
        stamp = tmp_path / ".worker.lock"
        os.link(stamp, tmp_path / "other-file")
        os.utime(stamp, (1000, 1000))
        clock.seconds += 30
        kwargs["heartbeat"]()
        assert stamp.stat().st_mtime == 1000
        assert health.worker_status() == {"online": False, "last_seen": None}
        raise StopIteration

    monkeypatch.setattr(worker, "process_next", process)
    with pytest.raises(StopIteration):
        worker.main()


def test_idle_worker_and_indeterminate_transcode_heartbeats(accounts, monkeypatch):
    root = config.MEDIA_ROOT
    stamp = root / ".worker.lock"
    stamp.touch()
    os.utime(stamp, (1, 1))
    assert not health.worker_status()["online"]
    clock = SimpleNamespace(monotonic=lambda: clock.seconds, seconds=100)
    monkeypatch.setattr(worker, "time", clock)
    monkeypatch.setattr(worker, "recover_interrupted", lambda: None)
    monkeypatch.setattr(worker, "probe_duration", lambda _: None)
    target = root / "pending.mp4"

    class FakeProcess:
        def wait(self, timeout):
            if clock.seconds < 220:
                assert health.worker_status()["online"]
                clock.seconds += 30
                os.utime(stamp, (1, 1))
                raise subprocess.TimeoutExpired("ffmpeg", timeout)
            target.write_bytes(b"finished")
            return 0

        def poll(self):
            return 0

    monkeypatch.setattr(worker.subprocess, "Popen", lambda *a, **kw: FakeProcess())

    def process(**kwargs):
        assert health.worker_status()["online"]
        worker.transcode(
            root / "test.mp4", target, on_progress=lambda _: None, heartbeat=kwargs["heartbeat"]
        )
        assert health.worker_status()["online"]
        raise StopIteration

    monkeypatch.setattr(worker, "process_next", process)
    with pytest.raises(StopIteration):
        worker.main()
    assert clock.seconds == 220


@pytest.fixture
def alerts(accounts, monkeypatch):
    _, sessions = accounts
    monkeypatch.setattr(config, "HEALTH_ALERT_EMAIL", "ops@example.test")
    monkeypatch.setattr(config, "SMTP_HOST", "smtp.invalid")
    monkeypatch.setattr(config, "SMTP_FROM", "noreply@example.test")
    monkeypatch.setattr(health_alerts, "_last_attempt", {})
    monkeypatch.setattr(health_alerts, "_delivery_failed", False)
    monkeypatch.setattr(health, "disk_status", lambda: {"low": False})
    sent = []
    monkeypatch.setattr(account_service, "send_email", lambda *args: sent.append(args) or True)
    return sessions, sent


def test_alerts_are_opt_in_and_durable_per_category(alerts, monkeypatch):
    sessions, sent = alerts
    for email in ("", "bad", "one@example.test,two@example.test", "abc@example.test\nBcc: other"):
        monkeypatch.setattr(config, "HEALTH_ALERT_EMAIL", email)
        health_alerts.check(sessions)
        assert health_alerts.status() == ("off" if not email else "misconfigured")
    assert sent == []
    monkeypatch.setattr(config, "HEALTH_ALERT_EMAIL", "ops@example.test")
    health_alerts.check(sessions)
    assert len(sent) == 1 and "worker" in sent[0][2]
    health_alerts._last_attempt.clear()  # a restart still respects the persisted stamp
    health_alerts.check(sessions)
    assert len(sent) == 1
    with sessions() as db:
        db.add(film("sensitive-code", "failed"))
        db.commit()
    health_alerts.check(sessions)
    assert len(sent) == 2 and "failed videos" in sent[1][2]
    assert "private" not in str(sent) and "sensitive-code" not in str(sent)
    assert str(config.MEDIA_ROOT) not in str(sent)
    health_alerts._last_attempt.clear()
    stamp = config.MEDIA_ROOT / ".health-alert-worker"
    expired = time.time() - 3601
    os.utime(stamp, (expired, expired))
    health_alerts.check(sessions)
    assert len(sent) == 3 and "failed videos" not in sent[-1][2]


def test_alerts_when_volume_full_and_smtp_failed(alerts, monkeypatch, caplog):
    sessions, sent = alerts
    monkeypatch.setattr(health, "disk_status", lambda: {"low": True})

    def reject(kind):
        raise OSError("sensitive storage path")

    monkeypatch.setattr(health_alerts, "claim_stamp", reject)
    monkeypatch.setattr(account_service, "send_email", lambda *args: sent.append(args) or False)
    health_alerts.check(sessions)
    health_alerts.check(sessions)
    assert len(sent) == 1 and "space" in sent[0][2] and "worker" in sent[0][2]
    assert health_alerts.status() == "failed"
    assert "sensitive" not in caplog.text and "ops@example" not in caplog.text


def test_monitor_lifetime_and_backup_alerts(alerts, monkeypatch):
    sessions, sent = alerts
    (config.MEDIA_ROOT / ".worker.lock").touch()
    path = config.MEDIA_ROOT / ".backup-status.json"
    result = dict(success=True, duration_seconds=1, at=now().isoformat())
    path.write_text(json.dumps({"backup": result}))
    health_alerts.check(sessions)
    assert sent == []  # no restore-test result is not a failure
    older = (now() - timedelta(days=45)).isoformat()
    path.write_text(
        json.dumps({"backup": {**result, "success": False}, "verify": {**result, "at": older}})
    )
    health_alerts.check(sessions)
    assert len(sent) == 1 and "backup" in sent[0][2] and "verify" in sent[0][2]

    async def test_lifetime():
        started = asyncio.Event()
        stopped = asyncio.Event()

        async def fake_monitor():
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                stopped.set()

        monkeypatch.setattr(health_alerts, "monitor", fake_monitor)
        async with health_alerts.monitoring():
            await asyncio.wait_for(started.wait(), timeout=1)
        assert stopped.is_set()

    asyncio.run(test_lifetime())
