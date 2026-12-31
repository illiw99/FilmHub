"""Team field IDs are shared across plays and saved views, never across teams."""

from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_filter_presets import FILTERS

from app.account_models import INITIAL_TEAM, Audit, Team
from app.models import Film

pytest_plugins = ("test_accounts",)
FIELDS = "/api/fields"
PRESETS = "/api/filter-presets"
DRILL = {"label": "Drill", "kind": "choice", "options": ["Serve", "Return"]}


def create_field(client, **changes):
    response = client.post(FIELDS, json={**DRILL, **changes}, headers=ORIGIN)
    assert response.status_code == 201, response.text
    return response.json()


def test_choice_roundtrip_batch_and_saved_filter(accounts):
    client, sessions = accounts
    login(client, "other")
    drill = create_field(client, label="  Drill  ")
    assert drill["label"] == "Drill" and drill["version"] == 1
    assert [o["label"] for o in drill["options"]] == ["Serve", "Return"]
    assert client.get(FIELDS).json() == [drill]
    serve, receive = (option["id"] for option in drill["options"])
    assert serve != receive
    game = client.post(
        "/api/games", json={"title": "Training", "session_type": "training"}, headers=ORIGIN
    ).json()
    ids = []
    for index, value in enumerate([serve, receive, serve]):
        result = client.post(
            "/api/films",
            data={"title": "Rally", "game_id": game["id"]},
            files={"video": ("rally.webm", f"video-{index}".encode(), "video/webm")},
            headers=ORIGIN,
        )
        assert result.status_code == 201, result.text
        play = result.json()
        assert play["custom_fields"] == {}
        ids.append(play["id"])
        saved = client.patch(
            "/api/films/" + play["id"],
            json={"custom_fields": {drill["id"]: value}},
            headers=ORIGIN,
        )
        assert saved.json()["custom_fields"] == {drill["id"]: value}

    custom = {drill["id"]: serve}
    preset = {
        "name": "Serves",
        "filters": {
            **FILTERS,
            "fields": {},
            "query": "",
            "exact": [],
            "sessions": [game["id"]],
            "type": "training",
            "season": "",
            "sessionTags": [],
            "playTags": [],
            "custom_fields": custom,
        },
    }
    response = client.post(PRESETS, json=preset, headers=ORIGIN)
    assert response.status_code == 201
    restored = client.get(PRESETS).json()[0]
    assert restored["filters"] == preset["filters"]
    plays = client.get("/api/films").json()
    assert [p["id"] for p in plays if p["custom_fields"] == custom] == [ids[0], ids[2]]

    # Older clients omit the new attribute from edits.
    path = "/api/films/" + ids[0]
    legacy = client.patch(path, json={"scout": {"receiver": "#12"}}, headers=ORIGIN)
    assert legacy.json()["custom_fields"] == custom
    url = PRESETS + "/" + restored["id"]
    payload = {"name": "Renamed", "revision": 1, "filters": FILTERS}
    renamed = client.put(url, json=payload, headers=ORIGIN)
    assert renamed.json()["filters"]["custom_fields"] == custom
    reset = client.put(
        url,
        json={**payload, "revision": 2, "filters": {**FILTERS, "custom_fields": {}}},
        headers=ORIGIN,
    )
    assert reset.json()["filters"] == FILTERS
    with sessions.begin() as db:
        db.get(Film, ids[0]).scout = {"retired": "old text", "receiver": "#12"}
    cleared = client.patch(path, json={"custom_fields": {drill["id"]: None}}, headers=ORIGIN)
    assert cleared.json()["custom_fields"] == {}
    assert cleared.json()["scout"] == {"retired": "old text", "receiver": "#12"}
    with sessions() as db:
        event = db.scalar(select(Audit).filter_by(target=drill["id"]))
        assert event.team_id == "other" and event.action == "play_fields.create"


def test_field_creation_scope_normalization_and_conflicts(accounts):
    client, _ = accounts
    assert client.get(FIELDS).status_code == 401
    login(client)
    assert client.post(FIELDS, json=DRILL).status_code == 403
    for changes in [
        {"team_id": "other"},
        {"kind": "script"},
        {"label": "  "},
        {"label": "x" * 121},
        {"label": "null\0byte"},
        {"options": []},
        {"options": ["a"] * 101},
        {"options": ["  "]},
        {"options": ["x" * 121]},
        {"options": [" Serve ", "serve"]},
        {"options": ["É", "e\u0301"]},
        {"options": [{"id": "test", "label": "bad"}]},
    ]:
        response = client.post(FIELDS, json={**DRILL, **changes}, headers=ORIGIN)
        assert response.status_code == 422, changes
    assert client.get(FIELDS).json() == []
    field = create_field(client, label="Übung für Gäste")
    assert (
        client.post(
            FIELDS, json={**DRILL, "label": " übung  FÜR Gäste "}, headers=ORIGIN
        ).status_code
        == 409
    )
    assert client.get(FIELDS).json() == [field]
    login(client, "other")
    assert client.get(FIELDS).json() == []
    assert (
        client.post(
            FIELDS, json=DRILL, headers={**ORIGIN, "X-Filmhub-Team": INITIAL_TEAM}
        ).status_code
        == 409
    )
    login(client, "ops")
    assert client.get(FIELDS).status_code == 403


def test_reject_foreign_fields_options_and_partial_edits(accounts):
    client, sessions = accounts
    login(client)
    football = create_field(client, options=["Pass", "Run"])
    login(client, "other")
    drill = create_field(client)
    outcome = create_field(client, label="Outcome", options=["Won", "Lost"])
    assert drill["id"] != football["id"]
    path = "/api/films/other-film"
    serve = {drill["id"]: drill["options"][0]["id"]}
    won = {outcome["id"]: outcome["options"][0]["id"]}
    for invalid in [
        {drill["id"]: "Serve"},
        {drill["id"]: 1},
        {drill["id"]: False},
        {drill["id"]: ["Serve"]},
        {drill["id"]: outcome["options"][0]["id"]},
        {**won, drill["id"]: football["options"][0]["id"]},
        {**won, football["id"]: football["options"][0]["id"]},
        {football["id"]: None},
    ]:
        response = client.patch(
            path,
            json={"custom_fields": invalid, "formation": "Trips", "scout": {"receiver": "12"}},
            headers=ORIGIN,
        )
        assert response.status_code == 422, invalid
        preset = {"name": "Bad", "filters": {**FILTERS, "custom_fields": invalid}}
        assert client.post(PRESETS, json=preset, headers=ORIGIN).status_code == 422
    with sessions() as db:
        film = db.get(Film, "other-film")
        assert film.custom_fields == {} and film.formation == "" and film.scout == {}
        assert not db.scalar(select(Audit).filter_by(target=film.id))
    assert client.get(PRESETS).json() == []
    assert client.patch(path, json={"custom_fields": serve}, headers=ORIGIN).status_code == 200
    both = client.patch(path, json={"custom_fields": won}, headers=ORIGIN)
    assert both.json()["custom_fields"] == {**serve, **won}
    cleared = client.patch(path, json={"custom_fields": {drill["id"]: None}}, headers=ORIGIN)
    assert cleared.json()["custom_fields"] == won
    login(client)
    assert client.patch(path, json={"custom_fields": {}}, headers=ORIGIN).status_code == 404
    conflict = client.post(
        "/admin/teams/other/delete", headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM}
    )
    assert conflict.status_code == 409
    assert client.get(FIELDS).json() == [football]


def test_member_access_session_transfer_and_restore(accounts, monkeypatch):
    from app import session_trash
    from test_session_transfers import MOVE, COPY, TRANSFER, seed
    from test_session_trash import CLOCK, RESTORE, trash

    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)

    client, sessions = accounts
    seed(sessions)
    login(client)
    drill = create_field(client)
    choice = {drill["id"]: drill["options"][0]["id"]}
    patch = {"custom_fields": choice}
    path = "/api/films/first"
    login(client, "player")
    assert client.get(FIELDS).json() == [drill]
    assert client.post(FIELDS, json=DRILL, headers=ORIGIN).status_code == 403
    assert client.patch(path, json=patch, headers=ORIGIN).status_code == 403
    with sessions.begin() as db:
        db.get(Team, INITIAL_TEAM).members_can_edit_stats = True
    assert client.patch(path, json=patch, headers=ORIGIN).json()["custom_fields"] == choice
    assert client.post(FIELDS, json=DRILL, headers=ORIGIN).status_code == 403
    assert client.patch(path, json={**patch, "title": "Changed"}, headers=ORIGIN).status_code == 403
    login(client)
    for payload in [MOVE, COPY]:
        assert client.post(TRANSFER, json=payload, headers=ORIGIN).status_code == 409
    restore = trash(client)
    assert client.patch(path, json=patch, headers=ORIGIN).status_code == 404
    assert client.post(RESTORE, json=restore, headers=ORIGIN).status_code == 200
    first = next(p for p in client.get("/api/films").json() if p["id"] == "first")
    assert first["custom_fields"] == choice and first["formation"] == "Spread"
    assert (
        client.patch(path, json={"custom_fields": {drill["id"]: None}}, headers=ORIGIN).status_code
        == 200
    )
    assert client.post(TRANSFER, json=COPY, headers=ORIGIN).status_code == 200
    login(client, "other")
    assert client.get(FIELDS).json() == []
    assert all(not f["custom_fields"] for f in client.get("/api/films").json())


def test_team_merge_preserves_distinct_definitions_and_values(accounts):
    client, _ = accounts
    login(client, "other")
    drill = create_field(client)
    values = {drill["id"]: drill["options"][1]["id"]}
    assert (
        client.patch(
            "/api/films/other-film", json={"custom_fields": values}, headers=ORIGIN
        ).status_code
        == 200
    )
    preset = {"name": "Saved", "filters": {**FILTERS, "custom_fields": values}}
    assert client.post(PRESETS, json=preset, headers=ORIGIN).status_code == 201
    login(client)
    response = client.post(
        "/admin/teams/other/delete", headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM}
    )
    assert response.status_code == 200
    assert client.get(FIELDS).json() == [drill]
    assert client.get("/api/films").json()[0]["custom_fields"] == values
    assert client.get(PRESETS).json()[0]["filters"]["custom_fields"] == values
