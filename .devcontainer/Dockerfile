FROM node:24-bookworm-slim AS node
FROM python:3.12-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s /usr/local/lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
    && apt-get update && apt-get install -y --no-install-recommends git curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --shell /bin/bash --uid 1000 vscode \
    && mkdir -p /home/vscode/.codex /home/vscode/.vscode-server \
    && chown -R vscode:vscode /home/vscode/.codex /home/vscode/.vscode-server
ENV PATH="/home/vscode/.venv/bin:${PATH}" PYTHONDONTWRITEBYTECODE=1
USER vscode
RUN mkdir -p /home/vscode/.copilot /home/vscode/.claude
WORKDIR /workspace
