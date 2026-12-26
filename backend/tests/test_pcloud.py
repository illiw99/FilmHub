"""Simulate share APIs and CDNs, never access a real share in tests."""

from hashlib import sha256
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
    service.delays = []
    monkeypatch.setattr(pcloud, "sleep", service.delays.append)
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
    assert not provider.delays and len(provider.calls) == 2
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


def test_temporary_metadata_and_link_failures_recover_during_one_request(accounts, provider):
    client, _ = accounts
    login(client)
    provider.metadata = FILE
    responses = iter(
        [
            httpx.ConnectTimeout("temporary"),
            httpx.Response(429, headers={"Retry-After": "2"}),
            httpx.Response(200, json={"result": 0, "metadata": FILE}),
            httpx.Response(200, json={"result": 5002}),
            httpx.Response(503),
            httpx.Response(200, json=CDN),
        ]
    )

    def handle(request):
        provider.calls.append(request.url.path)
        result = next(responses)
        if isinstance(result, Exception):
            raise result
        return result

    provider.handle = handle
    response = client.post(RESOLVE, json=PUBLIC_FILE, headers=ORIGIN)
    assert response.status_code == 200
    assert response.json()["url"] == "https://c63.pcloud.com/publink/file.mp4"
    assert provider.calls == ["/showpublink"] * 3 + ["/getpublinkdownload"] * 3
    assert provider.delays == [0.5, 2, 0.5, 1]


def test_retry_limit_and_terminal_provider_responses(accounts, provider):
    client, _ = accounts
    login(client)
    for result, status, count in [
        (httpx.Response(408), 502, 3),
        (httpx.Response(429, headers={"Retry-After": "600"}), 502, 1),
        (httpx.Response(403), 502, 1),
        (httpx.Response(200, json={"result": 4000}), 400, 1),
        (httpx.Response(200, json={"result": 2009}), 400, 1),
        (httpx.Response(200, content=b"not JSON"), 502, 1),
    ]:
        calls = []

        def handle(request):
            calls.append(request)
            return result

        provider.handle = handle
        response = client.post(RESOLVE, json=PROTECTED, headers=ORIGIN)
        assert response.status_code == status
        assert len(calls) == count
        assert "fakeCode" not in response.text and PROTECTED["password"] not in response.text
    assert provider.delays == [0.5, 1]


class InterruptedVideo(httpx.SyncByteStream):
    def __iter__(self):
        yield b"partial!"
        raise httpx.ReadError("connection dropped")


def test_retry_uses_alternate_server_then_fresh_link_without_duplicate_writes(accounts, provider):
    client, sessions = accounts
    login(client)
    provider.password = PROTECTED["password"]
    game_id = new_game(client)
    payload = {**PROTECTED, "game_id": game_id, "fileid": "3"}
    links = iter(
        [
            {
                **CDN,
                "hosts": ["invalid.test", "one.pcloud.com", "one.pcloud.com", "two.pcloud.com"],
            },
            {**CDN, "hosts": ["fresh.pcloud.com"], "path": "/refreshed"},
        ]
    )
    downloads = []

    def handle(request):
        if request.method == "POST":
            if request.url.path == "/getpublinkdownload":
                provider.download = next(links)
            return Provider.handle(provider, request)
        assert not request.content
        downloads.append(str(request.url))
        if len(downloads) == 1:
            return httpx.Response(200, stream=InterruptedVideo())
        if len(downloads) == 2:
            return httpx.Response(200, content=b"short")
        return httpx.Response(200, content=provider.content)

    provider.handle = handle

    result = client.post(IMPORT, json=payload, headers=ORIGIN)
    assert result.status_code == 201 and result.json()["size_bytes"] == 8
    assert downloads == [
        "https://one.pcloud.com/publink/file.mp4",
        "https://two.pcloud.com/publink/file.mp4",
        "https://fresh.pcloud.com/refreshed",
    ]
    assert provider.delays == [0.5, 1]
    assert [r.url.path for r in provider.calls] == [
        "/showpublink",
        "/getpublinkdownload",
        "/getpublinkdownload",
    ]
    with sessions() as db:
        film = db.scalars(select(Film).filter_by(game_id=game_id)).one()
        event = db.scalars(select(Audit).filter_by(action="film.upload")).one()
        assert event.target == film.id == result.json()["id"]
        assert film.source_sha256 == sha256(provider.content).hexdigest()
        assert list(config.MEDIA_ROOT.iterdir()) == [config.MEDIA_ROOT / film.filename]
        assert (config.MEDIA_ROOT / film.filename).read_bytes() == provider.content


def test_interrupted_download_cleanup_and_revalidation_after_retry(accounts, provider):
    client, sessions = accounts
    login(client)
    payload = {**SHARE, "game_id": new_game(client), "fileid": "3"}
    downloads = []

    def handle(request):
        if request.method == "POST":
            return Provider.handle(provider, request)
        downloads.append(request)
        if len(downloads) <= 4:
            return httpx.Response(200, stream=InterruptedVideo())
        with sessions.begin() as db:
            db.get(Membership, "admin").role = "player"
        return httpx.Response(200, content=provider.content)

    provider.handle = handle

    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 502
    assert len(downloads) == 3 and not list(config.MEDIA_ROOT.iterdir())
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 403
    assert len(downloads) == 5 and not list(config.MEDIA_ROOT.iterdir())
    assert not client.get("/api/films").json()
    with sessions() as db:
        assert not db.scalar(select(Audit).filter_by(action="film.upload"))


def test_automatic_recovery_keeps_one_import_deadline(accounts, provider, monkeypatch):
    client, _ = accounts
    login(client)
    payload = {**SHARE, "game_id": new_game(client), "fileid": "3"}
    clock = 0
    monkeypatch.setattr(pcloud, "monotonic", lambda: clock)
    downloads = []

    def handle(request):
        nonlocal clock
        if request.method == "POST":
            return Provider.handle(provider, request)
        downloads.append(request)
        if len(downloads) == 1:
            clock += pcloud.IMPORT_TIMEOUT - 4
            return httpx.Response(504)
        assert request.extensions["timeout"]["read"] == 4
        clock += 5
        return httpx.Response(200, content=provider.content)

    provider.handle = handle
    assert client.post(IMPORT, json=payload, headers=ORIGIN).status_code == 504
    assert len(downloads) == 2 and not list(config.MEDIA_ROOT.iterdir())


def test_resolve_link_and_manifest_share_deadline(accounts, provider, monkeypatch):
    client, _ = accounts
    login(client)
    clock = 0
    monkeypatch.setattr(pcloud, "monotonic", lambda: clock)
    requests = []

    def handle(request):
        nonlocal clock
        requests.append(request.url.path)
        if request.url.path == "/showpublink":
            clock += pcloud.RESOLVE_TIMEOUT - 2
            return httpx.Response(200, json={"result": 0, "metadata": FILE})
        assert request.extensions["timeout"]["read"] == 2
        clock += 3
        return httpx.Response(200, json=CDN)

    provider.handle = handle
    response = client.post(RESOLVE, json=PUBLIC_FILE, headers=ORIGIN)
    assert response.status_code == 504
    assert response.json() == {"detail": "Could not reach pCloud. Try again."}
    assert requests == ["/showpublink", "/getpublinkdownload"]


def test_upload_recovery_matches_content_not_names_across_sources(accounts, provider):
    client, sessions = accounts
    login(client)
    game_id = new_game(client)
    payload = {**SHARE, "game_id": game_id, "fileid": "3", "skip_duplicates": True}
    original = client.post(IMPORT, json=payload, headers=ORIGIN)
    assert original.status_code == 201
    assert "source_sha256" not in original.json()
    # Simulate the client losing the success and retrying an entire download.
    retry = client.post(IMPORT, json=payload, headers=ORIGIN)
    assert retry.status_code == 200
    assert retry.json() == {**client.get("/api/films").json()[0], "duplicate": True}
    assert retry.json()["id"] == original.json()["id"]

    def local(data, name="renamed.mp4"):
        return client.post(
            "/api/films",
            files={"video": (name, data, "video/mp4")},
            data={"title": "New title", "game_id": game_id, "skip_duplicates": "true"},
            headers=ORIGIN,
        )

    renamed = local(provider.content)
    assert renamed.status_code == 200 and renamed.json() == retry.json()
    assert len(list(config.MEDIA_ROOT.iterdir())) == 1
    with sessions() as db:
        event = db.scalars(select(Audit).filter_by(action="film.upload")).one()
        assert event.target == original.json()["id"]
        assert db.scalars(select(Film).filter_by(game_id=game_id)).one().title == "training"
    # Same name and size but different bytes, including differences after the first chunk.
    prefix = b"x" * (1024 * 1024)
    for position, tail in enumerate((b"a", b"b"), 2):
        result = local(prefix + tail)
        assert result.status_code == 201 and result.json()["position"] == position
        assert local(prefix + tail).json()["id"] == result.json()["id"]
    assert len(list(config.MEDIA_ROOT.iterdir())) == 3


def test_duplicate_checks_are_scoped_to_team_and_session_and_ignore_deletions(accounts, provider):
    client, sessions = accounts
    login(client)

    def upload(game_id=None):
        return client.post(
            IMPORT,
            json={**SHARE, "game_id": game_id, "fileid": "3", "skip_duplicates": True},
            headers=ORIGIN,
        )

    for game_id in (new_game(client), new_game(client), None):
        result = upload(game_id)
        assert result.status_code == 201
        repeat = upload(game_id)
        assert repeat.status_code == 200 and repeat.json()["id"] == result.json()["id"]
    with sessions() as db:
        db.get(Film, result.json()["id"]).status = "deleting"
        db.commit()
    assert upload().status_code == 201
    login(client, "other")
    assert upload(game_id="other-game").status_code == 201
    other = upload()
    assert other.status_code == 201
    assert upload().json()["id"] == other.json()["id"]
    assert len(list(config.MEDIA_ROOT.iterdir())) == 6
