#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
  if (Test-Path -LiteralPath 'STOP') { [Console]::Error.WriteLine('STOP file present'); exit 1 }
  & node 'scripts/cisokit-export.mjs' @args
  exit $LASTEXITCODE
} finally { Pop-Location }
