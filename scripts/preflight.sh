#!/bin/sh
set -eu
[ ! -e STOP ] || { echo 'STOP is present. Confirm why setup was paused with the operator before retrying.' >&2; exit 1; }
[ ! -e .env ] || { echo 'Move .env to a protected location outside the checkout and load settings in this shell. For generated settings use docker compose --env-file instead.' >&2; exit 1; }
for tool in node npm git docker terraform; do
  command -v "$tool" >/dev/null || { echo "Missing tool: $tool. Install it using the requirements in docs/SELF_HOSTING.md and retry." >&2; exit 1; }
done
[ -f selfhost/config-check.mjs ] && [ -f docker-compose.yml ] || {
  echo 'Run preflight from the CISOKit repository root.' >&2; exit 1;
}
docker compose version >/dev/null || { echo 'Docker Compose is required.' >&2; exit 1; }
# A release archive has no Git metadata. Check isolation only for a checkout.
if [ -e .git ]; then
  remotes=$(git remote)
  [ -z "$remotes" ] || { echo 'Review requires an isolated repository. Use a release archive without Git remotes.' >&2; exit 1; }
fi
if [ -f .local-review/identity-selection.json ]; then node selfhost/config-check.mjs; fi
docker info --format '{{.ServerVersion}}' >/dev/null || { echo 'Start Docker and check docker info before retrying.' >&2; exit 1; }
docker compose config --quiet
terraform -chdir=deploy/aws fmt -check
terraform -chdir=deploy/aws init -backend=false -input=false -lockfile=readonly -no-color >/dev/null
terraform -chdir=deploy/aws validate -no-color
echo 'Preflight passed. No AWS resources changed.'
