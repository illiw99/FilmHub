"""Shared presets are team resources, not account or platform records."""

from sqlalchemy import select
from test_accounts import ORIGIN, login

from app.account_models import Audit, INITIAL_ORGANIZATION, INITIAL_TEAM
from app.models import FilterPreset

pytest_plugins = ("test_accounts",)
ROOT = "/api/filter-presets"
FILTERS = {
    "query": "private text within team",
    "fields": {"formation": "Trips", "review": "Review", "down": "0"},
    "exact": ["formation"],
    "group": "Offense",
    "sessions": ["", "former-game"],
    "type": "match",
    "season": "2026",
    "sessionTags": ["League"],
    "playTags": ["Review"],
}
PRESET = {"name": "  Pre-game  ", "filters": FILTERS}


def test_team_preset_scope_edits_and_audit(accounts):
    client, sessions = accounts
    assert client.get(ROOT).status_code == 401
    login(client)
    assert client.post(ROOT, json=PRESET).status_code == 403
    response = client.post(ROOT, json=PRESET, headers=ORIGIN)
    assert response.status_code == 201
    saved = response.json()
    assert saved == {**PRESET, "id": saved["id"], "name": "Pre-game", "revision": 1}
    url = ROOT + "/" + saved["id"]
    change = {"name": "Updated", "revision": 1, "filters": {**FILTERS, "query": "changed"}}
    for user, status in (("other", 404), ("player", 403)):
        login(client, user)
        assert client.get(ROOT).json() == ([] if user == "other" else [saved])
        assert client.put(url, json=change, headers=ORIGIN).status_code == status
        assert client.delete(url + "?revision=1", headers=ORIGIN).status_code == status
    assert client.post(ROOT, json=PRESET, headers=ORIGIN).status_code == 403
    login(client, "ops")
    assert client.get(ROOT).status_code == 403
    login(client)
    assert (
        client.put(url, json=change, headers={**ORIGIN, "X-Filmhub-Team": "other"}).status_code
        == 409
    )
    updated = client.put(url, json=change, headers=ORIGIN)
    assert updated.json() == {**change, "id": saved["id"], "revision": 2}
    assert client.put(url, json=change, headers=ORIGIN).status_code == 409
    assert client.delete(url + "?revision=1", headers=ORIGIN).status_code == 409
    assert client.get(ROOT).json() == [updated.json()]
    assert client.delete(url + "?revision=2", headers=ORIGIN).status_code == 204
    assert client.get(ROOT).json() == []
    with sessions() as db:
        events = db.scalars(select(Audit).filter_by(target=saved["id"])).all()
        assert {e.action for e in events} == {
            "filter_presets." + op for op in ("create", "update", "delete")
        }
        for event in events:
            assert event.actor == "admin" and event.team_id == INITIAL_TEAM
            assert event.organization_id == INITIAL_ORGANIZATION
            assert "filters" not in event.details["changes"]


def test_team_preset_rejects_malformed_or_spoofed_filters(accounts):
    client, _ = accounts
    login(client)
    for payload in [
        {**PRESET, "team_id": "other"},
        {**PRESET, "name": "  "},
        {**PRESET, "name": "A" * 121},
        {**PRESET, "filters": {**FILTERS, "type": "unknown"}},
        {**PRESET, "filters": {**FILTERS, "group": "invalid"}},
        {**PRESET, "filters": {**FILTERS, "fields": {"unknown": "test"}}},
        {**PRESET, "filters": {**FILTERS, "playTags": [None]}},
        {**PRESET, "filters": {**FILTERS, "exact": ["email"]}},
        {**PRESET, "filters": {**FILTERS, "query": "z" * 4001}},
    ]:
        assert client.post(ROOT, json=payload, headers=ORIGIN).status_code == 422
    assert client.get(ROOT).json() == []


def test_shared_presets_follow_team_merge(accounts):
    client, sessions = accounts
    login(client, "other")
    saved = client.post(ROOT, headers=ORIGIN, json=PRESET).json()
    login(client)
    assert client.get(ROOT).json() == []
    merged = client.post(
        "/admin/teams/other/delete", headers=ORIGIN, json={"destination_team_id": INITIAL_TEAM}
    )
    assert merged.status_code == 200
    assert client.get(ROOT).json() == [saved]
    with sessions() as db:
        assert db.get(FilterPreset, saved["id"]).team_id == INITIAL_TEAM
