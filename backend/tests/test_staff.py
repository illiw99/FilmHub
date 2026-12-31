"""Scoped access is enforced on direct HTTP requests, independently of workspace menus."""

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed

from app import config, session_trash
from app.account_models import (
    INITIAL_ORGANIZATION,
    INITIAL_TEAM,
    Audit,
    Membership,
    StaffGame,
    Team,
)
from app.main import app
from app.models import Film, Game

pytest_plugins = ("test_accounts",)
ROOT = "/api/staff"
PLAYER = ROOT + "/player"
GAMES = "/api/games"
FILMS = "/api/films"
EXPORT = "/api/exports/check"


@pytest.fixture
def staff(accounts):
    manager, sessions = accounts
    seed(sessions)
    with sessions.begin() as db:
        db.add(
            Film(
                id="orphan",
                title="Ungrouped",
                filename="other.webm",
                content_type="video/webm",
                size_bytes=5,
                status="original",
            )
        )
    login(manager)
    assert manager.get(ROOT).status_code == 403  # Coach and maintainer alone do not suffice.
    delegate(manager, "admin")
    assert manager.get("/api/me").json()["role"] == "manager"
    with TestClient(app) as player:
        login(player, "player")
        yield manager, player, sessions


def grant(manager, mode, ids, revision=0):
    data = {"mode": mode, "game_ids": ids, "revision": revision}
    result = manager.put(PLAYER, json=data, headers=ORIGIN)
    assert result.status_code == 200, result.text
    assert result.json() == {
        "membership_id": "player",
        **data,
        "game_ids": sorted(ids),
        "revision": revision + 1,
    }
    assert manager.get(ROOT).json() == [result.json()]


def upload(client, game="match", content=b"video", **extra):
    return client.post(
        FILMS,
        data={"game_id": game, "title": "New", "skip_duplicates": "true", **extra},
        files={"video": ("upload.webm", content, "video/webm")},
        headers=ORIGIN,
    )


def check(client, *films):
    return client.post(EXPORT, json={"film_ids": list(films)}, headers=ORIGIN)


def test_manager_grants_validate_and_revoke_without_restoring_full_access(staff):
    manager, player, sessions = staff
    assert player.get(ROOT).status_code == 403
    assert player.get("/api/me").json()["staff_access"] is None
    original = {"membership_id": "player", "mode": "member", "game_ids": [], "revision": 0}
    assert manager.get(ROOT).json() == [original]
    payload = {"mode": "analyst", "game_ids": ["match"], "revision": 0}
    assert player.put(PLAYER, json=payload, headers=ORIGIN).status_code == 403
    assert manager.put(PLAYER, json=payload).status_code == 403
    assert (
        manager.put(PLAYER, json=payload, headers={**ORIGIN, "X-Filmhub-Team": "other"}).status_code
        == 409
    )
    for target in ["other", "admin", "unknown"]:
        assert manager.put(ROOT + "/" + target, json=payload, headers=ORIGIN).status_code == 404
    for changes, status in [
        ({"mode": "coach"}, 422),
        ({"mode": "member"}, 422),
        ({"game_ids": ["match", "match"]}, 422),
        ({"game_ids": ["match", "other-game"]}, 404),
        ({"game_ids": [""]}, 422),
        ({"revision": False}, 422),
        ({"team_id": "other"}, 422),
    ]:
        result = manager.put(PLAYER, json={**payload, **changes}, headers=ORIGIN)
        assert result.status_code == status, changes
    assert manager.get(ROOT).json() == [original]
    grant(manager, "analyst", ["match"])
    assert manager.put(PLAYER, json=payload, headers=ORIGIN).status_code == 409
    unchanged = manager.put(PLAYER, json={**payload, "revision": 1}, headers=ORIGIN)
    assert unchanged.json()["revision"] == 1
    assert player.get("/api/me").json()["staff_access"] == {**payload, "revision": 1}
    with sessions() as db:
        event = db.scalars(select(Audit).filter_by(action="membership.staff")).one()
        assert event.actor == "admin" and event.target == "player"
        assert event.organization_id == INITIAL_ORGANIZATION and event.team_id == INITIAL_TEAM
    grant(manager, "analyst", [], 1)
    assert player.get(FILMS).json() == player.get(GAMES).json() == []
    assert player.get(FILMS + "/first/video").status_code == 404
    assert player.patch(FILMS + "/first", json={"down": 3}, headers=ORIGIN).status_code == 404
    assert check(player, "first").status_code == 404
    grant(manager, "member", [], 2)
    assert player.get("/api/me").json()["staff_access"] is None
    assert not player.get("/api/me").json()["can_edit_stats"]
    assert {f["id"] for f in player.get(FILMS).json()} == {"first", "second", "else", "orphan"}
    assert check(player, "first", "else", "orphan").status_code == 204
    assert check(player, "other-film").status_code == 404


def test_upload_receipts_order_and_duplicate_recovery_without_film_access(staff):
    manager, player, sessions = staff
    with sessions.begin() as db:
        db.get(Team, INITIAL_TEAM).members_can_edit_stats = True
    grant(manager, "upload", ["match"])
    me = player.get("/api/me").json()
    assert me["role"] == "player" and not me["can_edit_stats"]
    assert me["staff_access"] == {"mode": "upload", "game_ids": ["match"], "revision": 1}
    assert player.get(GAMES).json() == [{"id": "match", "title": "Team film", "played_on": None}]
    for path in [
        FILMS,
        ROOT,
        "/api/playbook",
        "/api/playbook-options",
        "/api/fields",
        "/api/templates",
        "/api/filter-presets",
        "/api/team/members",
        *[FILMS + "/first/" + suffix for suffix in ["video", "drawings", "comments", "clips"]],
    ]:
        assert player.get(path).status_code == 403, path
    assert check(player, "first").status_code == 403
    assert (
        player.patch(FILMS + "/first", json={"tags": ["test"]}, headers=ORIGIN).status_code == 403
    )
    assert player.post("/api/pcloud/import", json={}, headers=ORIGIN).status_code == 403
    files = set(config.MEDIA_ROOT.iterdir())
    assert upload(player, "").status_code == 403
    for game in ["other-game", "stay", "missing"]:
        assert upload(player, game).status_code == 404
    for extra in [{"notes": "notes"}, {"tags": "private"}, {"opponent": "Away"}]:
        assert upload(player, **extra).status_code == 403
    response = upload(player)
    assert response.status_code == 200 and response.json() == {
        "game_id": "match",
        "duplicate": True,
    }
    assert set(config.MEDIA_ROOT.iterdir()) == files
    for skip, duplicate in [(True, False), (True, True), (False, False)]:
        response = upload(player, content=b"fresh", skip_duplicates=skip)
        assert response.status_code == (200 if duplicate else 201), response.text
        assert response.json() == {"game_id": "match", "duplicate": duplicate}
    new = [f for f in manager.get(FILMS).json() if f["title"] == "New"]
    assert len(new) == 2 and [f["position"] for f in new] == [3, 4]
    assert len(set(config.MEDIA_ROOT.iterdir()) - files) == 2
    grant(manager, "upload", [], 1)
    assert player.get(GAMES).json() == []
    assert upload(player).status_code == 404
    grant(manager, "member", [], 2)
    assert player.get("/api/me").json()["can_edit_stats"]
    assert upload(player).status_code == 403


def test_analyst_scoped_stats_and_all_child_and_export_routes(staff):
    manager, player, sessions = staff
    grant(manager, "analyst", ["match"])
    assert player.get("/api/me").json()["can_edit_stats"]
    assert [g["id"] for g in player.get(GAMES).json()] == ["match"]
    assert [f["id"] for f in player.get(FILMS).json()] == ["first", "second"]
    for path in ["/api/playbook", "/api/playbook-options", "/api/templates", "/api/fields"]:
        assert player.get(path).status_code == 200
    assert player.get("/api/filter-presets").status_code == 403
    path = FILMS + "/first"
    for child in ["comments", "video", "drawings", "clips"]:
        assert player.get(path + "/" + child).status_code == 200
        for denied in ["else", "orphan", "other-film"]:
            assert player.get(f"{FILMS}/{denied}/{child}").status_code == 404
    assert not player.get(path + "/comments").json()[0]["can_delete"]
    assert player.get(path + "/video", headers={"Range": "bytes=1-2"}).content == b"id"
    assert (
        player.post(path + "/comments", json={"body": "Denied"}, headers=ORIGIN).status_code == 403
    )
    assert player.delete(path + "/comments/note", headers=ORIGIN).status_code == 403
    assert player.delete(path + "/drawings/scene?revision=2", headers=ORIGIN).status_code == 403
    assert player.delete(path + "/clips/cut", headers=ORIGIN).status_code == 403
    assert player.delete(path, headers=ORIGIN).status_code == 403
    assert player.post(GAMES, json={"title": "New"}, headers=ORIGIN).status_code == 403
    assert player.put("/api/templates", json={"revision": 0}, headers=ORIGIN).status_code == 403
    assert player.post("/api/pcloud/resolve", json={}, headers=ORIGIN).status_code == 403
    assert upload(player).status_code == 403
    assert (
        player.patch(path, json={"title": "Renamed", "down": 3}, headers=ORIGIN).status_code == 403
    )
    assert player.patch(FILMS + "/else", json={"down": 3}, headers=ORIGIN).status_code == 404
    update = player.patch(path, json={"down": 4, "tags": ["Reviewed"]}, headers=ORIGIN)
    assert update.status_code == 200, update.text
    assert update.json()["down"] == 4 and update.json()["title"] == "first"
    assert check(player, "first", "second", "first").status_code == 204
    for denied in ["else", "orphan", "other-film", "missing"]:
        assert check(player, "first", denied).status_code == 404
    assert check(player).status_code == 422
    with sessions() as db:
        assert db.get(Film, "else").down == 2
        assert db.get(Film, "first").tags == ["Reviewed"]
    grant(manager, "analyst", ["stay"], 1)
    assert player.get(path + "/video").status_code == 404
    assert check(player, "first").status_code == 404
    assert [f["id"] for f in player.get(FILMS).json()] == ["else"]


def test_export_requires_every_selected_session_including_empty_columns(staff):
    manager, player, sessions = staff
    with sessions.begin() as db:
        db.add(Game(id="empty", title="Empty session"))
    grant(manager, "analyst", ["match", "empty"])
    for body, status in [
        ({}, 422),
        ({"film_ids": [], "game_ids": []}, 422),
        ({"film_ids": [], "game_ids": ["empty"]}, 204),
        ({"game_ids": ["empty", "match"]}, 204),
        ({"film_ids": ["first"], "game_ids": ["empty", "stay"]}, 404),
        ({"film_ids": ["else"], "game_ids": ["empty", "match"]}, 404),
        ({"game_ids": ["other-game"]}, 404),
    ]:
        assert player.post(EXPORT, json=body, headers=ORIGIN).status_code == status, body


def test_archived_moved_and_copied_sessions_never_carry_or_revive_grants(staff, monkeypatch):
    from test_session_trash import CLOCK, RESTORE, trash

    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    manager, player, sessions = staff
    grant(manager, "analyst", ["match", "stay"])
    confirmation = trash(manager)
    assert player.get("/api/me").json()["staff_access"]["game_ids"] == ["stay"]
    assert check(player, "first").status_code == 404
    assert (
        manager.put(
            PLAYER, json={"mode": "analyst", "game_ids": ["match"], "revision": 2}, headers=ORIGIN
        ).status_code
        == 404
    )
    assert manager.post(RESTORE, json=confirmation, headers=ORIGIN).status_code == 200
    assert player.get(FILMS + "/first/video").status_code == 404
    grant(manager, "analyst", ["match"], 2)
    assert manager.post(TRANSFER, json=COPY, headers=ORIGIN).status_code == 200
    assert player.get("/api/me").json()["staff_access"]["game_ids"] == ["match"]
    assert manager.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 200
    assert player.get("/api/me").json()["staff_access"] == {
        "mode": "analyst",
        "revision": 4,
        "game_ids": [],
    }
    assert player.get(FILMS).json() == []
    with sessions() as db:
        assert not db.scalar(select(StaffGame))


def test_membership_team_selection_role_change_and_revocation(staff):
    manager, player, sessions = staff
    grant(manager, "analyst", ["match"])
    team = f"/admin/teams/{INITIAL_TEAM}"
    role = team + "/memberships/player"
    assert (
        manager.post(
            "/admin/teams/other/members/player", headers=ORIGIN, json={"role": "player"}
        ).status_code
        == 201
    )
    switch = "/api/me/active-team"
    assert (
        player.put(switch, json={"team_id": "other"}, headers=ORIGIN).json()["staff_access"] is None
    )
    assert player.get(FILMS, headers={"X-Filmhub-Team": INITIAL_TEAM}).status_code == 409
    assert [f["id"] for f in player.get(FILMS).json()] == ["other-film"]
    assert player.put(switch, json={"team_id": INITIAL_TEAM}, headers=ORIGIN).json()[
        "staff_access"
    ]["game_ids"] == ["match"]
    assert manager.patch(role, json={"role": "coach"}, headers=ORIGIN).status_code == 200
    assert manager.get(ROOT).json() == []
    assert player.get("/api/me").json()["staff_access"] is None
    assert manager.patch(role, json={"role": "player"}, headers=ORIGIN).status_code == 200
    assert player.get(FILMS).json() == []
    assert manager.get(ROOT).json()[0]["revision"] == 3
    grant(manager, "upload", ["match"], 3)
    assert manager.delete(role, headers=ORIGIN).status_code == 200
    assert manager.get(ROOT).json() == []
    assert player.get(GAMES, headers={"X-Filmhub-Team": INITIAL_TEAM}).status_code == 409
    assert (
        manager.post(team + "/members/player", json={"role": "player"}, headers=ORIGIN).status_code
        == 201
    )
    fresh = manager.get(ROOT).json()[0]
    assert fresh["membership_id"] != "player" and fresh["mode"] == "member"
    assert (
        manager.put(
            PLAYER, json={"mode": "upload", "game_ids": ["match"], "revision": 4}, headers=ORIGIN
        ).status_code
        == 404
    )
    with sessions() as db:
        assert not db.scalar(select(StaffGame))


def test_team_trash_and_merge_keep_restricted_member_locked_out(staff):
    manager, player, sessions = staff
    grant(manager, "upload", ["match"])
    team = f"/api/organizations/{INITIAL_ORGANIZATION}/teams/{INITIAL_TEAM}"
    assert manager.post(team + "/trash", headers=ORIGIN).status_code == 200
    assert player.get(GAMES).status_code == 403
    assert manager.post(team + "/restore", headers=ORIGIN).status_code == 200
    assert player.get(GAMES).json() == []
    assert (
        manager.put(
            "/api/me/active-team", json={"team_id": INITIAL_TEAM}, headers=ORIGIN
        ).status_code
        == 200
    )
    grant(manager, "analyst", ["match"], 2)
    assert (
        manager.post(
            f"/admin/teams/{INITIAL_TEAM}/delete",
            json={"destination_team_id": "other"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert player.get("/api/me").json()["staff_access"] == {
        "mode": "analyst",
        "game_ids": [],
        "revision": 4,
    }
    assert player.get(FILMS).json() == []
    with sessions() as db:
        assert db.get(Membership, "player").team_id == "other"
        assert not db.scalar(select(StaffGame))
