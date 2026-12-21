# Contributing

Start with [README.md](README.md), [local setup](docs/local-development.md) and
[the code map](docs/code-map.md).

Unless you explicitly state otherwise, contributions you intentionally submit
for inclusion in Film Hub are licensed under the [Apache License, Version 2.0](LICENSE),
as described in Section 5.

## Working on a change

1. Describe the problem or feature in an issue, including reproduction steps for
   bugs. Discuss substantial changes before implementing them.
2. Create a focused branch. Keep unrelated cleanup in separate commits.
3. Update the relevant code and documentation. Add regression coverage for
   behavior changes, especially authorization, uploads and database integrity.
4. Format and validate the change, then open a pull request explaining the
   resulting behavior, checks performed and any limitations.

The Dev Container installs frontend dependencies and
`backend/requirements-dev.txt`. Outside it, use Python 3.12 and Node.js 24:

```bash
python -m pip install -r backend/requirements-dev.txt
cd frontend
npm ci
```

Run these commands from the repository root:

```bash
bash scripts/format.sh
bash scripts/check.sh
python scripts/check-agents.py
```

`bash scripts/format.sh --check` checks formatting without editing files. Ruff
checks Python for undefined names and unused imports/variables; Prettier formats
the frontend. TypeScript checks also reject unused local declarations and parameters.
Do not run a frontend build alongside a dev server writing to the same `.next`
directory. Browser regression setup is documented in
[local development](docs/local-development.md#browser-navigation-checks).

GitHub Actions runs formatting, application checks and agent configuration checks
on pushes and pull requests. Browser and live Compose checks remain separate.

For Compose changes, also run these from a host with Docker installed:

```bash
docker compose config --quiet
docker compose -f compose.yaml -f .devcontainer/compose.devcontainer.yaml config --quiet
```

## Code organization

- `frontend/app/` contains App Router entry points and global styles. Feature
  modules live under `frontend/features/`, reusable UI under `frontend/components/`,
  and locale and data contracts under `frontend/lib/`. Authenticated requests use
  `frontend/lib/api-client.ts`.
- `backend/app/` contains the API, account services, database models and worker.
  Keep team access checks consistent across reads, mutations and media requests.
- `backend/migrations/versions/` is append-only schema history. Add a reviewed
  migration for schema changes rather than editing an applied migration.
- `backend/tests/` uses disposable storage. Never point tests at a real library.
- `docs/` explains workflows; update `docs/code-map.md` when responsibilities move.

Preserve direct browser-to-API uploads and streaming, exact CORS origins,
localhost-only development bindings and persistent storage. Do not include
credentials, personal data, local databases, editor state or footage in commits.
Use `.env.example` and `.env.home.example` to describe configuration.

## Pull request checklist

- Explain what a user or contributor can do differently after the change.
- List checks actually run and report skipped or unavailable checks.
- Describe migration or operational steps when needed.
- Keep generated build output and unrelated files out of the diff.

See [SECURITY.md](SECURITY.md) for privately reporting vulnerabilities.

## UI consistency

Use the [UI style guide](docs/style-guide.md) and review the [UI audit](docs/ui-audit.md) before introducing new visual patterns.
