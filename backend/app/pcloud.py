"""Read-only public pCloud shares. Never accept a client-supplied download URL."""

from collections.abc import Iterator
from contextlib import contextmanager
import json
from pathlib import Path
import re
from time import monotonic
from urllib.parse import parse_qs, urlsplit

from fastapi import HTTPException
import httpx
from pydantic import BaseModel, Field, SecretStr

from . import config

REGIONS = {
    "u.pcloud.link": "api.pcloud.com",
    "e.pcloud.link": "eapi.pcloud.com",
    "my.pcloud.com": "api.pcloud.com",
    "my.pcloud.eu": "eapi.pcloud.com",
}
TYPES = {".mp4": "video/mp4", ".webm": "video/webm"}
MAX_METADATA = 8 * 1024 * 1024
MAX_ENTRIES = 10_000
MAX_DEPTH = 32


class Share(BaseModel, extra="forbid"):
    link: str = Field(min_length=8, max_length=2048, repr=False)
    password: SecretStr | None = Field(default=None, max_length=1024)


class Import(Share):
    game_id: str | None = Field(min_length=1, max_length=36)
    fileid: str = Field(pattern=r"^(single|[0-9]{1,20})$")


def credentials(share: Share):
    try:
        parsed = urlsplit(share.link.strip())
        host = REGIONS.get(parsed.hostname)
        valid = host and parsed.scheme == "https" and parsed.netloc.lower() == parsed.hostname
    except ValueError:
        valid = False
    if not valid:
        raise HTTPException(400, "Enter a public pCloud link.")
    code = (parse_qs(parsed.query).get("code") or parse_qs(parsed.fragment).get("code") or [""])[0]
    if not code and parsed.path.strip("/") not in {"publink/show", ""}:
        code = parsed.path.strip("/").split("/")[-1]
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,256}", code):
        raise HTTPException(400, "The pCloud link does not contain a valid share code.")
    params = {"code": code}
    if share.password:
        params["linkpassword"] = share.password.get_secret_value()
    return host, params


def api_request(client, method, params):
    # POST body only: keep the share code and password out of URLs and access logs.
    with client.stream("POST", "/" + method, data=params) as response:
        response.raise_for_status()
        data = bytearray()
        for chunk in response.iter_bytes(65536):
            if len(data) + len(chunk) > MAX_METADATA:
                raise HTTPException(413, "This pCloud share is too large. Share a smaller folder.")
            data.extend(chunk)
    result = json.loads(data)
    if not isinstance(result, dict):
        raise ValueError
    if result.get("result") != 0:
        if result.get("result") == 2258 or "password" in str(result.get("error")).lower():
            if "linkpassword" in params:
                raise HTTPException(400, "Incorrect pCloud password.")
            raise HTTPException(400, "pCloud password required.")
        raise HTTPException(400, "Could not open this pCloud link.")
    return result


def videos(root):
    """Flatten the provider's recursive tree without treating display names as paths."""
    files = []
    skipped = 0
    seen = set()
    count = 0
    characters = 0

    def visit(entry, folders):
        nonlocal skipped, count, characters
        count += 1
        if count > MAX_ENTRIES or len(folders) > MAX_DEPTH:
            raise HTTPException(413, "This pCloud share is too large. Share a smaller folder.")
        if not isinstance(entry, dict):
            raise ValueError
        name = entry.get("name")
        if not isinstance(name, str) or not name or len(name) > 1024 or "\x00" in name:
            raise ValueError
        if "/" in name or any(ord(char) < 32 for char in name):
            raise ValueError
        if entry.get("isfolder"):
            contents = entry.get("contents", [])
            if not isinstance(contents, list):
                raise ValueError
            children = folders if entry is root else [*folders, name]
            for child in contents:
                visit(child, children)
            return
        size = entry.get("size")
        if size is not None and (type(size) is not int or size < 0):
            raise ValueError
        if Path(name).suffix.lower() not in TYPES or size == 0:
            skipped += 1
            return
        fileid = str(entry.get("fileid", "single" if entry is root else ""))
        if not re.fullmatch(r"single|[0-9]{1,20}", fileid) or fileid in seen:
            raise ValueError
        # A long folder name is repeated for each of its files in the manifest.
        characters += len(name) + sum(map(len, folders))
        if characters > MAX_METADATA:
            raise HTTPException(413, "This pCloud share is too large. Share a smaller folder.")
        seen.add(fileid)
        files.append(dict(fileid=fileid, name=name, folders=folders, size=size))

    visit(root, [])
    return dict(name=root["name"], folder=bool(root.get("isfolder")), files=files, skipped=skipped)


def download_url(client, params, fileid=None):
    data = {**params, "forcedownload": 1}
    if fileid:
        data["fileid"] = fileid
    result = api_request(client, "getpublinkdownload", data)
    hosts = result.get("hosts")
    path = result.get("path")
    if (
        not isinstance(hosts, list)
        or not isinstance(path, str)
        or not path.startswith("/")
        or path.startswith("//")
        or "\\" in path
        or any(ord(char) < 32 for char in path)
    ):
        raise ValueError
    for host in hosts:
        if isinstance(host, str) and re.fullmatch(r"[a-z0-9-]+\.pcloud\.com", host):
            return f"https://{host}{path}"
    raise ValueError


@contextmanager
def open_share(share: Share):
    host, params = credentials(share)
    try:
        with httpx.Client(
            base_url=f"https://{host}",
            timeout=httpx.Timeout(20, connect=6),
            follow_redirects=False,
        ) as client:
            info = api_request(client, "showpublink", params)
            yield client, params, videos(info.get("metadata"))
    except (httpx.HTTPError, ValueError, RecursionError):
        raise HTTPException(502, "Could not reach pCloud. Try again.") from None


def resolve(share: Share):
    with open_share(share) as (client, params, result):
        # Keep the optional direct download for existing public single-file clients.
        if not result["folder"] and result["files"] and not share.password:
            result.update(url=download_url(client, params), filename=result["name"])
        return result


def read_video(response, expected: int | None) -> Iterator[bytes]:
    response.raise_for_status()
    media_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
    if media_type.startswith("text/") or media_type in {"application/json", "application/xml"}:
        raise ValueError
    size = int(response.headers.get("content-length", "-1"))
    if size > config.MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Video exceeds the configured upload limit.")
    if (
        response.status_code != 200
        or response.headers.get("content-encoding", "identity") != "identity"
    ):
        raise ValueError
    total = 0
    deadline = monotonic() + 540
    for chunk in response.iter_bytes(1024 * 1024):
        total += len(chunk)
        if monotonic() > deadline:
            raise HTTPException(504, "The pCloud video download timed out.")
        yield chunk
    if not total or (expected is not None and total != expected) or (size >= 0 and size != total):
        raise HTTPException(502, "Incomplete pCloud download. Try again.")


@contextmanager
def download(share: Import):
    # Resolve again at transfer time. Never import another share's file, trust a
    # browser-provided media name/size or reuse an expired temporary download.
    with open_share(share) as (client, params, result):
        file = next((f for f in result["files"] if f["fileid"] == share.fileid), None)
        if not file:
            raise HTTPException(404, "Video no longer available. Open the link again.")
        if (file["size"] or 0) > config.MAX_UPLOAD_BYTES:
            raise HTTPException(413, "Video exceeds the configured upload limit.")
        url = download_url(client, params, share.fileid if result["folder"] else None)
        with client.stream("GET", url, headers={"Accept-Encoding": "identity"}) as response:
            yield file["name"], read_video(response, file["size"])
