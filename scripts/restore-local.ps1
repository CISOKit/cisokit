param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference='Stop'
$root=(Resolve-Path .).Path + [IO.Path]::DirectorySeparatorChar
$path=(Resolve-Path -LiteralPath $Archive).Path
if (!$path.StartsWith($root,[StringComparison]::OrdinalIgnoreCase) -or !($path.EndsWith('.cskx'))) { throw 'Use a workspace .cskx file' }
if ($env:DOCKER_HOST -or (docker context show) -notin 'default','desktop-linux') { throw 'Use local Docker only' }
if ((docker context inspect --format '{{.Endpoints.docker.Host}}') -notmatch '^npipe:') { throw 'Use the local Windows Docker pipe' }
$phrase=Read-Host 'Archive passphrase' -AsSecureString
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($phrase)
try {
 $OutputEncoding=New-Object System.Text.UTF8Encoding($false)
 @{passphrase=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr);bundle=[IO.File]::ReadAllText($path)} | ConvertTo-Json -Compress | docker compose -p cisokit-drill exec -T api node selfhost/restore.mjs
 if ($LASTEXITCODE) { throw 'Restore refused or failed' }
} finally {
 [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
 $phrase.Dispose()
}
