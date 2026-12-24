#!/bin/sh
set -eu
[ ! -e STOP ] && [ ! -e .env ] || exit 1
[ -f selfhost/config-check.mjs ] && [ -f docker-compose.yml ] || {
  echo 'Run bootstrap from the CISOKit repository root.' >&2; exit 1;
}
[ "$#" -le 1 ] || { echo 'Choose one target, local or aws.' >&2; exit 1; }
case "${1:-local}" in
  aws)
    if [ -n "${SCIM_TOKEN_HASH:-}" ] || [ -n "${SCIM_SOURCE_CIDRS:-}" ]; then
      node --input-type=module -e '
        import {sourceNetworks} from "./selfhost/scim-gate.mjs";
        try { if (!sourceNetworks(process.env.SCIM_SOURCE_CIDRS)) process.exit(2); }
        catch { process.exit(2); }' || { echo 'Missing or invalid SCIM_SOURCE_CIDRS' >&2; exit 2; }
    fi
    terraform -chdir=deploy/aws init -backend=false -input=false -lockfile=readonly -no-color >/dev/null
    terraform -chdir=deploy/aws validate -no-color
    terraform -chdir=deploy/aws test -no-color
    echo 'Validation only. Review docs/TERRAFORM.md before the operator plans the base and migration task.'
    exit 0 ;;
  local) ;;
  *) echo 'Choose local or aws.' >&2; exit 1 ;;
esac
node selfhost/config-check.mjs
docker compose config --quiet
digest=$(node scripts/source-digest.mjs)
docker compose build --build-arg "SOURCE_DIGEST=$digest" api
docker compose up -d --no-build --wait --wait-timeout 150
for service in api worker web; do
  container=$(docker compose ps -q "$service")
  label=$(docker inspect --format '{{index .Config.Labels "org.cisokit.source-digest"}}' "$container")
  [ "$label" = "$digest" ] || { echo "Source mismatch for $service" >&2; exit 1; }
done
node --input-type=module -e '
const port=Number(process.env.REVIEW_PORT || 8080);
if(!Number.isInteger(port)||port<1||port>65535) process.exit(1);
const r=await fetch("http://127.0.0.1:"+port+"/api/health",{redirect:"error",signal:AbortSignal.timeout(10000)});
if (!r.ok || !(await r.json()).ok) process.exit(1);'
echo 'CISOKit healthy on loopback. No AWS resources changed.'
