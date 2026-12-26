param([ValidateSet('local','aws')][string]$Target='local')
$ErrorActionPreference='Stop'
if (Test-Path -LiteralPath STOP) { throw 'STOP is present. Confirm why setup was paused with the operator before retrying.' }
if (Test-Path -LiteralPath .env) { throw 'Move .env to a protected location outside the checkout and load settings in this shell. For generated settings use docker compose --env-file instead.' }
if ($Target -eq 'aws') {
  if ($env:SCIM_TOKEN_HASH -or $env:SCIM_SOURCE_CIDRS) {
    node --input-type=module -e "import {sourceNetworks} from './selfhost/scim-gate.mjs'; try {if (!sourceNetworks(process.env.SCIM_SOURCE_CIDRS)) process.exit(2)} catch {process.exit(2)}"
    if ($LASTEXITCODE) { Write-Output 'Missing or invalid SCIM_SOURCE_CIDRS'; exit 2 }
  }
  # Validate only. Plan and apply run in the company's own account by its AWS operator.
  $ErrorActionPreference='Continue'
  terraform -chdir=deploy/aws init -backend=false -input=false -lockfile=readonly -no-color | Out-Null
  if ($LASTEXITCODE) { throw 'Provider initialization failed' }
  terraform -chdir=deploy/aws validate -no-color | Out-Null
  if ($LASTEXITCODE) { throw 'Terraform validation failed' }
  $ErrorActionPreference='Stop'
  Write-Output 'AWS module validated. No AWS resources changed.'
  terraform -chdir=deploy/aws test -no-color
  if ($LASTEXITCODE) { throw 'Mock network or migration checks failed' }
  Write-Output 'Review the chosen network and optional resources in docs/TERRAFORM.md.'
  Write-Output 'Give these commands to your AWS operator (see docs/TERRAFORM.md):'
  Write-Output '  terraform -chdir=deploy/aws init'
  Write-Output '  terraform -chdir=deploy/aws plan -var-file=cisokit.tfvars -var enable_service=false -out=base.plan'
  Write-Output '  terraform -chdir=deploy/aws apply base.plan'
  Write-Output '  aws ecs run-task (migrate task from the outputs, private subnets, app security group)'
  Write-Output '  terraform -chdir=deploy/aws plan -var-file=cisokit.tfvars -var enable_service=true -out=service.plan'
  Write-Output '  terraform -chdir=deploy/aws apply service.plan'
  return
}
node selfhost/config-check.mjs
if ($LASTEXITCODE) { exit $LASTEXITCODE }
if ($env:ADMIN_HASH -cnotmatch '^s1:[a-f0-9]{32}:[a-f0-9]{64}$') { throw 'Run configure.ps1 in this shell first' }
# Windows PowerShell treats redirected Docker progress on stderr as errors.
$ErrorActionPreference='Continue'
$digest=node scripts/source-digest.mjs
if ($LASTEXITCODE) { throw 'Source inventory failed' }
docker compose build --build-arg "SOURCE_DIGEST=$digest" api
if ($LASTEXITCODE) { throw 'Image build failed' }
docker compose up -d --no-build --wait --wait-timeout 150
if ($LASTEXITCODE) { throw 'Local stack failed to become healthy. Run docker compose ps and inspect docker compose logs for the failing service.' }
foreach ($service in 'api','worker','web') {
  $container=docker compose ps -q $service
  if ($LASTEXITCODE -or !$container) { throw "Missing $service container" }
  $labels=docker inspect --format '{{json .Config.Labels}}' $container
  if ($LASTEXITCODE -or ($labels | ConvertFrom-Json).'org.cisokit.source-digest' -cne $digest) {
    throw "Source mismatch for $service"
  }
}
$ErrorActionPreference='Stop'
$port=if ($env:REVIEW_PORT) { [int]$env:REVIEW_PORT } else { 8080 }
$health=Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health"
if (!$health.ok) { throw 'Health probe failed' }
$origin=if ($env:PUBLIC_ORIGIN) { $env:PUBLIC_ORIGIN } else { "http://127.0.0.1:$port" }
Write-Output "Open $origin/setup and sign in with your operator passphrase."
Write-Output 'CISOKit healthy on loopback. No AWS resources changed.'
