
# CallMate AI — Backend Automated Test Runner
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  Running CallMate AI Backend Automated Tests (Pytest)     " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$pythonExe = Join-Path $scriptDir ".venv\Scripts\python.exe"

if (-Not (Test-Path $pythonExe)) {
    $pythonExe = Join-Path $scriptDir "..\backend\.venv\Scripts\python.exe"
}

if (-Not (Test-Path $pythonExe)) {
    Write-Host "Virtual environment not found at $pythonExe!" -ForegroundColor Red
    exit 1
}

Push-Location $scriptDir
try {
    & $pythonExe -m pytest tests/ -v
    $exitCode = $LASTEXITCODE
} finally {
    Pop-Location
}

if (Test-Path (Join-Path $scriptDir "test_callmate.db")) {
    Remove-Item -Force (Join-Path $scriptDir "test_callmate.db") -ErrorAction SilentlyContinue
}

exit $exitCode
