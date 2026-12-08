# Installs the CallMate AI Local Root CA into the current user's Trusted Root store on Windows.
# After running this once and starting `npm --prefix frontend run dev:https`,
# https://localhost:3000 and https://<LAN-IP>:3000 show a valid HTTPS padlock with no "Not Secure" warning.

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$PyExe = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"
$CertScript = Join-Path $RepoRoot "scripts\ensure_local_tls.py"

if (-not (Test-Path $PyExe)) {
  $PyExe = "python"
}

& $PyExe $CertScript
$CaPath = Join-Path $RepoRoot "certs\callmate-local-ca.pem"
if (-not (Test-Path $CaPath)) {
  throw "CA certificate not found at $CaPath"
}

Write-Host "Adding $CaPath to CurrentUser Trusted Root Certification Authorities..." -ForegroundColor Cyan
certutil -user -addstore Root $CaPath
Write-Host "Done! Restart your browser and launch HTTPS dev mode with: npm --prefix frontend run dev:https" -ForegroundColor Green
