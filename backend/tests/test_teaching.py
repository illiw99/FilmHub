"""Lessons reference existing media. They never own film order, copies or statistics."""

from uuid import uuid4

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_team_memberships import choose

from app import config, session_trash, worker
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit
from app.main import app
from app.models import Film, Game, TeachingBoard, TeachingItem

pytest_plugins = ("test_accounts",)
PATH = "/api/teaching"
HEADERS = {**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}


def item(source):
    return {"id": str(uuid4()), "source": source}


def board(*sources, kind="playlist", name="Tuesday"):
    return {
        "id": str(uuid4()),
        "name": name,
        "kind": kind,
        "revision": 0,
        "items": [item(source) for source in sources],
    }


def put(client, payload, headers=HEADERS):
    return client.put(PATH + "/" + payload["id"], json=payload, headers=headers)


def remove(client, payload, headers=HEADERS):
    return client.delete(
        PATH + "/" + payload["id"], params={"revision": payload["revision"]}, headers=headers
    )


def save(client, payload, headers=HEADERS):
    response = put(client, payload, headers)
    assert response.status_code == 200, response.text
    expected = {**payload, "revision": payload["revision"] + 1}
    assert response.json() == expected
    assert put(client, payload, headers).json() == expected
    return expected


def test_playlist_repeated_occurrences_keep_order_and_retry_safely(accounts):
    client, sessions = accounts
    seed(sessions)
    with sessions.begin() as db:
        db.add(Game(id="third", title="A third session"))
        db.flush()
        for index, key in enumerate(("third-one", "third-two"), 1):
            db.add(
                Film(
                    id=key,
                    game_id="third",
                    title="first",
                    filename=key + ".webm",
                    status="original",
                    position=index,
                    content_type="video/webm",
                    size_bytes=5,
                )
            )
            (config.MEDIA_ROOT / (key + ".webm")).write_bytes(b"video")
    login(client)
    initial = client.get("/api/films").json()
    files = {path.name: path.read_bytes() for path in config.MEDIA_ROOT.iterdir()}
    listing = client.get(PATH)
    assert listing.status_code == 200 and listing.json() == []
    assert "no-store" in listing.headers["Cache-Control"]
    creation = board("first", "second", "first", "else", "third-one", "third-two")
    lesson = save(client, creation)
    assert len({entry["id"] for entry in lesson["items"]}) == 6
    with TestClient(app) as member:
        login(member, "player")
        assert member.get(PATH).json() == [lesson]
        assert put(member, lesson).status_code == remove(member, lesson).status_code == 403
    changed = save(
        client, {**lesson, "name": "New lesson", "items": list(reversed(lesson["items"]))}
    )
    assert put(client, changed).json() == changed
    assert put(client, lesson).status_code == remove(client, lesson).status_code == 409
    assert client.get(PATH).json() == [changed]
    appended = save(
        client, {**changed, "items": [*changed["items"], item("second"), item("first")]}
    )
    assert client.get(PATH).json() == [appended]
    assert client.get("/api/films").json() == initial
    assert remove(client, appended).status_code == 204
    assert put(client, creation).status_code == 409
    assert client.get(PATH).json() == []
    assert client.get("/api/films").json() == initial
    assert {path.name: path.read_bytes() for path in config.MEDIA_ROOT.iterdir()} == files
    with sessions() as db:
        events = db.scalars(select(Audit).filter_by(target=lesson["id"])).all()
        assert sorted(event.action for event in events) == [
            "teaching.create",
            "teaching.delete",
            "teaching.update",
            "teaching.update",
        ]
        for event in events:
            assert event.actor == "admin" and event.team_id == INITIAL_TEAM
            assert event.organization_id == INITIAL_ORGANIZATION
            assert set(event.details) == {"kind", "revision", "item_count"}


def test_collections_share_sessions_but_removing_a_reference_does_not_remove_film(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    games = client.get("/api/games").json()
    films = client.get("/api/films").json()
    week = save(client, board("match", "stay", kind="collection", name="Week 3"))
    tournament = save(client, board("match", kind="collection", name="Finals"))
    assert client.get(PATH).json() == [tournament, week]
    assert put(client, {**week, "items": [*week["items"], item("match")]}).status_code == 422
    removed = save(client, {**week, "items": week["items"][1:]})
    assert put(client, {**removed, "items": week["items"]}).status_code == 409
    assert remove(client, removed).status_code == 204
    empty = save(client, {**tournament, "items": []})
    assert client.get(PATH).json() == [empty]
    assert client.get("/api/games").json() == games
    assert client.get("/api/films").json() == films
    assert client.get("/api/films/first/video").content == b"video"


def test_validate_all_parents_occurrences_and_bounds_before_writing(accounts):
    client, sessions = accounts
    seed(sessions)
    assert client.get(PATH).status_code == 401
    login(client)
    creation = board("first")
    entry = creation["items"][0]
    assert put(client, creation, ORIGIN).status_code == 409
    assert put(client, creation, {"X-Filmhub-Team": INITIAL_TEAM}).status_code == 403
    assert client.put(PATH + "/" + str(uuid4()), json=creation, headers=HEADERS).status_code == 422
    for fields in [
        {"id": "not-an-id"},
        {"team_id": INITIAL_TEAM},
        {"name": " "},
        {"name": "n" * 121},
        {"kind": "film"},
        {"revision": False},
        {"revision": -1},
        {"items": [item(None)]},
        {"items": [entry, entry]},
        {"items": [{**entry, "id": creation["id"]}]},
        {"items": [{**entry, "id": "bad-id"}]},
        {"items": [{**entry, "notes": "private"}]},
        {"items": [item("first") for _ in range(501)]},
    ]:
        assert put(client, {**creation, **fields}).status_code == 422, fields.keys()
    for invalid in [
        board("first", "other-film"),
        board("unknown"),
        board("match"),
        board("first", kind="collection"),
        board("other-game", kind="collection"),
    ]:
        assert put(client, invalid).status_code == 404
    assert client.get(PATH).json() == []
    lesson = save(client, creation)
    other = save(client, board("second", name="Other"))
    for change in [
        {"kind": "collection"},
        {"items": [{**entry, "source": "second"}]},
        {"items": [{**entry, "source": None}]},
        {"items": [item("second"), *other["items"]]},
    ]:
        assert put(client, {**lesson, **change}).status_code == 409
    assert sorted(client.get(PATH).json(), key=lambda value: value["name"]) == [other, lesson]
    assert remove(client, other).status_code == 204
    assert put(client, {**lesson, "items": other["items"]}).status_code == 409
    assert client.get(PATH).json() == [lesson]
    large = save(client, board(*(["second"] * 500), name="Full lesson"))
    assert len(large["items"]) == 500


def test_names_are_unique_per_kind_and_team_until_deleted(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    delegate(client, "admin")
    title = "Straße Café"
    variant = "STRASSE  CAFE\u0301"
    create = board(name=variant)
    lesson = save(client, board(name=title))
    lesson = save(client, {**lesson, "name": variant})
    assert put(client, board(name=title)).status_code == 409
    second = save(client, board(name="Other"))
    assert put(client, {**second, "name": title}).status_code == 409
    save(client, board(name=title, kind="collection"))
    assert remove(client, lesson).status_code == 204
    save(client, create)
    assert choose(client, "other").status_code == 200
    save(client, board(name=title), {**ORIGIN, "X-Filmhub-Team": "other"})


def test_current_team_permissions_and_scoped_staff_cannot_discover_lessons(accounts):
    manager, sessions = accounts
    seed(sessions)
    login(manager)
    delegate(manager, "admin")
    lesson = save(manager, board("first", "else"))
    with TestClient(app) as member:
        login(member, "player")
        assert member.get(PATH).json() == [lesson]
        for revision, mode in enumerate(("analyst", "upload")):
            grant(manager, mode, ["match"], revision)
            assert member.get(PATH).status_code == 403
            assert put(member, lesson).status_code == remove(member, lesson).status_code == 403
        grant(manager, "member", [], 2)
        assert member.get(PATH).json() == [lesson]
        assert (
            manager.patch(
                "/api/team/members/player", json={"role": "coach"}, headers=ORIGIN
            ).status_code
            == 200
        )
        lesson = save(member, {**lesson, "name": "Coach edit"})
        assert (
            manager.patch(
                "/api/team/members/player", json={"role": "player"}, headers=ORIGIN
            ).status_code
            == 200
        )
        assert put(member, lesson).status_code == remove(member, lesson).status_code == 403
        login(member, "ops")
        assert member.get(PATH).status_code == 403
    assert choose(manager, "other").status_code == 200
    headers = {**ORIGIN, "X-Filmhub-Team": "other"}
    assert manager.get(PATH).json() == []
    assert manager.get(PATH, headers=HEADERS).status_code == 409
    assert put(manager, lesson).status_code == remove(manager, lesson).status_code == 409
    assert (
        put(manager, lesson, headers).status_code
        == remove(manager, lesson, headers).status_code
        == 404
    )
    assert put(manager, board("first"), headers).status_code == 404
    collision = {**board("other-film"), "items": [{**lesson["items"][0], "source": "other-film"}]}
    assert put(manager, collision, headers).status_code == 409
    assert manager.get(PATH).json() == []
    assert choose(manager, INITIAL_TEAM).status_code == 200
    assert manager.get(PATH).json() == [lesson]


def test_unavailable_items_keep_identity_across_trash_restore_and_source_removal(
    accounts, monkeypatch
):
    client, sessions = accounts
    seed(sessions)
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    login(client)
    playlist = save(client, board("first", "second", "first", "else"))
    collection = save(client, board("match", "stay", kind="collection"))
    restore = trash(client)
    hidden, lesson = client.get(PATH).json()
    assert hidden["items"] == [{**collection["items"][0], "source": None}, collection["items"][1]]
    assert lesson["items"] == [{**entry, "source": None} for entry in playlist["items"][:3]] + [
        playlist["items"][3]
    ]
    assert put(client, playlist).status_code == 409
    assert put(client, board("first")).status_code == 404
    assert put(client, board("match", kind="collection")).status_code == 404
    # A coach can still reorder or remove empty slots but cannot assign a different play to them.
    changed = save(
        client, {**lesson, "items": [lesson["items"][2], lesson["items"][0], lesson["items"][3]]}
    )
    assert (
        put(client, {**changed, "items": [{**changed["items"][0], "source": "else"}]}).status_code
        == 409
    )
    assert client.post(RESTORE, json=restore, headers=ORIGIN).status_code == 200
    current, restored = client.get(PATH).json()
    assert current == collection
    assert restored["items"] == [playlist["items"][index] for index in (2, 0, 3)]
    assert client.delete("/api/films/first", headers=ORIGIN).status_code == 202
    assert client.get(PATH).json() == [collection, changed]
    assert worker.process_next(sessions)
    assert client.get(PATH).json() == [collection, changed]


def test_copy_move_move_back_and_merge_never_import_foreign_teaching_links(accounts):
    client, sessions = accounts
    seed(sessions)
    with sessions.begin() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    login(client)
    delegate(client, "admin")
    lesson = save(client, board("first", "else"))
    group = save(client, board("match", "stay", kind="collection"))
    assert client.post(TRANSFER, json=COPY, headers=ORIGIN).status_code == 200
    assert client.get(PATH).json() == [group, lesson]
    assert client.post(TRANSFER, json=MOVE, headers=ORIGIN).status_code == 200
    moved = client.get(PATH).json()
    for before, after in zip((group, lesson), moved):
        assert after["revision"] == before["revision"] + 1
        assert after["items"] == [{**before["items"][0], "source": None}, before["items"][1]]
    assert choose(client, "other").status_code == 200
    assert client.get(PATH).json() == []
    destination = save(client, board("other-film"), {**ORIGIN, "X-Filmhub-Team": "other"})
    assert (
        client.post(
            TRANSFER, json={**MOVE, "destination_team_id": INITIAL_TEAM}, headers=ORIGIN
        ).status_code
        == 200
    )
    assert choose(client, INITIAL_TEAM).status_code == 200
    assert client.get(PATH).json() == moved
    assert (
        client.post(
            "/admin/teams/" + INITIAL_TEAM + "/delete",
            json={"destination_team_id": "other"},
            headers=ORIGIN,
        ).status_code
        == 200
    )
    assert client.get(PATH).json() == [destination]
    with sessions() as db:
        assert db.get(TeachingBoard, lesson["id"]) is None
        assert db.get(TeachingItem, lesson["items"][0]["id"]) is None


@pytest.mark.parametrize("mode", ["development", "proxy"])
def test_non_account_modes_keep_coach_and_viewer_permissions(accounts, monkeypatch, mode):
    client, sessions = accounts
    seed(sessions)
    monkeypatch.setattr(config, "AUTH_MODE", mode)
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "test-key")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {**ORIGIN, "X-Filmhub-Proxy-Key": "test-key", "X-Filmhub-User": "coach"}
    lesson = save(client, board("first"), headers)
    assert client.get(PATH, headers=headers).json() == [lesson]
    if mode == "proxy":
        member = {**headers, "X-Filmhub-User": "player"}
        assert client.get(PATH, headers=member).json() == [lesson]
        assert remove(client, lesson, member).status_code == 403
    assert remove(client, lesson, headers).status_code == 204
