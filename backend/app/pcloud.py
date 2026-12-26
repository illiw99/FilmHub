"""Read-only public pCloud shares. Never accept a client-supplied download URL."""

from collections.abc import Callable
from contextlib import contextmanager
from email.utils import parsedate_to_datetime
import json
from hashlib import sha256
from pathlib import Path
import re
from time import monotonic, sleep, time
from typing import BinaryIO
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
ATTEMPTS = 3
RESOLVE_TIMEOUT = 40
IMPORT_TIMEOUT = 540
UNAVAILABLE = "Could not reach pCloud. Try again."
INCOMPLETE = "Incomplete pCloud download. Try again."


class Share(BaseModel, extra="forbid"):
    link: str = Field(min_length=8, max_length=2048, repr=False)
    password: SecretStr | None = Field(default=None, max_length=1024)


class Import(Share):
    skip_duplicates: bool = False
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


class TemporaryFailure(Exception):
    """Only raised for safe-to-repeat provider reads, never a Film Hub write."""

    def __init__(self, detail=UNAVAILABLE, retry_after=None):
        self.detail = detail
        self.retry_after = retry_after


def retry_delay(value: str | None) -> float:
    if not value:
        return 0
    try:
        if value.isascii() and value.isdigit():
            return float(value)
        return max(0, parsedate_to_datetime(value).timestamp() - time())
    except (ValueError, TypeError, OverflowError, OSError):
        return 0


def check_response(response):
    if response.status_code in {408, 429, 500, 502, 503, 504}:
        raise TemporaryFailure(retry_after=response.headers.get("retry-after"))
    response.raise_for_status()


def remaining(deadline):
    seconds = deadline - monotonic()
    if seconds <= 0:
        raise HTTPException(504, "The pCloud video download timed out.")
    return seconds


def retry_read(operation: Callable, deadline: float):
    for attempt in range(ATTEMPTS):
        remaining(deadline)
        try:
            return operation()
        except (httpx.NetworkError, httpx.TimeoutException, httpx.RemoteProtocolError):
            failure = TemporaryFailure()
        except TemporaryFailure as error:
            failure = error
        except (httpx.HTTPError, ValueError, RecursionError):
            # Invalid payloads and non-transient statuses are terminal. Never
            # relay a provider error, signed URL or credential to the caller.
            raise HTTPException(502, UNAVAILABLE) from None
        delay = max(0.5 * 2**attempt, retry_delay(failure.retry_after))
        # Never retry sooner than instructed, or spend the rest of the upload
        # window waiting on a provider that asked us to come back much later.
        if attempt + 1 == ATTEMPTS or delay > 10 or delay >= remaining(deadline):
            raise HTTPException(502, failure.detail) from None
        sleep(delay)


def timeout(deadline):
    seconds = remaining(deadline)
    return httpx.Timeout(min(20, seconds), connect=min(6, seconds))


def api_request(client, method, params, deadline):
    # These POSTs only read pCloud metadata. Never expose the code/password
    # in URLs or access logs, or replay a Film Hub import request.
    def request():
        with client.stream(
            "POST", "/" + method, data=params, timeout=timeout(deadline)
        ) as response:
            check_response(response)
            data = bytearray()
            for chunk in response.iter_bytes():
                remaining(deadline)
                if len(data) + len(chunk) > MAX_METADATA:
                    raise HTTPException(
                        413, "This pCloud share is too large. Share a smaller folder."
                    )
                data.extend(chunk)
        result = json.loads(data)
        if not isinstance(result, dict):
            raise ValueError
        if result.get("result") == 5002:  # No servers available
            raise TemporaryFailure()
        if result.get("result") != 0:
            if result.get("result") == 2258 or "password" in str(result.get("error")).lower():
                if "linkpassword" in params:
                    raise HTTPException(400, "Incorrect pCloud password.")
                raise HTTPException(400, "pCloud password required.")
            raise HTTPException(400, "Could not open this pCloud link.")
        return result

    return retry_read(request, deadline)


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


def download_urls(client, params, deadline, fileid=None):
    data = {**params, "forcedownload": 1}
    if fileid:
        data["fileid"] = fileid
    result = api_request(client, "getpublinkdownload", data, deadline)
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
        raise HTTPException(502, UNAVAILABLE)
    servers = []
    for host in hosts:
        if (
            isinstance(host, str)
            and re.fullmatch(r"[a-z0-9-]+\.pcloud\.com", host)
            and host not in servers
        ):
            servers.append(host)
            if len(servers) == ATTEMPTS:
                break
    if not servers:
        raise HTTPException(502, UNAVAILABLE)
    return (f"https://{host}{path}" for host in servers)


@contextmanager
def open_share(share: Share, deadline: float):
    host, params = credentials(share)
    with httpx.Client(base_url=f"https://{host}", follow_redirects=False) as client:
        info = api_request(client, "showpublink", params, deadline)
        try:
            manifest = videos(info.get("metadata"))
        except (ValueError, RecursionError):
            raise HTTPException(502, UNAVAILABLE) from None
        # The caller also runs its database transaction here. Do not label
        # errors from that transaction as provider failures.
        yield client, params, manifest


def resolve(share: Share):
    deadline = monotonic() + RESOLVE_TIMEOUT
    try:
        with open_share(share, deadline) as (client, params, result):
            # Keep the optional direct download for existing public single-file clients.
            if not result["folder"] and result["files"] and not share.password:
                result.update(
                    url=next(download_urls(client, params, deadline)), filename=result["name"]
                )
            return result
    except HTTPException as error:
        if error.status_code != 504:
            raise
        # The user is still browsing, not downloading a video yet.
        raise HTTPException(504, UNAVAILABLE) from None


def write_video(response, expected: int | None, target: BinaryIO, deadline: float):
    check_response(response)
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
    digest = sha256()
    total = 0
    for chunk in response.iter_bytes():
        remaining(deadline)
        total += len(chunk)
        if total > config.MAX_UPLOAD_BYTES:
            raise HTTPException(413, "Video exceeds the configured upload limit.")
        if expected is not None and total > expected:
            raise HTTPException(502, INCOMPLETE)
        target.write(chunk)
        digest.update(chunk)
    remaining(deadline)
    if not total or (expected is not None and total != expected) or (size >= 0 and size != total):
        raise TemporaryFailure(INCOMPLETE)
    return digest.hexdigest()


@contextmanager
def download(share: Import):
    # Resolve again at transfer time. Never import another share's file, trust a
    # browser-provided media name/size or reuse an expired temporary download.
    deadline = monotonic() + IMPORT_TIMEOUT
    with open_share(share, deadline) as (client, params, result):
        file = next((f for f in result["files"] if f["fileid"] == share.fileid), None)
        if not file:
            raise HTTPException(404, "Video no longer available. Open the link again.")
        if (file["size"] or 0) > config.MAX_UPLOAD_BYTES:
            raise HTTPException(413, "Video exceeds the configured upload limit.")

        def write_to(target: BinaryIO):
            urls = iter(())

            def transfer():
                nonlocal urls
                url = next(urls, None)
                if url is None:
                    urls = download_urls(
                        client, params, deadline, share.fileid if result["folder"] else None
                    )
                    url = next(urls)
                # Reuse the exclusive, uncommitted file, not any partial bytes.
                target.seek(0)
                target.truncate()
                with client.stream(
                    "GET", url, headers={"Accept-Encoding": "identity"}, timeout=timeout(deadline)
                ) as response:
                    return write_video(response, file["size"], target, deadline)

            return retry_read(transfer, deadline)

        yield file["name"], write_to
