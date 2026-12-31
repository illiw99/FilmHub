"""One session, explicit field-by-field snapshots and all-or-nothing imports."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_play_fields import create_field
from test_roster import entry, films, patch, save
from test_session_transfers import seed
from test_teaching import HEADERS
from test_templates import freeze, save as setup
from test_staff import grant

from app import config
from app.account_models import Audit
from app.main import app
from app.models import Film

pytest_plugins = ("test_accounts",)
PATH = "/api/games/match/breakdown"


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return client


def row(film_id, changes, expected):
    return {"film_id": film_id, "changes": changes, "expected": expected}


def submit(client, *rows, commit=False, headers=HEADERS, path=PATH, **settings):
    return client.post(path, headers=headers, json={"commit": commit, "rows": rows, **settings})


def test_preview_projects_rows_without_saving_and_exact_retries_write_once(accounts, coach):
    _, sessions = accounts
    before = films(coach)
    change = row(
        "first",
        {"formation": "Trips", "scout": {"motion": "Jet"}},
        {"formation": "Spread", "scout": {"motion": ""}},
    )
    projected = {**before["first"], "formation": "Trips", "scout": {"unit": "O", "motion": "Jet"}}
    response = submit(coach, change)
    assert response.status_code == 200, response.text
    assert response.json() == {"films": [projected], "errors": []}
    assert films(coach) == before
    with sessions() as db:
        assert not db.scalars(select(Audit).filter_by(action="film.metadata.update")).all()
    for _ in range(2):
        result = submit(coach, change, commit=True)
        assert result.status_code == 200 and result.json() == response.json()
    assert films(coach) == {**before, "first": projected}
    with sessions() as db:
        audit = db.scalars(select(Audit).filter_by(action="film.metadata.update")).one()
        assert set(audit.details["changes"]) == {"formation", "scout.motion"}


def error(response, detail):
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["films"] == []
    assert [item["detail"] for item in data["errors"]] == [detail]


def test_batch_reports_all_bad_rows_without_partial_updates_or_foreign_sources(coach):
    before = films(coach)
    change = row("first", {"formation": "Trips"}, {"formation": "Spread"})
    invalid = row("second", {"down": True}, {"down": 2})
    for commit in (False, True):
        for bad in [
            invalid,
            row("second", {}, {}),
            row("second", {"down": 2}, {"distance": 2}),
            row("second", {"scout": {}}, {"scout": {}}),
            row("second", {"scout": {"side": "Center"}}, {"scout": {"side": ""}}),
            row("second", {"scout": {"motion": "Jet"}}, {"scout": {"unit": "O"}}),
            row("second", {"comment": "bad\0value"}, {"comment": ""}),
            row(
                "second",
                {"custom_fields": {str(uuid4()): 1}},
                {"custom_fields": {str(uuid4()): None}},
            ),
            row("second", {"title": "Change"}, {"title": "second"}),
            row("second", {"tags": []}, {"tags": ["review"]}),
            row("second", {"player_links": {}}, {"player_links": {}}),
        ]:
            error(submit(coach, change, bad, commit=commit), "Invalid breakdown fields.")
        response = submit(
            coach,
            change,
            invalid,
            row("other-film", {"formation": "Trips"}, {"formation": ""}),
            row("else", {"formation": "Trips"}, {"formation": "Spread"}),
            row("unknown", {"formation": "Trips"}, {"formation": ""}),
            commit=commit,
        )
        assert response.json() == {
            "films": [],
            "errors": [
                {"film_id": "second", "detail": "Invalid breakdown fields."},
                *[
                    {"film_id": key, "detail": "Play unavailable in this session."}
                    for key in ("other-film", "else", "unknown")
                ],
            ],
        }
        assert films(coach) == before
    duplicate = submit(coach, change, change, commit=True)
    assert duplicate.status_code == 422 and "Trips" not in duplicate.text
    assert submit(coach, commit=True).status_code == 422
    assert submit(coach, change, commit="yes").status_code == 422
    assert submit(coach, *[row(str(i), {}, {}) for i in range(251)]).status_code == 422
    assert submit(coach, change, commit=True, headers=ORIGIN).status_code == 409
    assert (
        submit(
            coach, change, commit=True, headers={**HEADERS, "X-Filmhub-Team": "other"}
        ).status_code
        == 409
    )
    assert (
        submit(coach, change, headers={"X-Filmhub-Team": HEADERS["X-Filmhub-Team"]}).status_code
        == 403
    )
    assert submit(coach, change, path="/api/games/other-game/breakdown").status_code == 404
    assert films(coach) == before


def test_import_rechecks_previous_values_links_and_outcome_before_committing(coach):
    for film in ("first", "second"):
        assert patch(coach, film, title="Repeated title").status_code == 200
    a = row("first", {"formation": "Trips"}, {"formation": "Spread"})
    b = row("second", {"scout": {"receiver": "New"}}, {"scout": {"receiver": ""}})
    assert not submit(coach, b, a).json()["errors"]
    assert patch(coach, "first", formation="Bunch").status_code == 200
    error(submit(coach, b, a, commit=True), "Play changed. Preview again.")
    assert "receiver" not in films(coach)["second"]["scout"]
    player = save(coach, entry())
    assert (
        patch(coach, scout={"receiver": "#12"}, player_links={"receiver": player["id"]}).status_code
        == 200
    )
    linked = row("first", {"scout": {"receiver": "New"}}, {"scout": {"receiver": "#12"}})
    error(submit(coach, b, linked, commit=True), "Linked participant. Edit in Play data.")
    outcome = row("first", {"result": "Run"}, {"result": ""})
    error(submit(coach, b, outcome, commit=True), "Pass outcome exists. Edit in Play data.")
    before = films(coach)
    assert "receiver" not in before["second"]["scout"]
    a = row("first", {"formation": "Trips"}, {"formation": "Bunch"})
    response = submit(coach, b, a, commit=True)
    assert [f["id"] for f in response.json()["films"]] == ["second", "first"]
    changed = films(coach)
    assert changed["first"] == {**before["first"], "formation": "Trips"}
    assert changed["second"]["player_links"] == {}
    assert changed["second"]["scout"]["receiver"] == "New"
    assert (config.MEDIA_ROOT / "first.webm").read_bytes() == b"video"


def test_copy_only_blank_fields_to_the_next_play_and_recheck_order(accounts, coach):
    _, sessions = accounts
    assert patch(coach, "first", scout={"motion": "Jet"}).status_code == 200
    assert patch(coach, "second", formation="").status_code == 200
    change = row("second", {"formation": "Spread"}, {"formation": ""})
    original = films(coach)
    assert submit(coach, change, copy_from="first").json()["films"] == [
        {**original["second"], "formation": "Spread"}
    ]
    assert films(coach) == original
    assert patch(coach, "first", formation="Trips").status_code == 200
    error(
        submit(coach, change, copy_from="first", commit=True),
        "Source play changed. Check the selection.",
    )
    assert patch(coach, "first", formation="Spread").status_code == 200
    assert (
        coach.post(
            "/api/plays/order",
            json={"game_id": "match", "film_ids": ["second", "first"]},
            headers=HEADERS,
        ).status_code
        == 200
    )
    error(
        submit(coach, change, copy_from="first", commit=True), "These plays are no longer adjacent."
    )
    assert (
        coach.post(
            "/api/plays/order",
            json={"game_id": "match", "film_ids": ["first", "second"]},
            headers=HEADERS,
        ).status_code
        == 200
    )
    for other in ("second", "unknown", "else", "other-film"):
        error(
            submit(coach, change, copy_from=other, commit=True),
            "These plays are no longer adjacent.",
        )
    assert patch(coach, "second", formation="Bunch").status_code == 200
    overwrite = row("second", {"formation": "Spread"}, {"formation": "Bunch"})
    error(
        submit(coach, overwrite, copy_from="first", commit=True), "The next play already has data."
    )
    assert films(coach)["second"]["formation"] == "Bunch"
    assert patch(coach, "second", formation="").status_code == 200
    for _ in range(2):
        result = submit(coach, change, copy_from="first", commit=True)
        assert result.json()["films"] == [{**original["second"], "formation": "Spread"}]
    with sessions.begin() as db:
        db.get(Film, "first").status = "deleting"
    error(
        submit(coach, change, copy_from="first", commit=True), "These plays are no longer adjacent."
    )


def test_typed_copy_import_false_zero_and_recheck_retirement_and_template(coach):
    drill = create_field(coach)
    choice = drill["options"][0]["id"]
    number = create_field(coach, label="Tempo", kind="number", options=[])["id"]
    checkbox = create_field(coach, label="Won", kind="checkbox", options=[])["id"]
    setup(coach, 0, football=False)
    typed = {number: 0, checkbox: False, drill["id"]: choice}
    unset = {field: None for field in typed}

    def custom(play, values, expected):
        return row(play, {"custom_fields": values}, {"custom_fields": expected})

    a = custom("first", typed, unset)
    b = custom("second", typed, unset)
    error(
        submit(coach, row("first", {"down": 3}, {"down": 2}), commit=True),
        "Invalid breakdown fields.",
    )
    assert not submit(coach, a, commit=True).json()["errors"]
    projected = submit(coach, b, copy_from="first").json()["films"][0]["custom_fields"]
    assert projected[checkbox] is False and type(projected[number]) is int
    # A template can change while the import preview is open.
    freeze(
        coach,
        1,
        "2026",
        football=False,
        fields={drill["id"]: {"options": {choice: {"retired": True}}}},
    )
    error(submit(coach, b, copy_from="first", commit=True), "Invalid breakdown fields.")
    assert films(coach)["second"]["custom_fields"] == {}
    basic = custom("second", {number: 0, checkbox: False}, {number: None, checkbox: None})
    assert not submit(coach, basic, copy_from="first", commit=True).json()["errors"]
    assert patch(coach, "first", custom_fields={number: -0.75, checkbox: True}).status_code == 200
    for key, now, after in ((number, 0, -0.75), (checkbox, False, True)):
        overwrite = custom("second", {key: after}, {key: now})
        error(
            submit(coach, overwrite, copy_from="first", commit=True),
            "The next play already has data.",
        )
        error(
            submit(coach, custom("second", {key: after}, {key: None}), commit=True),
            "Play changed. Preview again.",
        )
        error(
            submit(
                coach,
                custom("second", {key: after}, {key: False if key == number else 0}),
                commit=True,
            ),
            "Invalid breakdown fields.",
        )
    changed = submit(
        coach,
        custom("second", {number: -0.75, checkbox: True}, {number: 0, checkbox: False}),
        commit=True,
    )
    assert changed.json()["films"][0]["custom_fields"] == {number: -0.75, checkbox: True}


def test_only_permitted_roles_and_assigned_sessions_can_preview_or_commit(coach, monkeypatch):
    edit = row("first", {"formation": "Trips"}, {"formation": "Spread"})
    delegate(coach, "admin")
    with TestClient(app) as visitor:
        assert submit(visitor, edit).status_code == 401
        login(visitor, "player")
        assert submit(visitor, edit).status_code == 403
        assert submit(visitor, edit, commit=True).status_code == 403
        grant(coach, "upload", ["match"])
        assert submit(visitor, edit).status_code == 403
        grant(coach, "analyst", ["match"], 1)
        assert submit(visitor, edit, path="/api/games/stay/breakdown").status_code == 404
        assert submit(visitor, edit).json()["errors"] == []
        grant(coach, "analyst", [], 2)
        assert submit(visitor, edit, commit=True).status_code == 404
        grant(coach, "analyst", ["match"], 3)
        assert submit(visitor, edit, commit=True).json()["films"][0]["formation"] == "Trips"
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    assert submit(coach, edit, headers={}).json()["errors"] == []
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "testing")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {"X-Filmhub-Proxy-Key": "testing", "X-Filmhub-User": "coach"}
    assert submit(coach, edit, headers=headers).json()["errors"] == []
    assert submit(coach, edit, headers={**headers, "X-Filmhub-User": "member"}).status_code == 403


def test_audit_failure_on_second_row_rolls_back_the_whole_import(accounts, coach, monkeypatch):
    from app import film_metadata

    _, sessions = accounts
    before = films(coach)
    original = film_metadata.audit
    calls = []

    def interrupt(db, actor, action, play, *args, **kwargs):
        original(db, actor, action, play, *args, **kwargs)
        calls.append(play)
        if len(calls) == 2:
            raise RuntimeError("Audit storage failed")

    monkeypatch.setattr(film_metadata, "audit", interrupt)
    changes = [row(key, {"comment": "New"}, {"comment": ""}) for key in ("first", "second")]
    with pytest.raises(RuntimeError, match="Audit storage failed"):
        submit(coach, *changes, commit=True)
    assert calls == ["first", "second"]
    assert films(coach) == before
    with sessions() as db:
        assert not db.scalars(select(Audit).filter_by(action="film.metadata.update")).all()


def test_locked_import_refreshes_a_previously_loaded_play(accounts, coach):
    from app.db import get_db

    _, sessions = accounts
    change = row("first", {"formation": "Trips"}, {"formation": "Spread"})
    with sessions() as cached:
        previous = cached.get(Film, "first")
        assert previous.formation == "Spread"
        with sessions.begin() as writer:
            writer.get(Film, "first").formation = "Bunch"

        def reuse():
            yield cached

        override = app.dependency_overrides[get_db]
        app.dependency_overrides[get_db] = reuse
        try:
            error(submit(coach, change, commit=True), "Play changed. Preview again.")
        finally:
            app.dependency_overrides[get_db] = override
    assert films(coach)["first"]["formation"] == "Bunch"
