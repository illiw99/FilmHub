from io import BytesIO

from PIL import Image, PngImagePlugin
from sqlalchemy import select

from app import avatars, config
from app.account_models import ProfileAvatar, User
from test_accounts import ORIGIN, login

pytest_plugins = ("test_api", "test_accounts")

URL = "/api/me/avatar"
HEADERS = {**ORIGIN, "Content-Type": "image/png"}


def photo(image_format="PNG"):
    image = Image.new("RGB", (160, 100), "navy")
    output = BytesIO()
    metadata = PngImagePlugin.PngInfo()
    metadata.add_text("author", "not for publication")
    image.save(output, format=image_format, pnginfo=metadata)
    return output.getvalue()


def test_photo_is_private_and_persists_across_login_and_name_changes(accounts):
    client, sessions = accounts
    payload = photo()
    assert client.get(URL).status_code == 401
    assert client.put(URL, content=payload, headers=HEADERS).status_code == 401
    assert client.delete(URL, headers=ORIGIN).status_code == 401
    assert login(client, "player").json()["avatar_version"] is None
    assert (
        client.put(URL, content=payload, headers={"Content-Type": "image/png"}).status_code == 403
    )
    response = client.put(URL, content=payload, headers=HEADERS)
    assert response.status_code == 200
    version = response.json()["avatar_version"]
    assert client.get("/api/me").json()["avatar_version"] == version
    image = client.get(URL, params={"v": version})
    assert image.headers["cache-control"] == "private, no-store"
    assert image.headers["x-content-type-options"] == "nosniff"
    assert image.headers["content-type"] == "image/png"
    with Image.open(BytesIO(image.content)) as result:
        assert result.size == (256, 256)
        assert not result.info
    assert b"not for publication" not in image.content
    assert client.delete(URL).status_code == 403

    # A same-team maintainer and an account with no team each have their own photo.
    for name in ("admin", "ops"):
        assert login(client, name).json()["avatar_version"] is None
        assert client.get(URL, params={"v": version}).status_code == 404
        assert client.get(URL).status_code == 404
        assert client.put(URL, headers=HEADERS, content=payload).status_code == 200
        assert client.delete(URL, headers=ORIGIN).status_code == 204
        assert client.delete(URL, headers=ORIGIN).status_code == 204
        assert client.get("/api/me").json()["avatar_version"] is None
    with sessions.begin() as db:
        db.get(User, "player").name = "Updated Name"
        assert db.scalars(select(ProfileAvatar.version)).all() == [version]
    assert login(client, "player").json()["avatar_version"] == version
    assert client.get(URL).content == image.content


def test_photo_replacement_and_validation(client, monkeypatch):
    first = client.put(URL, headers=HEADERS, content=photo()).json()["avatar_version"]
    for image_format in ["JPEG", "WEBP"]:
        payload = photo(image_format)
        content_type = "image/" + image_format.lower()
        result = client.put(URL, headers={"Content-Type": content_type}, content=payload)
        assert result.status_code == 200
        assert result.json()["avatar_version"] != first
        assert client.get(URL, params={"v": first}).status_code == 404
        first = result.json()["avatar_version"]

    assert client.put(URL, content=b"", headers=HEADERS).status_code == 422
    assert client.put(URL, content=b"not an image", headers=HEADERS).status_code == 422
    assert client.put(URL, content=photo("JPEG"), headers=HEADERS).status_code == 422
    assert (
        client.put(URL, content=b"<svg/>", headers={"Content-Type": "image/svg+xml"}).status_code
        == 415
    )
    oversized_stream = iter([b"x" * avatars.MAX_BYTES, b"x"])
    assert client.put(URL, content=oversized_stream, headers=HEADERS).status_code == 413
    animated = BytesIO()
    Image.new("RGB", (20, 20), "red").save(
        animated, format="PNG", save_all=True, append_images=[Image.new("RGB", (20, 20), "blue")]
    )
    assert client.put(URL, content=animated.getvalue(), headers=HEADERS).status_code == 422
    monkeypatch.setattr(avatars, "MAX_PIXELS", 100)
    assert client.put(URL, content=photo(), headers=HEADERS).status_code == 422
    assert client.get("/api/me").json()["avatar_version"] == first
    assert client.get(URL).status_code == 200


def test_external_photos_separate_proxy_identities_and_development(client, monkeypatch):
    local = client.put(URL, content=photo(), headers=HEADERS).json()["avatar_version"]
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "fixture")
    headers = {**HEADERS, "X-Filmhub-Proxy-Key": "fixture", "X-Filmhub-User": "dev-coach"}
    assert client.get(URL).status_code == 401
    assert client.get(URL, headers=headers).status_code == 404
    assert client.put(URL, headers=headers, content=photo()).status_code == 200
    assert client.get(URL, headers=headers).status_code == 200
    assert client.get(URL, headers={**headers, "X-Filmhub-User": "other"}).status_code == 404
    assert client.get(URL, headers=headers, params={"v": local}).status_code == 404


def test_maintainer_can_replace_but_never_read_another_members_photo(accounts):
    client, sessions = accounts
    url = "/admin/users/player/avatar"
    params = {"expected_actor_id": "admin", "version": "none"}

    def put(**changes):
        return client.put(url, headers=HEADERS, params={**params, **changes}, content=photo())

    assert put().status_code == 401
    for role in ["other", "player"]:
        login(client, role)
        assert put().status_code == 403
        assert client.delete(url, headers=ORIGIN, params=params).status_code == 403
    login(client)
    assert put(expected_actor_id="ops").status_code == 409
    assert (
        client.put(
            url, headers={"Content-Type": "image/png"}, params=params, content=photo()
        ).status_code
        == 403
    )
    assert client.put(url, headers=HEADERS, params=params, content=b"invalid").status_code == 422
    first = put().json()["avatar_version"]
    assert client.get(url).status_code == 405
    assert client.get(URL, params={"v": first}).status_code == 404
    assert put().status_code == 409
    second = put(version=first).json()["avatar_version"]
    assert second != first
    assert (
        client.delete(url, params={**params, "version": first}, headers=ORIGIN).status_code == 409
    )
    roster = {user["id"]: user for user in client.get("/admin/users").json()}
    assert roster["player"]["avatar_version"] == second
    with sessions() as db:
        saved = db.scalar(select(ProfileAvatar).filter_by(account_id="player"))
        assert saved.version == second
        assert Image.open(BytesIO(saved.image)).size == (256, 256)
    assert (
        client.delete(url, params={**params, "version": second}, headers=ORIGIN).status_code == 204
    )
    login(client, "player")
    assert client.get(URL).status_code == 404
