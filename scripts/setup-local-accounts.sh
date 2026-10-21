#!/usr/bin/env bash
# Run from a host terminal with Docker access, not the VS Code container terminal.
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is unavailable here. Run this script in your computer's host terminal." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose is unavailable. Start Docker and install/enable Compose." >&2
  exit 1
fi
compose=(docker compose -f compose.yaml -f compose.accounts.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build --wait db backend worker frontend

# Check before requesting credentials, so rerunning setup is safe.
if "${compose[@]}" exec -T backend python -c 'import sys; from sqlalchemy import select; from app.db import SessionLocal; from app.account_models import User
with SessionLocal() as db:
    exists = db.scalar(select(User.id).where(User.is_maintainer.is_(True), User.disabled.is_(False)).limit(1))
    sys.exit(0 if exists else 1)'; then
  echo "An active maintainer already exists. Sign in with that account."
else
  read -r -p "Your maintainer email: " maintainer_email
  read -r -p "Your display name: " maintainer_name
  "${compose[@]}" exec backend python -m app.accounts bootstrap \
    --email "$maintainer_email" --name "$maintainer_name"
fi
echo "Open http://127.0.0.1:3000 (or your configured WEB_PORT)."
echo "Use 127.0.0.1 for both website and API. Sign in, then open Admin console to invite teammates."
echo "For custom WEB_PORT, open http://127.0.0.1:<your WEB_PORT>."
