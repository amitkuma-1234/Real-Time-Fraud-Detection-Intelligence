# Starts Vouchline at http://localhost:8000
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$py = "$root\backend\.venv\Scripts\python.exe"
if (-not (Test-Path $py)) { throw "Set up the backend first: see README.md" }
if (-not (Test-Path "$root\frontend\dist\index.html")) {
    Push-Location "$root\frontend"
    try { npm run build; if ($LASTEXITCODE) { throw "The frontend build failed" } } finally { Pop-Location }
}
Push-Location "$root\backend"
try {
    & $py -m alembic upgrade head
    if ($LASTEXITCODE) { throw "The database migration failed" }
    & $py -m uvicorn app.main:app --port 8000
} finally { Pop-Location }
