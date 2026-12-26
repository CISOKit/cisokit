$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath STOP) { throw 'STOP is present. Confirm why setup was paused with the operator before retrying.' }
foreach ($tool in 'docker','node','npm.cmd','terraform','git') {
  if (!(Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Missing tool: $tool. Install it using the requirements in docs/SELF_HOSTING.md and retry." }
}
if (!(Test-Path -LiteralPath docker-compose.yml) -or !(Test-Path -LiteralPath selfhost/config-check.mjs)) { throw 'Run preflight from the CISOKit repository root.' }
if (Test-Path -LiteralPath .git) {
  $remotes = git remote
  if ($LASTEXITCODE) { throw 'Cannot check Git remotes. Verify access to this checkout.' }
  if ($remotes) { throw 'Review requires an isolated repository. Use a release archive without Git remotes.' }
}
if (Test-Path -LiteralPath .env) { throw 'Move .env to a protected location outside the checkout and load settings in this shell. For generated settings use docker compose --env-file instead.' }
if (Test-Path -LiteralPath '.local-review/identity-selection.json') {
  node selfhost/config-check.mjs
  if ($LASTEXITCODE) { exit 3 }
}
docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE) { throw 'Start Docker first' }
docker compose config --quiet
if ($LASTEXITCODE) { throw 'Run docker compose config --quiet and correct the reported settings.' }
terraform -chdir=deploy/aws fmt -check
if ($LASTEXITCODE) { throw 'Terraform format check failed' }
terraform -chdir=deploy/aws init -backend=false -input=false -lockfile=readonly -no-color | Out-Null
if ($LASTEXITCODE) { throw 'Provider initialization failed' }
terraform -chdir=deploy/aws validate -no-color
if ($LASTEXITCODE) { throw 'Terraform validation failed' }
Write-Output 'Preflight passed. No AWS resources changed.'
