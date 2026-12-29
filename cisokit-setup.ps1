#Requires -Version 5.1
# Options pass through, including the BYOK step: --key-mode local|kms, --kms-key-id, --evidence-kms-key-id.
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
  if (Test-Path -LiteralPath 'STOP') { [Console]::Error.WriteLine('STOP file present'); exit 1 }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { [Console]::Error.WriteLine('Node.js 22 or later is required on PATH'); exit 2 }
  & node 'scripts/cisokit-setup.mjs' @args
  exit $LASTEXITCODE
} finally { Pop-Location }
