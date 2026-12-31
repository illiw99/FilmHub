"""Names and availability may vary by season without changing any stored film IDs."""

from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_filter_presets import FILTERS
from test_organizations import delegate
from test_play_fields import DRILL, FIELDS, PRESETS, create_field

from app import config
from app.account_models import INITIAL_ORGANIZATION, INITIAL_TEAM, Audit
from app.models import Film, TeamTemplate

pytest_plugins = ("test_accounts",)
ROOT = "/api/templates"
COPY = ROOT + "/seasons"
BOOK = "/api/playbook-options"
BASE = {
    "football": True,
    "terms": {
        "en": {"singular": "Play", "plural": "Plays"},
        "de": {"singular": "Spielzug", "plural": "Spielzüge"},
    },
    "fields": {},
    "calls": {},
}
RALLIES = {
    "en": {"singular": "Rally", "plural": "Rallies"},
    "de": {"singular": "Ballwechsel", "plural": "Ballwechsel"},
}
EMPTY = {"revision": 0, "base": BASE, "seasons": [], "call_options": []}


def book(client, value, field="offense_call"):
    result = client.post(BOOK, json={"field": field, "value": value}, headers=ORIGIN)
    assert result.status_code == 200, result.text
    return result.json()


def save(client, revision, **changes):
    result = client.put(ROOT, headers=ORIGIN, json={"revision": revision, **changes})
    assert result.status_code == 200, result.text
    assert client.get(ROOT).json() == result.json()
    return result.json()


def freeze(client, revision, season, **changes):
    result = client.post(
        COPY, headers=ORIGIN, json={"revision": revision, "season": season, **changes}
    )
    assert result.status_code == 201, result.text
    assert client.get(ROOT).json() == result.json()
    return result.json()


def test_defaults_scope_permission_and_private_audit(accounts):
    client, sessions = accounts
    assert client.get(ROOT).status_code == 401
    login(client)
    assert client.get(ROOT).json() == EMPTY
    call = book(client, "Shark")
    book(client, "Trips", "formation")
    book(client, "Winter", "season")
    field = create_field(client)
    setup = {
        "football": False,
        "terms": RALLIES,
        "fields": {field["id"]: {"de": "Übung", "options": {}}},
        "calls": {call["id"]: {"aliases": ["SH"]}},
    }
    catalog = save(client, 0, **setup)
    assert catalog == {**EMPTY, "revision": 1, "base": setup, "call_options": [call]}
    assert save(client, 1, **setup) == catalog
    assert client.put(ROOT, json={"revision": 0}, headers=ORIGIN).status_code == 409
    assert client.put(ROOT, json={"revision": 1}).status_code == 403
    with sessions() as db:
        event = db.scalars(select(Audit).filter_by(action="team_templates.create")).one()
        assert event.team_id == INITIAL_TEAM and event.organization_id == INITIAL_ORGANIZATION
        assert set(event.details["changes"]) == {"team_id", "revision", "season"}
        assert event.details["changes"]["revision"]["after"] == 1
    login(client, "player")
    assert client.get(ROOT).json() == catalog
    assert client.put(ROOT, headers=ORIGIN, json={"revision": 1}).status_code == 403
    assert client.post(COPY, headers=ORIGIN, json={"revision": 1, "season": "A"}).status_code == 403
    login(client, "other")
    assert client.get(ROOT).json() == EMPTY
    assert client.get(ROOT + "?revision=1").status_code == 404
    for part in ["fields", "calls"]:
        data = {"revision": 0, part: setup[part]}
        assert client.put(ROOT, json=data, headers=ORIGIN).status_code == 422
        assert client.post(COPY, json={**data, "season": "A"}, headers=ORIGIN).status_code == 422
    assert client.get(ROOT).json() == EMPTY
    save(client, 0, football=False)
    other_catalog = save(client, 1, terms=RALLIES)
    login(client)
    # A higher revision in another team cannot hide the latest local default.
    assert client.get(ROOT).json() == catalog
    transfer = client.post(
        "/admin/teams/other/delete", headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM}
    )
    assert transfer.status_code == 409
    assert client.get(ROOT).json() == catalog
    login(client, "other")
    assert client.get(ROOT).json() == other_catalog
    login(client, "ops")
    assert client.get(ROOT).status_code == 403


def test_manager_and_existing_proxy_and_development_grants(accounts, monkeypatch):
    client, _ = accounts
    login(client)
    delegate(client)
    assert login(client, "player").json()["role"] == "manager"
    setup = save(client, 0, terms=RALLIES)
    assert setup["revision"] == 1
    stale = {**ORIGIN, "X-Filmhub-Team": "other"}
    update = {"revision": 1, "football": False}
    assert client.put(ROOT, headers=stale, json=update).status_code == 409
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "fixture")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    proxy = {**ORIGIN, "X-Filmhub-Proxy-Key": "fixture", "X-Filmhub-User": "viewer"}
    assert client.get(ROOT, headers=proxy).json() == setup
    assert client.put(ROOT, headers=proxy, json=update).status_code == 403
    proxy["X-Filmhub-User"] = "coach"
    assert client.put(ROOT, headers=proxy, json=update).json()["revision"] == 2
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    assert save(client, 2, **BASE)["revision"] == 3


def test_season_copies_defaults_and_old_filters_stay_readable(accounts):
    client, sessions = accounts
    login(client, "other")
    field = create_field(client)
    drill = field["id"]
    serve, receive = (option["id"] for option in field["options"])
    fields = {drill: {"en": "Drill", "de": "Übung", "options": {}}}
    base = save(client, 0, football=False, terms=RALLIES, fields=fields)
    old = freeze(client, 1, "Summer")
    assert old["seasons"] == [{"season": "Summer", **base["base"]}]
    url = "/api/films/other-film"
    values = {"custom_fields": {drill: serve}}
    assert client.patch(url, json=values, headers=ORIGIN).status_code == 200
    preset = {"name": "Serves", "filters": {**FILTERS, **values}}
    assert client.post(PRESETS, json=preset, headers=ORIGIN).status_code == 201
    assert (
        client.put(
            "/api/games/other-game", json={"title": "Game", "season": "WINTER"}, headers=ORIGIN
        ).status_code
        == 200
    )

    changed = save(client, 2, **BASE)
    assert changed["seasons"] == old["seasons"]
    winter_fields = {
        drill: {
            "en": "Action",
            "options": {
                serve: {"retired": True, "aliases": []},
                receive: {"label": "Reception", "aliases": ["R"], "retired": False},
            },
        }
    }
    new = freeze(client, 3, " Winter ", source_season="summer", fields=winter_fields)
    assert new["revision"] == 4 and new["base"] == BASE
    assert new["seasons"] == [
        *old["seasons"],
        {**base["base"], "fields": winter_fields, "season": "Winter"},
    ]
    for revision, expected in enumerate([EMPTY, base, old, changed, new]):
        assert client.get(f"{ROOT}?revision={revision}").json() == expected
    for body, status in [
        ({"revision": 4, "season": "WINTer"}, 409),
        ({"revision": 3, "season": "Spring"}, 409),
        ({"revision": 4, "season": "Spring", "source_season": "unknown"}, 422),
        ({"revision": 4, "season": " "}, 422),
    ]:
        assert client.post(COPY, json=body, headers=ORIGIN).status_code == status
    assert client.get(ROOT).json() == new
    assert client.get(FIELDS).json() == [field]
    assert client.get(PRESETS).json()[0]["filters"] == preset["filters"]
    with sessions() as db:
        assert db.get(Film, "other-film").custom_fields == {drill: serve}
    assert (
        client.patch(url, json={"formation": "X"}, headers=ORIGIN).json()["custom_fields"]
        == values["custom_fields"]
    )
    assert client.patch(url, json=values, headers=ORIGIN).status_code == 200
    assert (
        client.patch(url, json={"custom_fields": {drill: None}}, headers=ORIGIN).json()[
            "custom_fields"
        ]
        == {}
    )
    denied = client.patch(url, json={**values, "formation": "Y"}, headers=ORIGIN)
    assert denied.status_code == 422
    with sessions() as db:
        film = db.get(Film, "other-film")
        assert film.custom_fields == {} and film.formation == "X"
    assert (
        client.post(PRESETS, json={**preset, "name": "Historical"}, headers=ORIGIN).status_code
        == 201
    )
    assert (
        client.patch(url, json={"custom_fields": {drill: receive}}, headers=ORIGIN).status_code
        == 200
    )
    # The frozen override does not limit ungrouped footage or another season.
    assert client.post(url + "/game", json={"game_id": None}, headers=ORIGIN).status_code == 200
    assert client.patch(url, json=values, headers=ORIGIN).status_code == 200
    assert save(client, 4, fields=winter_fields)["seasons"] == new["seasons"]
    assert (
        client.patch(url, json={"custom_fields": {drill: None}}, headers=ORIGIN).status_code == 200
    )
    assert client.patch(url, json=values, headers=ORIGIN).status_code == 422


def test_ambiguous_names_rejected_across_canonical_and_historical_ids(accounts):
    client, sessions = accounts
    login(client)
    drill = create_field(client)
    key = drill["id"]
    serve, receive = (option["id"] for option in drill["options"])
    outcome = create_field(client, label="Outcome", options=["Won", "Lost"])
    won = outcome["options"][0]["id"]
    route = book(client, "Route")["id"]
    screen = book(client, "Screen")["id"]
    zone = book(client, "Zone", "defense_call")["id"]
    trips = book(client, "Trips", "formation")["id"]
    calls = {route: {"aliases": ["É", "Cross Route"]}, zone: {"aliases": ["É"]}}
    setup = {
        "fields": {
            key: {"de": "Übung", "options": {serve: {"label": "Aufschlag", "aliases": ["S"]}}},
            outcome["id"]: {"options": {won: {"aliases": ["S"]}}},
        },
        "calls": calls,
    }
    linked = save(client, 0, **setup)
    assert linked["base"]["calls"] == calls
    assert client.delete(f"{BOOK}/{route}", headers=ORIGIN).status_code == 409
    # Even replacing defaults may not reassign the historical meaning.
    plain = save(client, 1, **BASE)
    assert client.get(ROOT + "?revision=1").json() == linked
    assert client.delete(f"{BOOK}/{route}", headers=ORIGIN).status_code == 409
    for changes in [
        {"calls": {screen: {"aliases": [" e\u0301 "]}}},
        {"calls": {screen: {"aliases": [" Cross  Route "]}}},
        {"calls": {screen: {"aliases": ["route"]}}},
        {"calls": {screen: {"aliases": ["X"]}, route: {"aliases": ["x"]}}},
        {"fields": {outcome["id"]: {"en": "ÜBUNG"}}},
        {"fields": {outcome["id"]: {"de": "Drill"}}},
        {"fields": {key: {"options": {receive: {"label": "aufschlag"}}}}},
        {"fields": {key: {"options": {receive: {"aliases": ["S"]}}}}},
        {"fields": {key: {"options": {receive: {"aliases": ["serve"]}}}}},
    ]:
        result = client.post(COPY, json={"revision": 2, "season": "New", **changes}, headers=ORIGIN)
        assert result.status_code == 409, changes
    for changes in [
        {"football": "true"},
        {"team_id": "other"},
        {"terms": {"en": {"singular": " ", "plural": "Plays"}}},
        {"calls": {trips: {"aliases": []}}},
        {"calls": {screen: {"aliases": ["X"] * 21}}},
        {"calls": {screen: {"aliases": [""]}}},
        {"fields": {key: {"options": {won: {"retired": True}}}}},
        {"fields": {key: {"options": {serve: {"retired": 0}}}}},
        {"fields": {key: {"en": "X" * 121}}},
        {"fields": {key: {"de": "bad\x00value"}}},
    ]:
        result = client.put(ROOT, json={"revision": 2, **changes}, headers=ORIGIN)
        assert result.status_code == 422, changes
    assert client.post(FIELDS, json={**DRILL, "label": "Übung"}, headers=ORIGIN).status_code == 409
    assert (
        client.post(
            BOOK, headers=ORIGIN, json={"field": "offense_call", "value": "cross route"}
        ).status_code
        == 409
    )
    assert client.get(ROOT).json() == plain
    with sessions() as db:
        assert len(db.scalars(select(TeamTemplate)).all()) == 2
    # A different column may still use the same name.
    unused = book(client, "Cross Route", "defense_call")["id"]
    assert save(client, 2, calls={unused: {"aliases": []}})["revision"] == 2
    assert client.delete(f"{BOOK}/{unused}", headers=ORIGIN).status_code == 204


def test_transfer_keeps_ids_or_rejects_conflicting_history(accounts):
    client, sessions = accounts
    login(client, "other")
    route = book(client, "Route")
    drill = create_field(client)
    snapshot = freeze(
        client,
        0,
        "Winter",
        calls={route["id"]: {"aliases": ["R"]}},
        fields={drill["id"]: {"de": "Übung"}},
    )
    login(client)
    path = "/admin/teams/other/delete"
    for value in ("R", "ROUTE"):
        duplicate = book(client, value)
        assert (
            client.post(
                path, headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM}
            ).status_code
            == 409
        )
        assert client.get(ROOT).json() == {**EMPTY, "call_options": [duplicate]}
        assert client.delete(f"{BOOK}/{duplicate['id']}", headers=ORIGIN).status_code == 204
    result = client.post(path, headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM})
    assert result.status_code == 200, result.text
    assert client.get(ROOT).json() == snapshot
    assert client.get(FIELDS).json() == [drill]
    assert client.delete(f"{BOOK}/{route['id']}", headers=ORIGIN).status_code == 409
    with sessions() as db:
        assert db.scalars(select(TeamTemplate)).one().team_id == INITIAL_TEAM
