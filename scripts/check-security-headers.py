"""Check the dedicated Film Hub HTTPS endpoint without printing cookies or response bodies."""

import argparse
import base64
import getpass
import re
from http.client import HTTPException, HTTPSConnection
from urllib.parse import urlsplit


def check_headers(headers):
    expected = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
    }
    for key, value in expected.items():
        if headers.get_all(key) != [value]:
            yield f"expected one {key}: {value}"
    if "X-Powered-By" in headers:
        yield "unexpected X-Powered-By"

    hsts = headers.get_all("Strict-Transport-Security", [])
    if len(hsts) != 1 or "," in hsts[0]:
        yield "expected one Strict-Transport-Security header"
    else:
        ages = [
            part.strip()
            for part in hsts[0].split(";")
            if part.partition("=")[0].strip().lower() == "max-age"
        ]
        if len(ages) != 1 or not re.fullmatch(r"max-age\s*=\s*[1-9][0-9]*", ages[0], re.IGNORECASE):
            yield "expected exactly one positive HSTS max-age"

    for header, required in (
        (
            "Content-Security-Policy",
            ("frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'"),
        ),
        (
            "Content-Security-Policy-Report-Only",
            ("script-src 'self'", "report-uri /__filmhub-csp-report"),
        ),
    ):
        policies = headers.get_all(header, [])
        if len(policies) != 1 or "," in policies[0]:
            yield f"expected one {header}"
            continue
        # A later duplicate does not override the first directive in a browser.
        directives = {}
        for part in policies[0].split(";"):
            if not part.strip():
                continue
            name, *values = part.split()
            name = name.lower()
            if name in directives:
                yield f"duplicate {header} directive: {name}"
            directives[name] = values
        for directive in required:
            name, value = directive.split()
            if directives.get(name) != [value]:
                yield f"expected {header} directive: {directive}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="Film Hub origin, e.g. https://film.example.com")
    parser.add_argument(
        "--basic-user", help="Prompt for the HTTPS proxy password (Basic Auth only)"
    )
    args = parser.parse_args()
    site = urlsplit(args.origin)
    if (
        site.scheme != "https"
        or not site.hostname
        or site.username is not None
        or site.path not in ("", "/")
        or site.query
        or site.fragment
    ):
        parser.error("Provide only an HTTPS origin without credentials, path, query or fragment.")
    headers = {}
    if args.basic_user:
        password = getpass.getpass("Proxy password: ")
        token = base64.b64encode(f"{args.basic_user}:{password}".encode()).decode()
        headers["Authorization"] = f"Basic {token}"

    failed = False
    # Do not follow redirects: each response must have the intended status and policy.
    for path, status in (
        ("/", 200),
        ("/backend/auth/session", 200),
        ("/filmhub-header-check-not-found", 404),
        ("/backend/filmhub-header-check-not-found", 404),
        ("/__filmhub-csp-report", 405),
    ):
        connection = HTTPSConnection(site.hostname, site.port, timeout=10)
        try:
            connection.request("GET", path, headers=headers)
            response = connection.getresponse()
            issues = list(check_headers(response.headers))
            if response.status != status:
                issues.append(f"expected HTTP {status}")
            print(f"{response.status} {path}: {'; '.join(issues) if issues else 'OK'}")
            failed |= bool(issues)
        except (HTTPException, OSError) as exc:
            print(f"{path}: {exc}")
            failed = True
        finally:
            connection.close()
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
