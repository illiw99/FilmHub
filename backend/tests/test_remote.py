"""One phone login controls a meeting without receiving either of its video views."""

from datetime import timedelta
import re

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_presentations import (
    BLUE,
    PREP,
    RED,
    SECRET,
    apply,
    command,
    cue_path,
    private,
    public,
    start,
)
from test_session_transfers import seed
from test_teaching import HEADERS, board, save
from test_team_memberships import choose

from app import config, presentations
from app.account_models import INITIAL_TEAM, Audit, LoginSession
from app.accounts import digest
from app.main import app
from app.presentation_models import PresentationControl

pytest_plugins = ("test_accounts",)


@pytest.fixture
def lesson(accounts):
    host, sessions = accounts
    seed(sessions)
    login(host)
    prepared = save(host, board("first", "second", "first"))
    assert host.put(cue_path(prepared), json=PREP, headers=HEADERS).status_code == 200
    return prepared


@pytest.fixture
def phone():
    with TestClient(app) as client:
        assert login(client).status_code == 200
        yield client


def remote(state):
    return "/api/remote/" + state["id"]


def issue(host, state):
    response = host.post(private(state) + "/challenge", headers=HEADERS)
    assert response.status_code == 200 and "no-store" in response.headers["Cache-Control"]
    token = response.json()["challenge"]
    assert re.fullmatch(r"[a-zA-Z0-9_-]{43}", token)
    assert response.json() == {"challenge": token, "seconds": 90, "team_id": INITIAL_TEAM}
    return token


def claim(client, state, token, headers=HEADERS):
    return client.post(remote(state) + "/pair", json={"challenge": token}, headers=headers)


def connect(host, client, state):
    response = claim(client, state, issue(host, state))
    assert response.status_code == 200, response.text
    return response.json()


def revoke(host, state):
    assert host.delete(private(state) + "/control", headers=HEADERS).status_code == 204


def send(client, state, payload, headers=HEADERS):
    return client.post(remote(state) + "/commands", json=payload, headers=headers)


def test_one_use_expiry_rotation_revocation_and_token_secrecy(
    accounts, lesson, phone, monkeypatch, caplog
):
    host, sessions = accounts
    timestamp = presentations.now()
    monkeypatch.setattr(presentations, "now", lambda: timestamp)
    meeting = start(host, lesson)
    assert meeting["controller"] is False
    old = issue(host, meeting)
    cancelled = issue(host, meeting)
    assert old != cancelled and claim(phone, meeting, old).status_code == 409
    revoke(host, meeting)
    assert claim(phone, meeting, cancelled).status_code == 409
    expired = issue(host, meeting)
    timestamp += timedelta(seconds=90)
    assert claim(phone, meeting, expired).status_code == 409

    token = issue(host, meeting)
    with sessions() as db:
        row = db.get(PresentationControl, meeting["id"])
        assert row.challenge_digest == digest(token) and row.login_digest is None
        assert token not in str(vars(row))
    for payload in [{"challenge": token + "!"}, {"challenge": token, "owner": "admin"}]:
        response = phone.post(remote(meeting) + "/pair", json=payload, headers=HEADERS)
        assert response.status_code == 422 and token not in response.text
    timestamp += timedelta(seconds=89)
    paired = claim(phone, meeting, token)
    assert paired.status_code == 200 and "no-store" in paired.headers["Cache-Control"]
    assert paired.json() == {
        "id": meeting["id"],
        "revision": meeting["revision"] + 2,
        "index": 0,
        "total": 3,
        "playing": False,
        "can_reveal": True,
    }
    assert claim(phone, meeting, token).status_code == 409
    assert host.post(private(meeting) + "/challenge", headers=HEADERS).status_code == 409
    assert host.get(private(meeting)).json()["controller"] is True
    assert "controller" not in host.get(public(meeting)).json()
    with sessions() as db:
        row = db.get(PresentationControl, meeting["id"])
        assert row.challenge_digest is None and row.expires_at is None
        assert row.login_digest and row.paired_revision == paired.json()["revision"]
        assert all(token not in str(vars(entry)) for entry in db.scalars(select(Audit)))
    for path in (private(meeting), public(meeting), "/api/me", "/api/teaching"):
        assert token not in host.get(path).text
    response = phone.get(remote(meeting))
    assert "no-store" in response.headers["Cache-Control"]
    assert response.json() == paired.json()
    assert token not in caplog.text


def test_only_the_other_presenter_login_on_the_same_team_can_pair(accounts, lesson, phone):
    host, _ = accounts
    delegate(host, "admin")
    meeting = start(host, lesson)
    challenge = private(meeting) + "/challenge"
    control = private(meeting) + "/control"
    assert host.post(challenge, headers=ORIGIN).status_code == 409
    assert host.delete(control, headers=ORIGIN).status_code == 409
    token = issue(host, meeting)
    assert claim(host, meeting, token).status_code == 403
    assert claim(phone, meeting, token, ORIGIN).status_code == 409
    assert claim(phone, meeting, token, {"X-Filmhub-Team": INITIAL_TEAM}).status_code == 403
    assert choose(phone, "other").status_code == 200
    assert claim(phone, meeting, token).status_code == 409
    assert claim(phone, meeting, token, {**HEADERS, "X-Filmhub-Team": "other"}).status_code == 404
    assert choose(phone, INITIAL_TEAM).status_code == 200
    other = start(host, lesson, 1)
    assert claim(phone, other, token).status_code == 409
    with TestClient(app) as visitor:
        assert claim(visitor, meeting, token).status_code == 401
        login(visitor, "player")
        assert claim(visitor, meeting, token).status_code == 403
        delegate(host, "player")
        assert claim(visitor, meeting, token).status_code == 404
        assert claim(phone, meeting, token).status_code == 200
        login(visitor)
        assert claim(visitor, meeting, token).status_code == 409
        for client in (visitor, host):
            assert client.get(remote(meeting)).status_code == 404
            assert send(client, meeting, command(meeting, "play")).status_code == 404
        assert phone.get(remote(other)).status_code == 404
        assert phone.post(challenge, headers=HEADERS).status_code == 404
        assert phone.delete(control, headers=HEADERS).status_code == 404
        assert phone.get(private(meeting)).status_code == 404
        assert phone.post(private(meeting) + "/end", headers=HEADERS).status_code == 404


def test_remote_retries_navigation_and_host_interleaving_without_frame_data(
    accounts, lesson, phone
):
    host, _ = accounts
    meeting = start(host, lesson)
    state = connect(host, phone, meeting)
    assert send(phone, state, command(state, "play"), ORIGIN).status_code == 409
    for payload in (
        command(state, "seek", time=1),
        command(state, "finished", time=6),
        command(state, "end"),
        command(state, "reset"),
        command(state, "pause", time=None),
        command(state, "play", time=1),
        command(state, "previous"),
        command(state, "play", expected=True),
        command(state, "play", command_id="bad"),
        command(state, "pause", prompt=SECRET),
    ):
        result = send(phone, state, payload)
        assert result.status_code == 422 and SECRET not in result.text
    assert phone.get(remote(state)).json() == state

    def press(snapshot, action):
        payload = command(snapshot, action)
        response = send(phone, snapshot, payload)
        assert response.status_code == 200, response.text
        assert SECRET not in response.text and BLUE["color"] not in response.text
        assert response.json().keys() == state.keys()
        assert response.json()["revision"] == snapshot["revision"] + 1
        assert send(phone, snapshot, payload).json() == response.json()
        assert phone.get(remote(snapshot)).json() == response.json()
        return response.json()

    state = press(state, "play")
    assert state["playing"] and host.get(public(state)).json()["playing"]
    state = press(state, "pause")
    assert not state["playing"]
    state = press(state, "reveal")
    assert state["can_reveal"] and host.get(public(state)).json()["layers"] == [BLUE]
    state = press(state, "reveal")
    assert not state["can_reveal"] and host.get(public(state)).json()["layers"] == [BLUE, RED]
    assert send(phone, state, command(state, "reveal")).status_code == 422
    state = press(state, "next")
    assert state["index"] == 1 and not state["can_reveal"]
    presenter = apply(host, host.get(private(state)).json(), "next")
    assert presenter["controller"] and presenter["film_id"] == "first"
    assert send(phone, state, command(state, "previous")).status_code == 409
    state = phone.get(remote(state)).json()
    assert state["index"] == 2 and not state["can_reveal"]
    assert send(phone, state, command(state, "next")).status_code == 422
    state = press(state, "previous")
    assert state["index"] == 1
    old = command(state, "previous")
    assert send(phone, state, old).status_code == 200
    revoke(host, state)
    assert not host.get(private(state)).json()["controller"]
    assert phone.get(remote(state)).status_code == 404
    assert send(phone, state, old).status_code == 404
    new = connect(host, phone, meeting)
    assert new["index"] == 0 and new["revision"] > state["revision"] + 1
    assert send(phone, state, old).status_code == 409
    assert send(phone, state, {**old, "expected": new["revision"]}).status_code == 409
    assert phone.get(remote(state)).json() == new
    assert host.post(private(state) + "/end", headers=HEADERS).status_code == 204
    assert phone.get(remote(state)).status_code == 404


def test_phone_replays_a_finished_clip_but_resumes_mid_clip_and_after_navigation(
    accounts, lesson, phone, monkeypatch
):
    host, _ = accounts
    timestamp = presentations.now()
    monkeypatch.setattr(presentations, "now", lambda: timestamp)
    meeting = start(host, lesson)
    state = connect(host, phone, meeting)

    def press(state, action):
        payload = command(state, action)
        response = send(phone, state, payload)
        assert response.status_code == 200, response.text
        assert send(phone, state, payload).json() == response.json()
        return response.json()

    state = press(state, "play")
    timestamp += timedelta(seconds=6)
    ended = apply(host, state, "finished", time=6)
    assert not ended["playing"] and ended["time"] == 6
    # A layer reveal and a new connection leave the same final frame visible.
    state = press(ended, "reveal")
    revoke(host, state)
    state = connect(host, phone, meeting)
    assert host.get(public(state)).json()["time"] == 6
    state = press(state, "play")
    frame = host.get(public(state)).json()
    assert frame["playing"] and frame["time"] == 0 and frame["layers"] == [BLUE]
    timestamp += timedelta(seconds=2.5)
    state = press(state, "pause")
    assert host.get(public(state)).json()["time"] == 2.5
    state = press(state, "play")
    assert host.get(public(state)).json()["time"] == 2.5
    state = press(state, "next")
    state = apply(host, state, "seek", time=7)
    state = press(state, "play")
    assert host.get(public(state)).json()["time"] == 7


def test_either_login_switch_or_logout_ends_control_even_on_return(accounts, lesson, phone):
    host, _ = accounts
    delegate(host, "admin")
    meeting = start(host, lesson)
    paired = connect(host, phone, meeting)
    assert choose(phone, "other").status_code == 200
    assert choose(phone, INITIAL_TEAM).status_code == 200
    assert phone.get(remote(meeting)).status_code == 404
    current = host.get(private(meeting)).json()
    assert not current["controller"] and current["revision"] == paired["revision"] + 1
    paired = connect(host, phone, meeting)
    assert phone.post("/auth/logout", headers=ORIGIN).status_code == 200
    login(phone)
    assert phone.get(remote(meeting)).status_code == 404
    current = host.get(private(meeting)).json()
    assert not current["controller"] and current["revision"] == paired["revision"] + 1
    connect(host, phone, meeting)
    assert choose(host, "other").status_code == choose(host, INITIAL_TEAM).status_code == 200
    assert phone.get(remote(meeting)).status_code == 404
    meeting = start(host, lesson)
    connect(host, phone, meeting)
    assert host.post("/auth/logout", headers=ORIGIN).status_code == 200
    login(host)
    assert phone.get(remote(meeting)).status_code == 404


def test_missing_source_never_revives_a_phone_or_an_unused_code(accounts, lesson, phone):
    host, _ = accounts
    active = start(host, lesson)
    pending = start(host, lesson)
    paired = connect(host, phone, active)
    token = issue(host, pending)
    media = config.MEDIA_ROOT / "first.webm"
    moved = media.rename(media.with_suffix(".missing"))
    assert phone.get(remote(active)).status_code == 404
    assert host.get(public(pending)).status_code == 404
    moved.rename(media)
    assert not host.get(private(active)).json()["controller"]
    assert send(phone, paired, command(paired, "play")).status_code == 404
    assert claim(phone, pending, token).status_code == 409
    assert host.post(private(active) + "/end", headers=HEADERS).status_code == 204


def test_expired_controller_can_be_replaced_and_cue_or_role_changes_end_control(
    accounts, lesson, phone
):
    host, sessions = accounts
    meeting = start(host, lesson)
    paired = connect(host, phone, meeting)
    with sessions.begin() as db:
        row = db.get(PresentationControl, meeting["id"])
        db.get(LoginSession, row.login_digest).idle_expires_at = presentations.now()
    assert phone.get(remote(meeting)).status_code == 401
    assert not host.get(private(meeting)).json()["controller"]
    login(phone)
    assert connect(host, phone, meeting)["revision"] > paired["revision"]
    assert (
        host.put(
            cue_path(lesson), json={**PREP, "prompt": "edited", "revision": 1}, headers=HEADERS
        ).status_code
        == 200
    )
    assert phone.get(remote(meeting)).status_code == 404
    meeting = start(host, lesson)
    paired = connect(host, phone, meeting)
    grant = delegate(host, "admin")
    assert host.delete(grant, headers=ORIGIN).status_code == 200
    assert phone.get(remote(meeting)).status_code == 404
    assert send(phone, paired, command(paired, "play")).status_code == 404
