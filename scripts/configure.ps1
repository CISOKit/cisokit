param(
  [ValidateSet('local','okta','google_workspace','entra_id')][string]$Provider='local',
  [ValidateSet('oidc','saml')][string]$Protocol='oidc'
)
$ErrorActionPreference='Stop'
if (Test-Path -LiteralPath STOP) { throw 'STOP is present. Confirm why setup was paused with the operator before retrying.' }
if (Test-Path -LiteralPath .env) { throw 'Move .env to a protected location outside the checkout and load settings in this shell. For generated settings use docker compose --env-file instead.' }
if ($Provider -eq 'google_workspace') {
  Write-Output 'Google Workspace SCIM requires an operator-managed bridge. Verify deactivation before admitting staff.'
}
if ($Provider -ne 'local') {
  $required=@('PUBLIC_ORIGIN','SSO_DOMAIN')
  if ($Protocol -eq 'oidc') {
    $required+=@('OIDC_CLIENT_ID','OIDC_CLIENT_SECRET')
    if ($Provider -eq 'okta') { $required+='OKTA_ISSUER' }
    if ($Provider -eq 'entra_id') { $required+='ENTRA_TENANT_ID' }
  } else { $required+=@('SAML_ISSUER','SAML_CERT','SAML_ENTRY_POINT') }
  foreach ($name in $required) {
    if (![Environment]::GetEnvironmentVariable($name)) { throw "Missing $name" }
  }
  if ($env:PUBLIC_ORIGIN -notmatch '^https://[a-zA-Z0-9.-]+$') { throw 'Use an HTTPS origin without a trailing slash' }
  if ($Provider -eq 'google_workspace' -and !$env:SSO_JIT) {
    $env:SSO_JIT='true'
    Write-Output 'Google Workspace uses first sign-in provisioning. Restrict app assignment and verify the default role.'
  }
  $env:SSO_PROVIDER=$Provider
  $env:SSO_PROTOCOL=$Protocol
} else {
  $env:SSO_PROVIDER=$null
  $env:SSO_PROTOCOL=$null
}
if (!$env:ADMIN_HASH) {
  $inputValue=Read-Host 'Enter a generated operator passphrase of at least 24 characters' -AsSecureString
  if ($inputValue.Length -lt 24) { throw 'Use at least 24 characters' }
  $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($inputValue)
  try {
    $bytes=[Text.Encoding]::UTF8.GetBytes([Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr))
    $start=New-Object System.Diagnostics.ProcessStartInfo
    $start.FileName='node'
    $start.Arguments='--input-type=module -e "import {encode} from ''./selfhost/operator.mjs''; import fs from ''node:fs''; process.stdout.write(await encode(fs.readFileSync(0,''utf8'')))"'
    $start.UseShellExecute=$false
    $start.CreateNoWindow=$true
    $start.RedirectStandardInput=$true
    $start.RedirectStandardOutput=$true
    $child=[Diagnostics.Process]::Start($start)
    $child.StandardInput.BaseStream.Write($bytes,0,$bytes.Length)
    $child.StandardInput.Close()
    $env:ADMIN_HASH=$child.StandardOutput.ReadToEnd()
    $child.WaitForExit()
    if ($child.ExitCode) { throw 'Passphrase setup failed' }
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    $inputValue.Dispose()
    if ($bytes) { [Array]::Clear($bytes,0,$bytes.Length) }
    if ($child) { $child.Dispose() }
  }
}
if ($env:ADMIN_HASH -cnotmatch '^s1:[a-f0-9]{32}:[a-f0-9]{64}$') { throw 'Invalid ADMIN_HASH. Reload the verifier or clear it and run configure.ps1 again for a new prompt.' }
node selfhost/config-check.mjs --select
if ($LASTEXITCODE) { throw "Identity configuration incomplete" }
Write-Output "Configuration ready for $Provider in this shell."
