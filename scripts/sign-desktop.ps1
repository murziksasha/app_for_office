# Signs the NSIS installer and the portable Folio.exe with your Authenticode certificate.
# Folio does not call this. You run it after a build, on a machine that has the certificate.
param(
  [string]$Thumbprint = $env:FOLIO_SIGN_THUMBPRINT
)

$ErrorActionPreference = 'Stop'

if (-not $Thumbprint) {
  Write-Error 'Set FOLIO_SIGN_THUMBPRINT to the Authenticode certificate thumbprint. Nothing was signed.'
}

$signtool = $null
$command = Get-Command signtool.exe -ErrorAction SilentlyContinue
if ($command) {
  $signtool = $command.Source
} else {
  $kits = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin' -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\signtool.exe$' } |
    Sort-Object FullName -Descending |
    Select-Object -First 1
  if (-not $kits) {
    Write-Error 'signtool.exe was not found. Install the Windows SDK signing tools.'
  }
  $signtool = $kits.FullName
}

$root = Resolve-Path (Join-Path $PSScriptRoot '..')
$files = @()
$files += @(Get-ChildItem (Join-Path $root 'src-tauri\target\release\bundle\nsis\*.exe') -ErrorAction SilentlyContinue)
$portable = Join-Path $root 'src-tauri\target\release\bundle\portable\Folio\Folio.exe'
if (Test-Path $portable) {
  $files += Get-Item $portable
}

if ($files.Count -eq 0) {
  Write-Error 'No installer or portable executable to sign. Build them first.'
}

foreach ($file in $files) {
  & $signtool sign /sha1 $Thumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $file.FullName
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
  Write-Host "Signed $($file.FullName)"
}
