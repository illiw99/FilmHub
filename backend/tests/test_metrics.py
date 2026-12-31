"""Metric samples are explicit sets of visible plays in their session's order."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_play_fields import create_field, typed_columns
from test_roster import films, patch
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_teaching import HEADERS
from test_templates import RALLIES, freeze, save

from app import config, session_trash
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit
from app.main import app
from app.models import Film, TeamMetric

pytest_plugins = ("test_accounts",)
ROOT = "/api/metrics"
EMPTY = {"numerator": [], "denominator": [], "missing": []}


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    login(client)
    return client


def rule(field, op, value=None):
    return {"field": field, "op": op, "value": value}


def metric(**changes):
    return {
        "id": str(uuid4()),
        "revision": 0,
        "name": "Short yardage",
        "qualify": [rule("unit", "eq", "O")],
        "count": [rule("distance", "lt", 8)],
        **changes,
    }


def put(client, data, headers=HEADERS):
    return client.put(ROOT + "/" + data["id"], json=data, headers=headers)


def remove(client, data, headers=HEADERS):
    return client.delete(
        ROOT + "/" + data["id"], params={"revision": data["revision"]}, headers=headers
    )


def evaluate(client, data, *ids, game="match", headers=HEADERS):
    return client.post(
        f"/api/games/{game}/metrics/evaluate",
        headers=headers,
        json={"film_ids": list(ids), "qualify": data["qualify"], "count": data["count"]},
    )


def test_explicit_scope_keeps_play_order_zero_selection_and_rejects_mixed_sources(coach):
    data = metric()
    assert coach.get(ROOT).json() == []
    assert evaluate(coach, data).json() == EMPTY
    for selected in (["first"], ["second"], ["first", "second"]):
        response = evaluate(coach, data, *reversed(selected))
        assert response.status_code == 200, response.text
        assert response.json() == {"numerator": selected, "denominator": selected, "missing": []}
    assert evaluate(coach, data, "first", "first").status_code == 422
    for foreign in ("unknown", "else", "other-film"):
        assert evaluate(coach, data, "first", foreign).status_code == 404
    assert evaluate(coach, data, game="other-game").status_code == 404


def test_observation_snapshot_detects_concurrent_changes_and_reordering(coach):
    fields = typed_columns(coach)
    number, flag = fields["number"], fields["checkbox"]
    assert patch(coach, custom_fields={number: 0, flag: False}).is_success
    data = {
        "qualify": [rule("unit", "eq", "O")],
        "count": [
            rule("formation", "set"),
            rule("custom:" + number, "gt", -0.5),
            rule("custom:" + flag, "eq", False),
        ],
        "film_ids": ["first", "second"],
        "expected": [["O", "Spread", 0, False], ["O", "Spread", None, None]],
    }

    def check(**updates):
        return coach.post(
            "/api/games/match/metrics/evaluate", headers=HEADERS, json={**data, **updates}
        )

    result = {"numerator": ["first"], "denominator": ["first"], "missing": ["second"]}
    assert check().json() == result
    assert check(film_ids=[], expected=[]).json() == EMPTY
    # Neither a field outside the rules nor a play outside the sample invalidates a calculation.
    assert patch(coach, comment="New note").is_success
    assert check().json() == result
    for wrong in (["O", "Spread", False, False], ["O", "Spread", 0, 0], ["O", "Spread", 0, None]):
        assert check(expected=[wrong, data["expected"][1]]).status_code == 409
    assert check(expected=[]).status_code == 422
    assert check(expected=[["private"], ["second"]]).status_code == 422
    assert "private" not in check(expected=[["private"], ["second"]]).text
    assert check(film_ids=["first", "other-film"]).status_code == 404
    assert patch(coach, "second", formation="Trips").is_success
    stale = check()
    assert stale.status_code == 409 and "Trips" not in stale.text
    assert check(film_ids=["first"], expected=data["expected"][:1]).is_success
    data["expected"][1][1] = "Trips"
    assert check().json() == result
    assert coach.post(
        "/api/plays/order",
        json={"game_id": "match", "film_ids": ["second", "first"]},
        headers=HEADERS,
    ).is_success
    assert check().status_code == 409
    assert check(film_ids=["second", "first"], expected=data["expected"][::-1]).json() == result
    assert check(expected=[["a" * 4000] * 12] * 100).status_code == 413


def test_missing_observations_and_false_conditions_are_distinct(coach):
    assert patch(coach, down=0, distance=0, formation="Trips", offense_call="Fly").is_success
    before = films(coach)
    sample = ["first", "second"]

    def check(count, qualify=(), *, numerator=(), denominator=(), missing=()):
        data = metric(qualify=list(qualify), count=count)
        result = evaluate(coach, data, *sample)
        assert result.json() == {
            "numerator": list(numerator),
            "denominator": list(denominator),
            "missing": list(missing),
        }

    unknown = rule("receiver", "ne", "#12")
    trips = rule("formation", "eq", "Trips")
    check([rule("distance", "set"), rule("down", "eq", 0)], numerator=["first"], denominator=sample)
    check([rule("distance", "gt", 0)], numerator=["second"], denominator=sample)
    check([rule("offense_call", "eq", "fly")], denominator=["first"], missing=["second"])
    check([rule("offense_call", "unset")], numerator=["second"], denominator=sample)
    check([unknown], [trips], missing=["first"])
    check([trips], [unknown], missing=sample)
    for conditions in ([unknown, trips], [trips, unknown]):
        check(conditions, denominator=["second"], missing=["first"])
        check([rule("distance", "gt", 0)], conditions, missing=["first"])
    check([trips], [rule("formation", "eq", "Bunch")])
    assert films(coach) == before


def test_nonfootball_won_among_serves_uses_stable_ids_and_frozen_seasons(coach):
    save(coach, 0, football=False, terms=RALLIES)
    drill = create_field(coach)
    outcome = create_field(coach, label="Outcome", options=["Won", "Lost"])
    serve, receive = (option["id"] for option in drill["options"])
    won, lost = (option["id"] for option in outcome["options"])
    game = coach.post("/api/games", json={"title": "Rallies"}, headers=HEADERS).json()["id"]
    ids = []
    for i, (action, result) in enumerate([(serve, won), (receive, lost), (serve, lost)]):
        uploaded = coach.post(
            "/api/films",
            headers=HEADERS,
            data={"title": "Same", "game_id": game},
            files={"video": ("rally.webm", f"video-{i}".encode(), "video/webm")},
        )
        assert uploaded.status_code == 201
        ids.append(uploaded.json()["id"])
        values = {drill["id"]: action, outcome["id"]: result}
        assert patch(coach, ids[-1], custom_fields=values).json()["custom_fields"] == values
    data = metric(
        name="Won among serves",
        qualify=[rule("custom:" + drill["id"], "eq", serve)],
        count=[rule("custom:" + outcome["id"], "eq", won)],
    )
    saved = put(coach, data)
    assert saved.json() == {**data, "revision": 1}
    expected = {"denominator": ids[::2], "numerator": ids[:1], "missing": []}
    assert evaluate(coach, data, *ids, game=game).json() == expected
    assert put(coach, metric()).status_code == 422
    assert evaluate(coach, metric(), game=game).status_code == 422
    assert evaluate(coach, {**data, "count": [rule("comment", "unset")]}, game=game).is_success
    fields = {drill["id"]: {"de": "Übung", "options": {serve: {"retired": True}}}}
    save(coach, 1, football=False, fields=fields)
    assert evaluate(coach, data, *ids, game=game).json() == expected
    assert put(coach, {**saved.json(), "name": "Won on serve"}).is_success
    freeze(coach, 2, "2026", football=True)
    assert put(coach, metric()).is_success
    assert evaluate(coach, metric(), "first").json()["numerator"] == ["first"]
    assert evaluate(coach, metric(), game=game).status_code == 422
    assert patch(coach, ids[2], custom_fields={outcome["id"]: None}).is_success
    assert evaluate(coach, data, *ids, game=game).json() == {
        **expected,
        "denominator": ids[:1],
        "missing": ids[2:],
    }


def test_typed_values_preserve_zero_false_and_empty(coach):
    columns = typed_columns(coach)
    zero, flag, setter, text = (
        "custom:" + columns[k] for k in ("number", "checkbox", "participant", "text")
    )
    values = {
        columns[key]: value
        for key, value in {
            "number": 0,
            "checkbox": False,
            "participant": "#12",
            "text": "Höhe",
        }.items()
    }
    assert patch(coach, custom_fields=values).is_success
    data = metric(
        qualify=[rule(zero, "set"), rule(flag, "set")],
        count=[
            rule(zero, "eq", 0),
            rule(zero, "gt", -0.5),
            rule(flag, "eq", False),
            rule(setter, "eq", "#12"),
            rule(text, "ne", "Other"),
        ],
    )
    assert put(coach, data).is_success
    saved = coach.get(ROOT).json()[0]
    assert type(saved["count"][0]["value"]) is int
    assert saved["count"][2]["value"] is False
    expected = {"numerator": ["first"], "denominator": ["first"], "missing": []}
    assert evaluate(coach, data, "first", "second").json() == expected
    assert evaluate(coach, {**data, "qualify": []}, "first", "second").json() == {
        **expected,
        "missing": ["second"],
    }
    bad = [
        rule(zero, "eq", False),
        rule(flag, "eq", 0),
        rule(text, "eq", 3),
        rule(setter, "eq", "x" * 121),
        rule(zero, "eq", 2**53),
        rule(flag, "gt", True),
    ]
    for condition in bad:
        update = {**saved, "count": [condition]}
        assert put(coach, update).status_code == 422
        assert evaluate(coach, update).status_code == 422
    assert coach.get(ROOT).json() == [saved]


def test_invalid_rules_bounds_and_expressions_rejected_even_without_plays(coach):
    choice = create_field(coach)
    key = "custom:" + choice["id"]
    conditions = [
        "formation == 'Trips'",
        {"expression": "result()"},
        rule("formation", "eval", "1 + 1"),
        rule("notes", "eq", "private"),
        rule("pass_outcome", "set"),
        rule("tags", "unset"),
        rule("player_links", "set"),
        rule("game_id", "set"),
        rule("id", "unset"),
        rule("scout.unit", "eq", "O"),
        rule("side", "eq", "South"),
        rule("unit", "eq", "Attack"),
        rule("formation", "gt", "Z"),
        rule("formation", "lt", 2),
        rule("formation", "eq", " "),
        rule("formation", "unset", "Spread"),
        rule("down", "set", 0),
        rule("distance", "eq"),
        rule("down", "eq", False),
        rule("distance", "gt", "3"),
        rule("down", "lt", 5),
        rule("result", "eq", {"expr": "x"}),
        rule("result", "eq", ["Catch"]),
        rule(key, "eq", "Serve"),
        rule(key, "eq", str(uuid4())),
        rule("custom:" + str(uuid4()), "unset"),
    ]
    for condition in conditions:
        invalid = metric(count=[condition])
        assert put(coach, invalid).status_code == 422, condition
        assert evaluate(coach, invalid).status_code == 422, condition
    for data in [
        metric(count=[]),
        metric(qualify=[rule("formation", "set")] * 7),
        metric(count=[rule("formation", "unset")] * 7),
    ]:
        assert put(coach, data).status_code == 422
        assert evaluate(coach, data).status_code == 422
    assert put(coach, metric(revision=False)).status_code == 422
    assert put(coach, metric(expression="x+y")).status_code == 422
    assert put(coach, metric(name=" ")).status_code == 422
    path = "/api/games/match/metrics/evaluate"
    body = {"qualify": [], "count": [rule("formation", "set")]}
    for extra in ({}, {"film_ids": ["one"] * 5001}, {"film_ids": [], "query": "expression"}):
        assert coach.post(path, headers=HEADERS, json={**body, **extra}).status_code == 422
    assert coach.get(ROOT).json() == []


def test_revision_name_conflicts_retries_and_deletion_keep_rules_out_of_history(coach, accounts):
    _, sessions = accounts
    data = metric(name="Straße · Étude", count=[rule("comment", "eq", "private annotation")])
    saved = {**data, "revision": 1}
    assert put(coach, data).json() == put(coach, data).json() == saved
    assert put(coach, saved).json() == saved
    assert put(coach, metric(name="  STRASSE  · E\u0301tude")).status_code == 409
    assert put(coach, {**data, "count": [rule("comment", "set")]}).status_code == 409
    assert coach.put(ROOT + "/" + str(uuid4()), headers=HEADERS, json=saved).status_code == 422
    changed = {**saved, "qualify": [], "name": "New"}
    updated = {**changed, "revision": 2}
    assert put(coach, changed).json() == put(coach, changed).json() == updated
    assert remove(coach, saved).status_code == 409
    assert coach.get(ROOT).json() == [updated]
    assert remove(coach, updated).status_code == remove(coach, updated).status_code == 204
    assert put(coach, data).status_code == put(coach, updated).status_code == 409
    assert coach.get(ROOT).json() == []
    with sessions() as db:
        row = db.get(TeamMetric, data["id"])
        assert row.name is None and not row.qualify and not row.count
        history = db.scalars(select(Audit).where(Audit.action.like("metrics.%"))).all()
        assert sorted(event.action for event in history) == [
            "metrics.create",
            "metrics.delete",
            "metrics.update",
        ]
        for event in history:
            assert event.organization_id == INITIAL_ORGANIZATION and event.team_id == INITIAL_TEAM
            assert "private annotation" not in str(event.details)
            assert set(event.details["changes"]) <= {"revision", "name", "team_id"}
    assert put(coach, metric(name="new")).is_success


def test_metric_permissions_team_headers_and_assigned_selections(coach):
    data = metric()
    for headers in [ORIGIN, {**ORIGIN, "X-Filmhub-Team": "other"}]:
        assert put(coach, data, headers).status_code == 409
        assert evaluate(coach, data, headers=headers).status_code == 409
    delegate(coach, "admin")
    saved = put(coach, data).json()
    assert saved == {**data, "revision": 1}
    assert remove(coach, saved, ORIGIN).status_code == 409
    assert put(coach, saved, {}).status_code == 403
    with TestClient(app) as visitor:
        assert visitor.get(ROOT).status_code == 401
        login(visitor, "player")
        for role in ("member", "analyst"):
            if role == "analyst":
                grant(coach, role, ["match"])
                assert evaluate(visitor, saved, "else", game="stay").status_code == 404
                assert evaluate(visitor, saved, game="stay").status_code == 404
            response = visitor.get(ROOT)
            assert response.json() == [saved] and "no-store" in response.headers["Cache-Control"]
            sample = evaluate(visitor, saved, "first")
            assert sample.json()["denominator"] == ["first"]
            assert "no-store" in sample.headers["Cache-Control"]
            assert put(visitor, saved).status_code == remove(visitor, saved).status_code == 403
        grant(coach, "analyst", [], 1)
        assert evaluate(visitor, saved, "first").status_code == 404
        grant(coach, "upload", ["match"], 2)
        assert visitor.get(ROOT).status_code == evaluate(visitor, data).status_code == 403
        assert put(visitor, saved).status_code == remove(visitor, saved).status_code == 403
        login(visitor, "ops")
        assert visitor.get(ROOT).status_code == 403


def test_cross_team_field_ids_cannot_be_substituted_and_merge_requires_distinct_names(coach):
    field = create_field(coach)
    option = field["options"][0]["id"]
    assert patch(coach, custom_fields={field["id"]: option}).is_success
    saved = put(coach, metric(count=[rule("custom:" + field["id"], "eq", option)])).json()
    other = {**ORIGIN, "X-Filmhub-Team": "other"}
    with TestClient(app) as visitor:
        login(visitor, "other")
        assert visitor.get(ROOT).json() == []
        assert visitor.get(ROOT, headers=HEADERS).status_code == 409
        assert put(visitor, saved, other).status_code == 422
        assert (
            evaluate(visitor, saved, "other-film", game="other-game", headers=other).status_code
            == 422
        )
        assert put(visitor, metric(id=saved["id"]), other).status_code == 409
        assert remove(visitor, saved, other).status_code == 404
        foreign_option = create_field(visitor, label="Drill variant")["options"][0]["id"]
        invalid = metric(count=[rule("custom:" + field["id"], "eq", foreign_option)])
        assert evaluate(coach, invalid, "first").status_code == 422
        next_metric = put(visitor, metric(), other).json()
        merge = f"/admin/teams/{INITIAL_TEAM}/delete"
        destination = {"destination_team_id": "other"}
        assert coach.post(merge, headers=HEADERS, json=destination).status_code == 409
        assert coach.get(ROOT).json() == [saved]
        assert visitor.get(ROOT).json() == [next_metric]
        assert put(visitor, {**next_metric, "name": "Another"}, other).is_success
        assert coach.post(merge, headers=HEADERS, json=destination).is_success
        assert saved in visitor.get(ROOT).json()
        assert evaluate(visitor, saved, "first", headers=other).json()["numerator"] == ["first"]
        assert evaluate(coach, saved, "first").status_code == 409


def test_trash_restore_move_copy_and_pending_deletion_recheck_access(coach, accounts, monkeypatch):
    _, sessions = accounts
    saved = put(coach, metric()).json()
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(coach)
    assert evaluate(coach, saved).status_code == 404
    assert evaluate(coach, saved, "first").status_code == 404
    assert coach.get(ROOT).json() == [saved]
    assert coach.post(RESTORE, json=restore, headers=HEADERS).is_success
    assert evaluate(coach, saved, "first").is_success
    with sessions.begin() as db:
        db.get(Film, "second").status = "deleting"
    assert evaluate(coach, saved, "first", "second").status_code == 404
    with sessions.begin() as db:
        db.get(Film, "second").status = "ready"
    for action in (COPY, MOVE):
        assert coach.post(TRANSFER, json=action, headers=HEADERS).is_success
        assert evaluate(coach, saved, "first").status_code == (200 if action == COPY else 404)
        assert coach.get(ROOT).json() == [saved]
    login(coach, "other")
    assert coach.get(ROOT).json() == []


def test_metrics_preserve_development_and_proxy_modes(coach, monkeypatch):
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    saved = put(coach, metric(), {}).json()
    assert saved["revision"] == 1
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "fixture")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    headers = {"X-Filmhub-Proxy-Key": "fixture", "X-Filmhub-User": "viewer"}
    assert coach.get(ROOT, headers=headers).json() == [saved]
    assert evaluate(coach, saved, "first", headers=headers).is_success
    assert remove(coach, saved, headers).status_code == 403
    assert remove(coach, saved, {**headers, "X-Filmhub-User": "coach"}).status_code == 204
