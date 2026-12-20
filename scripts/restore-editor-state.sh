#!/usr/bin/env bash
set -euo pipefail
backup_root=/workspace/.devcontainer/editor-state-backup
restore_state() {
  local source_dir="$1" target_dir="$2"
  if [[ -d "$source_dir" && ! -e "$target_dir/.filmhub-state-restored" ]]; then
    mkdir -p "$target_dir"
    if [[ "$target_dir" == /home/vscode/.codex ]] && mountpoint -q "$target_dir/AGENTS.md"; then
      # The host instruction file is read-only. Restore every other entry,
      # including hidden files, without attempting to replace the mount.
      find "$source_dir" -mindepth 1 -maxdepth 1 ! -name AGENTS.md -exec cp -at "$target_dir" -- {} +
    else
      cp -a "$source_dir/." "$target_dir/"
    fi
    touch "$target_dir/.filmhub-state-restored"
    echo "Restored editor state to $target_dir"
  fi
}
restore_state "$backup_root/codex" /home/vscode/.codex
# Restore saved user state only. Machine contains live connection tokens owned
# by the current VS Code server and must never be copied across containers.
restore_state "$backup_root/vscode-data/User" /home/vscode/.vscode-server/data/User
