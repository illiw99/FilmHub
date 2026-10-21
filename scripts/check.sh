#!/usr/bin/env bash
# Run in the VS Code Dev Container terminal.
set -euo pipefail
cd "$(dirname "$0")/../backend"
python -m pytest -q
cd ../frontend
npm run typecheck
npm run build
