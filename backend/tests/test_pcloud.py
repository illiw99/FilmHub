"""Simulate share APIs and CDNs, never access a real share in tests."""

from urllib.parse import parse_qs

import httpx
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login

from app import config, pcloud
from app.account_models import Audit, Membership
from app.models import Film

pytest_plugins = ("test_accounts",)
RESOLVE = "/api/pcloud/resolve"
IMPORT = "/api/pcloud/import"
SHARE = {"link": "https://e.pcloud.link/publink/show?code=fakeCode"}
PROTECTED = {**SHARE, "password": "for testing only"}
PUBLIC_FILE = {"link": "https://my.pcloud.com/#page=publink&code=fakeCode"}
FILE = {"name": "play.mp4", "fileid": 10000000000000001, "size": 8, "isfolder": False}
TREE = {
    "name": "League",
    "isfolder": True,
    "contents": [
        {
            "name": "Practice",
            "isfolder": True,
            "contents": [
                {"name": "Day 1", "isfolder": True, "contents": [FILE]},
                {"name": "table.xlsx", "fileid": 2},
            ],
        },
        {"name": "training.WEBM", "fileid": 3, "size": 8},
        {"name": "empty.mp4", "fileid": 5, "size": 0},
    ],
}
CDN = {"result": 0, "hosts": ["c63.pcloud.com"], "path": "/publink/file.mp4"}


class Provider:
    metadata = TREE
    download = CDN
    content = b"12345678"
    error = None
    password = ""
    before_bytes = None

    def __init__(self):
        self.calls = []

    def handle(self, request):
        self.calls.append(request)
        assert not request.url.query
        if request.method == "GET":
            assert request.url.host == "c63.pcloud.com"
            assert not request.content
            if self.before_bytes:
                self.before_bytes()
            return httpx.Response(200, content=self.content)
        assert request.method == "POST"
        assert request.url.host in ("api.pcloud.com", "eapi.pcloud.com")
        params = parse_qs(request.content.decode())
        assert params["code"] == ["fakeCode"]
        if self.password and params.get("linkpassword") != [self.password]:
            return httpx.Response(200, json={"result": 2258, "error": "Password required."})
        if self.error:
            return httpx.Response(200, json=self.error)
        if request.url.path == "/showpublink":
            return httpx.Response(200, json={"result": 0, "metadata": self.metadata})
        assert request.url.path == "/getpublinkdownload"
        assert params["forcedownload"] == ["1"]
        return httpx.Response(200, json=self.download)


@pytest.fixture
def provider(monkeypatch):
    service = Provider()
    client = httpx.Client
    monkeypatch.setattr(
        pcloud.httpx,
        "Client",
        lambda **kw: client(transport=httpx.MockTransport(service.handle), **kw),
    )
    return service


def new_game(client):
    result = client.post("/api/games", json={"title": "Training"}, headers=ORIGIN)
    assert result.status_code == 201
    return result.json()["id"]


def test_private_folder_resolve_then_import_into_current_team(accounts, provider):
    client, sessions = accounts
    login(client)
    game_id = new_game(client)
    provider.password = PROTECTED["password"]
    for payload, detail in [
        (SHARE, "pCloud password required."),
        ({**SHARE, "password": "incorrect"}, "Incorrect pCloud password."),
    ]:
        result = client.post(RESOLVE, json=payload, headers=ORIGIN)
        assert result.status_code == 400
        assert result.json() == {"detail": detail}
    result = client.post(RESOLVE, json=PROTECTED, headers=ORIGIN)
    assert result.status_code == 200 and result.headers["cache-control"] == "private, no-store"
    assert result.json() == {
        "name": "League",
        "folder": True,
        "skipped": 2,
        "files": [
            {
                "name": "play.mp4",
                "fileid": "10000000000000001",
                "size": 8,
                "folders": ["Practice", "Day 1"],
            },
            {"name": "training.WEBM", "fileid": "3", "size": 8, "folders": []},
        ],
    }
    for position, item in enumerate(result.json()["files"], 1):
        imported = client.post(
            IMPORT, json={**PROTECTED, "game_id": game_id, "fileid": item["fileid"]}, headers=ORIGIN
        )
        assert imported.status_code == 201, imported.text
        film = imported.json()
        assert film["game_id"] == game_id and film["position"] == position
        assert film["title"] == item["name"].split(".")[0] and film["status"] == "queued"
        assert parse_qs(provider.calls[-2].content.decode())["fileid"] == [item["fileid"]]
        assert provider.calls[-2].url.host == "eapi.pcloud.com"
        with sessions() as db:
            stored = db.get(Film, film["id"])
            assert (config.MEDIA_ROOT / stored.filename).read_bytes() == provider.content
            assert stored.content_type == ("video/mp4" if position == 1 else "video/webm")
            audit = db.scalar(select(Audit).filter_by(action="film.upload", target=film["id"]))
            assert audit.details["original_filename"] == item["name"]
            assert "fakeCode" not in repr(audit.details) and provider.password not in repr(
                audit.details
            )


def test_public_file_remains_downloadable_without_password_and_imports(accounts, provider):
    client, _ = accounts
    login(client)
    provider.metadata = FILE
    response = client.post(RESOLVE, json=PUBLIC_FILE, headers=ORIGIN)
    assert response.status_code == 200
    assert response.json()["url"] == "https://c63.pcloud.com/publink/file.mp4"
    assert response.json()["filename"] == "play.mp4"
    assert all(call.url.host == "api.pcloud.com" for call in provider.calls)
    game_id = new_game(client)
    fileid = response.json()["files"][0]["fileid"]
    result = client.post(
        IMPORT, json={**PUBLIC_FILE, "game_id": game_id, "fileid": fileid}, headers=ORIGIN
    )
    assert result.status_code == 201
    for call in provider.calls:
        params = parse_qs(call.content.decode())
        assert "fileid" not in params and "linkpassword" not in params


def test_rejected_link_credentials_and_access_do_not_escape(accounts, provider):
    client, _ = accounts
    assert client.post(RESOLVE, json=PROTECTED, headers=ORIGIN).status_code == 401
    login(client, "player")
    payload = {**PROTECTED, "game_id": "other-game", "fileid": "3"}
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 403
    assert client.post(RESOLVE, json=PROTECTED, headers=ORIGIN).status_code == 403
    login(client)
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 404
    assert (
        client.post(IMPORT, json=payload, headers={**ORIGIN, "X-Filmhub-Team": "other"}).status_code
        == 409
    )
    assert client.post(IMPORT, json=payload).status_code == 403
    for link in (
        "http://u.pcloud.link/a",
        "https://u.pcloud.link/publink/show",
        "https://attacker.example/file?code=x",
        "https://user@e.pcloud.link/test",
        "https://[bad",
        "https://e.pcloud.link/show?code=bad%2Fvalue",
    ):
        response = client.post(RESOLVE, json={"link": link}, headers=ORIGIN)
        assert response.status_code == 400, link
    for body in [
        {**PROTECTED, "url": "https://attacker.example/file.mp4"},
        {**PROTECTED, "password": "x" * 1025},
        [PROTECTED],
    ]:
        response = client.post(RESOLVE, json=body, headers=ORIGIN)
        assert response.status_code == 422
        assert "fakeCode" not in response.text and PROTECTED["password"] not in response.text
    assert provider.calls == []


def test_file_membership_link_targets_and_incomplete_downloads(accounts, provider, monkeypatch):
    client, _ = accounts
    login(client)
    payload = {**SHARE, "game_id": new_game(client), "fileid": "3"}
    for unknown in ["2", "5", "999", "single"]:
        assert (
            client.post(IMPORT, json={**payload, "fileid": unknown}, headers=ORIGIN).status_code
            == 404
        )
    assert all(call.url.path == "/showpublink" for call in provider.calls)
    for result in [
        {**CDN, "hosts": ["evil.example"]},
        {**CDN, "path": "//evil.example"},
        {**CDN, "path": "/\\evil.example"},
    ]:
        provider.download = result
        assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 502
    assert all(call.method == "POST" for call in provider.calls)
    provider.download = CDN
    provider.content = b"short"
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 502
    monkeypatch.setattr(config, "MAX_UPLOAD_BYTES", 4)
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 413
    provider.metadata = {**FILE, "size": None}
    assert (
        client.post(
            IMPORT, json={**payload, "fileid": str(FILE["fileid"])}, headers=ORIGIN
        ).status_code
        == 413
    )
    assert not list(config.MEDIA_ROOT.iterdir())
    assert client.get("/api/films").json() == []


def test_role_loss_during_transfer_discards_file(accounts, provider):
    client, sessions = accounts
    login(client)
    payload = {**SHARE, "game_id": new_game(client), "fileid": "3"}

    def revoke():
        with sessions.begin() as db:
            db.get(Membership, "admin").role = "player"

    provider.before_bytes = revoke
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 403
    assert not list(config.MEDIA_ROOT.iterdir())
    assert client.get("/api/films").json() == []


def test_oversized_manifest_unsupported_files_and_ungrouped_import(accounts, provider, monkeypatch):
    client, _ = accounts
    login(client)
    with monkeypatch.context() as patch:
        patch.setattr(pcloud, "MAX_METADATA", 10)
        assert client.post(RESOLVE, json=SHARE, headers=ORIGIN).status_code == 413
    with monkeypatch.context() as patch:
        patch.setattr(pcloud, "MAX_DEPTH", 1)
        assert client.post(RESOLVE, json=SHARE, headers=ORIGIN).status_code == 413
    provider.metadata = {
        "name": "List",
        "isfolder": True,
        "contents": [{"name": "Only.txt", "fileid": 99}],
    }
    result = client.post(RESOLVE, json=SHARE, headers=ORIGIN)
    assert result.json()["files"] == [] and result.json()["skipped"] == 1
    provider.metadata = FILE
    response = client.post(
        IMPORT, json={**SHARE, "game_id": None, "fileid": str(FILE["fileid"])}, headers=ORIGIN
    )
    assert response.status_code == 201 and response.json()["game_id"] is None


def test_bad_upstream_responses_cannot_redirect_or_return_markup(accounts, provider, monkeypatch):
    client, _ = accounts
    login(client)
    payload = {**SHARE, "game_id": new_game(client), "fileid": "3"}
    for response in [
        httpx.Response(302, headers={"Location": "https://attacker.example/file.mp4"}),
        httpx.Response(200, headers={"Content-Type": "text/html"}, content=b"12345678"),
    ]:

        def handle(service, request):
            if request.method == "GET":
                assert request.url.host == "c63.pcloud.com"
                return response
            return Provider.handle(service, request)

        with monkeypatch.context() as patch:
            patch.setattr(provider, "handle", lambda req: handle(provider, req))
            assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 502
        assert not list(config.MEDIA_ROOT.iterdir())
        assert not client.get("/api/films").json()
