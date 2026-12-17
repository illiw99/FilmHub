import pytest
from sqlalchemy import select

from app.account_models import Audit
from app.db import get_db
from app.main import app
from app.models import DrawingScene
from app.worker import process_next
from test_api import upload
from test_accounts import login, ORIGIN

pytest_plugins = ("test_api", "test_accounts")


def drawing(time_us=33367):
    return {
        "time_us": time_us,
        "schema_version": 1,
        "shapes": [
            {
                "id": "arrow-1",
                "type": "arrow",
                "color": "#FFCC00",
                "width": 0.005,
                "points": [{"x": 0.1, "y": 0.2}, {"x": 0.8, "y": 0.9}],
            }
        ],
    }


def test_persistence_revision_and_audit(client):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    first = client.post(url, json=drawing()).json()
    second = client.post(url, json=drawing(33368)).json()
    same_frame = client.post(url, json=drawing()).json()
    rows = client.get(url).json()
    assert {row["id"] for row in rows} == {first["id"], second["id"], same_frame["id"]}
    assert [row["time_us"] for row in rows] == [33367, 33367, 33368]
    assert rows[0]["shapes"] == [
        {**drawing()["shapes"][0], "style": "solid", "text": None, "author": None}
    ]
    path = f"{url}/{first['id']}"
    changed = {**drawing(99999), "revision": 1}
    response = client.put(path, json=changed)
    assert response.status_code == 200
    assert response.json()["revision"] == 2
    assert response.json()["author"] == "dev-coach"
    assert client.put(path, json=changed).status_code == 409
    assert client.delete(path, params={"revision": 1}).status_code == 409
    assert client.get(url).json()[-1]["time_us"] == 99999
    assert client.delete(path, params={"revision": 2}).status_code == 204
    for db in app.dependency_overrides[get_db]():
        events = db.scalars(
            select(Audit).where(Audit.target == first["id"]).order_by(Audit.created_at)
        ).all()
        assert [event.action for event in events] == [
            "drawing.create",
            "drawing.update",
            "drawing.delete",
        ]
        assert all(event.actor_name == "dev-coach" for event in events)
        assert all(
            "shapes" not in event.details and event.details["film_id"] == film["id"]
            for event in events
        )


@pytest.mark.parametrize(
    "change",
    [
        {"time_us": -1},
        {"time_us": 86400000001},
        {"time_us": 1.5},
        {"time_us": True},
        {"schema_version": 2},
        {"unknown": 1},
        {"shapes": [{"type": "unknown"}]},
    ],
)
def test_invalid_scene(client, change):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    assert client.post(url, json={**drawing(), **change}).status_code == 422
    assert client.get(url).json() == []


@pytest.mark.parametrize(
    "change",
    [
        {"width": 0},
        {"width": 0.031},
        {"color": "red"},
        {"type": "unknown"},
        {"style": "dotted"},
        {"style": None},
        {"points": [{"x": -0.1, "y": 0}, {"x": 1, "y": 1}]},
        {"points": [{"x": 0.1, "y": 0.2}]},
        {"text": "a" * 241},
        {"extra": True},
        {"type": "text", "points": [{"x": 0, "y": 0}], "text": "   "},
    ],
)
def test_invalid_shape(client, change):
    film = upload(client).json()
    payload = drawing()
    payload["shapes"][0].update(change)
    assert client.post(f"/api/films/{film['id']}/drawings", json=payload).status_code == 422


@pytest.mark.parametrize("style", ["solid", "dashed", "dash-dotted"])
def test_stroke_style_roundtrip(client, style):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    payload = drawing()
    payload["shapes"][0]["style"] = style
    response = client.post(url, json=payload)
    assert response.status_code == 201
    scene = response.json()
    assert scene["shapes"][0]["style"] == style
    assert client.get(url).json()[0]["shapes"][0]["style"] == style
    response = client.put(f"{url}/{scene['id']}", json={**payload, "revision": 1})
    assert response.status_code == 200
    assert response.json()["shapes"][0]["style"] == style


def test_legacy_stored_shape_defaults_to_solid(client):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    scene = client.post(url, json=drawing()).json()
    assert scene["shapes"][0]["style"] == "solid"
    for db in app.dependency_overrides[get_db]():
        stored = db.get(DrawingScene, scene["id"])
        stored.shapes = drawing()["shapes"]
        db.commit()
    response = client.get(url)
    assert response.status_code == 200
    assert response.json()[0]["shapes"][0]["style"] == "solid"


def test_limits_and_nonfinite(client):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    payload = drawing()
    shape = payload["shapes"][0]
    payload["shapes"] = [{**shape, "id": str(i)} for i in range(101)]
    assert client.post(url, json=payload).status_code == 422
    payload["shapes"] = [
        {**shape, "id": str(i), "type": "freehand", "points": [{"x": 0, "y": 0}] * 1000}
        for i in range(6)
    ]
    assert client.post(url, json=payload).status_code == 422
    raw = '{"time_us":0,"schema_version":1,"shapes":[{"id":"n","type":"text","color":"#FFFFFF","width":NaN,"points":[{"x":0,"y":0}],"text":"x"}]}'
    # Validation errors containing NaN must not escape as an unhandled serialization failure.
    with client as c:
        response = c.post(url, content=raw, headers={"Content-Type": "application/json"})
    assert response.status_code == 422


def test_roles_team_isolation_and_cleanup(accounts):
    c, sessions = accounts
    login(c)
    film = upload(c, headers=ORIGIN).json()
    url = f"/api/films/{film['id']}/drawings"
    scene = c.post(url, json=drawing(), headers=ORIGIN).json()
    path = f"{url}/{scene['id']}"
    login(c, "player")
    assert c.get(url).json()[0]["id"] == scene["id"]
    assert c.post(url, json=drawing(), headers=ORIGIN).status_code == 403
    assert c.put(path, json={**drawing(), "revision": 1}, headers=ORIGIN).status_code == 403
    assert c.delete(path, params={"revision": 1}, headers=ORIGIN).status_code == 403
    login(c, "other")
    assert c.get(url).status_code == 404
    assert c.put(path, json={**drawing(), "revision": 1}, headers=ORIGIN).status_code == 404
    assert c.delete(path, params={"revision": 1}, headers=ORIGIN).status_code == 404
    login(c)
    assert c.delete(f"/api/films/{film['id']}", headers=ORIGIN).status_code == 202
    assert c.post(url, json=drawing(), headers=ORIGIN).status_code == 409
    assert c.put(path, json={**drawing(), "revision": 1}, headers=ORIGIN).status_code == 409
    assert c.delete(path, params={"revision": 1}, headers=ORIGIN).status_code == 409
    assert process_next(sessions, {})
    with sessions() as db:
        assert db.scalar(select(DrawingScene)) is None


def test_text_scene_roundtrip_and_revision_conflict(client):
    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    payload = {
        "time_us": 1200000,
        "schema_version": 1,
        "shapes": [
            {
                "id": "text-1",
                "type": "text",
                "color": "#ffffff",
                "width": 0.004,
                "points": [{"x": 0.4, "y": 0.5}],
                "text": "Line one\n<script>safe</script>",
            }
        ],
    }
    response = client.post(url, json=payload)
    assert response.status_code == 201
    scene = response.json()
    assert client.get(url).json()[0]["shapes"][0]["text"] == payload["shapes"][0]["text"]
    item = f"{url}/{scene['id']}"
    assert client.put(item, json={**payload, "revision": 1}).status_code == 200
    assert client.put(item, json={**payload, "revision": 1}).status_code == 409


def test_text_authors_are_server_assigned_and_preserved(client):
    from app.drawings import coach
    from types import SimpleNamespace

    film = upload(client).json()
    url = f"/api/films/{film['id']}/drawings"
    payload = drawing()
    payload["shapes"] = [
        {
            "id": "a",
            "type": "text",
            "color": "#ffffff",
            "width": 0.004,
            "points": [{"x": 0.2, "y": 0.2}],
            "text": "First",
            "author": "Forged",
        }
    ]
    created = client.post(url, json=payload).json()
    assert created["shapes"][0]["author"] == "dev-coach"
    other = SimpleNamespace(role="coach", username="Other", user_id=None)
    app.dependency_overrides[coach] = lambda: other
    try:
        path = f"{url}/{created['id']}"
        moved = {**payload, "revision": 1}
        moved["shapes"][0]["points"] = [{"x": 0.3, "y": 0.3}]
        response = client.put(path, json=moved)
        assert response.status_code == 200
        assert response.json()["shapes"][0]["author"] == "dev-coach"
        moved["revision"] = 2
        moved["shapes"][0]["text"] = "Changed"
        assert client.put(path, json=moved).json()["shapes"][0]["author"] == "Other"
    finally:
        app.dependency_overrides.pop(coach, None)
