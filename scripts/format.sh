#!/usr/bin/env bash
# Run from any directory; --check validates without editing files.
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  --check)
    python -m ruff check backend scripts
    python -m ruff format --check backend scripts
    (cd frontend && npm run format:check)
    ;;
  "")
    python -m ruff check backend scripts
    python -m ruff format backend scripts
    (cd frontend && npm run format)
    ;;
  *)
    echo "Usage: bash scripts/format.sh [--check]" >&2
    exit 2
    ;;
esac
