#!/bin/sh
set -eu
[ ! -e STOP ] && [ ! -e .env ] || exit 1
for tool in node npm git docker terraform; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool" >&2; exit 1; }
done
[ -f selfhost/config-check.mjs ] && [ -f docker-compose.yml ] || {
  echo 'Run preflight from the CISOKit repository root.' >&2; exit 1;
}
docker compose version >/dev/null || { echo 'Docker Compose is required.' >&2; exit 1; }
# A release archive has no Git metadata. Check isolation only for a checkout.
if [ -e .git ]; then
  remotes=$(git remote)
  [ -z "$remotes" ] || { echo 'Review requires an isolated repository.' >&2; exit 1; }
fi
if [ -f .local-review/identity-selection.json ]; then node selfhost/config-check.mjs; fi
docker info --format '{{.ServerVersion}}' >/dev/null
docker compose config --quiet
terraform -chdir=deploy/aws fmt -check
terraform -chdir=deploy/aws init -backend=false -input=false -lockfile=readonly -no-color >/dev/null
terraform -chdir=deploy/aws validate -no-color
echo 'Preflight passed. No AWS resources changed.'
