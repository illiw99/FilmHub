#!/usr/bin/env bash
# Runs on the host before Dev Containers reads the Compose files.
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/init-env.sh

# The only paths interpolated into YAML here are fixed names. Compose resolves
# HOME itself, so spaces and other characters in the host path remain data.
instruction_mount() {
  local target=$1 source
  for source in "$@"; do
    [[ -f "$HOME/$source" && -r "$HOME/$source" ]] || continue
    cat <<MOUNT
      - type: bind
        source: "\${HOME}/$source"
        target: /home/vscode/$target
        read_only: true
        bind:
          create_host_path: false
MOUNT
    return
  done
}

mounts=$(
  if [[ ${HOME:-} == /* ]]; then
    instruction_mount .codex/AGENTS.md
    instruction_mount .copilot/AGENTS.md
    instruction_mount .copilot/copilot-instructions.md .copilot/AGENTS.md
    instruction_mount .claude/AGENTS.md
    instruction_mount .claude/CLAUDE.md .claude/AGENTS.md
  fi
)
# Regenerate even when the last instruction file was removed. Never leave a
# partially written override for another window opening this checkout.
override=.devcontainer/compose.instructions.yaml
temp=$(mktemp "$override.XXXXXX")
trap 'unlink "$temp"' EXIT
if [[ -n "$mounts" ]]; then
  printf 'services:\n  workspace:\n    volumes:\n%s\n' "$mounts" > "$temp"
else
  printf 'services: {workspace: {}}\n' > "$temp"
fi
mv -f "$temp" "$override"
trap - EXIT
