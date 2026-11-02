#!/usr/bin/env bash
set -euo pipefail
cd /workspace
bash scripts/restore-editor-state.sh
python -m venv /home/vscode/.venv
/home/vscode/.venv/bin/python -m pip install -r backend/requirements-dev.txt
cd frontend
npm ci
