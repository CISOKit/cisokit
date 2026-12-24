$ErrorActionPreference = 'Stop'
if (Test-Path -LiteralPath STOP) { throw 'Review stopped' }
foreach ($tool in 'docker','node','npm.cmd','terraform','git') {
  Get-Command $tool -ErrorAction Stop | Out-Null
}
if (git remote) { throw 'Review requires an isolated repository' }
if (Test-Path -LiteralPath .env) { throw 'Remove the local environment file from the review tree' }
if (Test-Path -LiteralPath '.local-review/identity-selection.json') {
  node selfhost/config-check.mjs
  if ($LASTEXITCODE) { exit 3 }
}
docker info --format '{{.ServerVersion}}' | Out-Null
if ($LASTEXITCODE) { throw 'Start Docker first' }
docker compose config --quiet
if ($LASTEXITCODE) { throw 'Compose validation failed' }
terraform -chdir=deploy/aws fmt -check
if ($LASTEXITCODE) { throw 'Terraform format check failed' }
terraform -chdir=deploy/aws init -backend=false -input=false -lockfile=readonly -no-color | Out-Null
if ($LASTEXITCODE) { throw 'Provider initialization failed' }
terraform -chdir=deploy/aws validate -no-color
if ($LASTEXITCODE) { throw 'Terraform validation failed' }
Write-Output 'Preflight passed. No AWS resources changed.'
