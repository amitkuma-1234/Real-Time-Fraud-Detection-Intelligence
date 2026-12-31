# Starts Vouchline on your own computer at http://localhost:8000
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot\frontend"
try {
    if (-not (Test-Path node_modules)) { npm ci; if ($LASTEXITCODE) { throw "npm ci failed" } }
    if (-not (Test-Path server\.env.local)) {
        $key = -join ((1..2) | ForEach-Object { [guid]::NewGuid().ToString('N') })
        "SECRET_KEY=$key`nADMIN_KEY=local`n# Free key from https://console.groq.com/keys turns on the AI assistant`nGROQ_API_KEY=" | Set-Content server\.env.local
    }
    if (-not (Test-Path dist\index.html)) { npm run build; if ($LASTEXITCODE) { throw "The build failed" } }
    npm start
} finally { Pop-Location }
