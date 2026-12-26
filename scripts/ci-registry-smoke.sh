#!/usr/bin/env bash
# Disposable production-image smoke. Never reads the deployment .env or its volumes.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${FILMHUB_IMAGE_PREFIX:?Set the locally built image prefix}"
: "${FILMHUB_IMAGE_TAG:?Set the locally built image tag}"
project="filmhub-ci-${GITHUB_RUN_ID:-local}-$$"
fixture=$(mktemp)
chmod 600 "$fixture"
export POSTGRES_VOLUME_NAME="${project}-postgres"
export FILM_VOLUME_NAME="${project}-films"
export API_PORT=18080 WEB_PORT=13000
export POSTGRES_PASSWORD=ci_disposable_password
export FILMHUB_ORIGIN=http://127.0.0.1:13000
export AUTH_COOKIE_SECURE=false
export API_PUBLIC_URL=http://127.0.0.1:18080
# Explicit --env-file suppresses automatic discovery of any real .env.
printf '%s\n' 'POSTGRES_PASSWORD=ci_disposable_password' 'FILMHUB_ORIGIN=http://127.0.0.1:13000' > "$fixture"
compose=(docker compose --project-name "$project" --env-file "$fixture" -f compose.registry.yaml)
cleanup() {
  code=$?
  trap - EXIT
  if (( code != 0 )); then
    # Status only: application logs/config may contain sensitive values.
    "${compose[@]}" ps --all || true
  fi
  "${compose[@]}" down --volumes --remove-orphans || true
  rm -f "$fixture"
  exit "$code"
}
trap cleanup EXIT
# Config-only validation never starts services or touches existing volumes.
docker compose --env-file "$fixture" -f compose.yaml config --quiet
docker compose --env-file "$fixture" -f compose.yaml -f compose.accounts.yaml config --quiet
docker compose --env-file "$fixture" -f compose.home.yaml config --quiet
docker compose --env-file "$fixture" -f compose.home.yaml -f compose.nginx-network.yaml config --quiet
"${compose[@]}" config --quiet
"${compose[@]}" pull db
"${compose[@]}" up -d --pull never --wait --wait-timeout 180
curl --fail --silent http://127.0.0.1:18080/health/ready > /dev/null
curl --fail --silent http://127.0.0.1:13000/health > /dev/null
python - <<'PY'
import json
import urllib.error
import urllib.request


def get(url):
    with urllib.request.urlopen(url, timeout=10) as response:
        return json.load(response)


assert get('http://127.0.0.1:18080/auth/status')['mode'] == 'accounts'
assert get('http://127.0.0.1:13000/config') == {'apiUrl': 'http://127.0.0.1:18080'}
try:
    get('http://127.0.0.1:18080/api/films')
except urllib.error.HTTPError as error:
    assert error.code == 401, error.code
else:
    raise AssertionError('Anonymous film access was accepted')
PY
"${compose[@]}" exec -T backend python - <<'PY'
from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import text
from app.db import engine

heads = set(ScriptDirectory.from_config(Config('alembic.ini')).get_heads())
with engine.connect() as connection:
    applied = set(connection.execute(text('SELECT version_num FROM alembic_version')).scalars())
assert applied == heads, (applied, heads)
PY
printf 'Production image smoke passed.\n'

if [[ ${1:-} == --browser ]]; then
  # Create only in this run's empty database. Pipe the random credentials
  # directly to the real browser check, never to the logs or command line.
  "${compose[@]}" exec -T backend python - <<'PYTHON' | node scripts/check-password-change.cjs
import json
import secrets
from uuid import uuid4

from sqlalchemy import select
from app.account_models import INITIAL_TEAM, Membership, Team, User
from app.accounts import password_hash
from app.db import SessionLocal

player = str(uuid4())
password = secrets.token_urlsafe(24)
with SessionLocal.begin() as db:
    if db.scalar(select(User.id).limit(1)) is not None or not db.get(Team, INITIAL_TEAM):
        raise SystemExit("Password smoke requires an empty, migrated CI stack.")
    db.add(User(id=player, email=f"ci-{player}@example.test", name="Smoke Player",
                password_hash=password_hash(password)))
    db.flush()
    db.add(Membership(id=str(uuid4()), user_id=player, team_id=INITIAL_TEAM, role="player"))
print(json.dumps({"id": player, "password": password}))
PYTHON
  NAVIGATION_BASE_URL="http://127.0.0.1:$WEB_PORT" node --test scripts/check-navigation.cjs
  if [[ ${2:-} == --backup && ${GITHUB_ACTIONS:-} == true ]]; then
    # Reading Docker's host-side volume mountpoint requires root on Linux.
    sudo -n /usr/bin/python3 -I deploy/backup/ci_smoke.py "$project"
  fi
fi
