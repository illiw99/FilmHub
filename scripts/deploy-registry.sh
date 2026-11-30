#!/usr/bin/env bash
# Run on the server in the configured deployment directory. Never source .env.
set -euo pipefail
tag=${1:?Usage: scripts/deploy-registry.sh sha-FULL_COMMIT_OR_vX.Y.Z}
if [[ ! "$tag" =~ ^sha-[0-9a-f]{40}$ && ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo 'Expected sha- followed by 40 lowercase hex digits, or vX.Y.Z' >&2
  exit 2
fi
# Use the same override format for deployment and later manual Compose commands.
override=$(mktemp .env.deploy.XXXXXX)
trap 'unlink "$override"' EXIT
printf 'FILMHUB_IMAGE_TAG=%s\n' "$tag" > "$override"
unset FILMHUB_IMAGE_TAG
compose=(docker compose --env-file .env --env-file "$override" -f compose.registry.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" pull
"${compose[@]}" up -d --wait --wait-timeout 180
mv -f -- "$override" .env.deployed
trap - EXIT
printf 'Deployment healthy: %s\n' "$tag"
