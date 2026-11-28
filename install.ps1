# MyCloud — instalador para Windows
#
#   irm https://raw.githubusercontent.com/profilebiome/mycloud/main/install.ps1 | iex
#
# Descarga MyCloud en %USERPROFILE%\MyCloud (o en $env:MYCLOUD_DIR), comprueba
# Node.js 20+ y arranca el panel en http://127.0.0.1:8090.
# Variables: MYCLOUD_DIR (carpeta destino), MYCLOUD_PORT, MYCLOUD_NO_START=1.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$repo = 'https://github.com/profilebiome/mycloud'
$zipUrl = "$repo/archive/refs/heads/main.zip"
$target = if ($env:MYCLOUD_DIR) { $env:MYCLOUD_DIR } else { Join-Path $HOME 'MyCloud' }
$port = if ($env:MYCLOUD_PORT) { $env:MYCLOUD_PORT } else { '8090' }

function Write-Step($message) { Write-Host "==> $message" -ForegroundColor Cyan }
function Write-Warn($message) { Write-Host "!!  $message" -ForegroundColor Yellow }

function Get-NodeVersion {
    try {
        $raw = (& node -v) 2>$null
        if (-not $raw) { return $null }
        return [version]($raw.TrimStart('v'))
    }
    catch {
        return $null
    }
}

Write-Host ''
Write-Host '  MyCloud - panel de archivos autoalojado' -ForegroundColor White
Write-Host ''

# ---------------------------------------------------------------- Node.js ---
$node = Get-NodeVersion
if (-not $node -or $node.Major -lt 20) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
        Write-Step 'Node.js no está (o es antiguo). Instalando la versión LTS con winget…'
        try {
            winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
        }
        catch {
            Write-Warn 'winget no pudo instalar Node.js.'
        }
        $fallback = 'C:\Program Files\nodejs'
        if (Test-Path $fallback) { $env:Path = "$fallback;$env:Path" }
        $node = Get-NodeVersion
    }
}

if (-not $node -or $node.Major -lt 20) {
    Write-Warn "Necesitas Node.js 20 o superior."
    Write-Host '   Instalalo desde https://nodejs.org (boton LTS) y vuelve a ejecutar este comando.'
    Write-Host '   Después: irm https://raw.githubusercontent.com/profilebiome/mycloud/main/install.ps1 | iex'
    exit 1
}
Write-Step "Node.js $($node.ToString()) detectado."

# ------------------------------------------------------------- descarga ----
if (Get-Command git -ErrorAction SilentlyContinue) {
    if (Test-Path (Join-Path $target '.git')) {
        Write-Step "Actualizando MyCloud en ${target}..."
        git -C $target pull --ff-only | Out-Host
    }
    else {
        Write-Step "Descargando MyCloud en ${target}..."
        git clone --depth 1 $repo $target | Out-Host
    }
}
else {
    Write-Step "Descargando MyCloud en ${target} (sin git)..."
    $tempZip = Join-Path $env:TEMP ("mycloud-" + [guid]::NewGuid().ToString('N') + '.zip')
    $tempDir = Join-Path $env:TEMP ("mycloud-" + [guid]::NewGuid().ToString('N'))
    Invoke-WebRequest -Uri $zipUrl -OutFile $tempZip -UseBasicParsing
    Expand-Archive -Path $tempZip -DestinationPath $tempDir -Force
    $inner = Get-ChildItem $tempDir -Directory | Select-Object -First 1
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    Copy-Item -Path (Join-Path $inner.FullName '*') -Destination $target -Recurse -Force
    Copy-Item -Path (Join-Path $inner.FullName '.gitignore') -Destination $target -Force -ErrorAction SilentlyContinue
    Remove-Item $tempZip, $tempDir -Recurse -Force -ErrorAction SilentlyContinue
}

if ($env:MYCLOUD_NO_START -eq '1') {
    Write-Step "Instalado en ${target}"
    exit 0
}

# ------------------------------------------------------------- arranque ----
Write-Host ''
Write-Step "Arrancando MyCloud en http://127.0.0.1:$port"
Write-Host '   (deja esta ventana abierta; Ctrl+C para detenerlo)'
Write-Host ''
Start-Process "http://127.0.0.1:$port" -ErrorAction SilentlyContinue
Set-Location $target
$env:PORT = $port
& node server/index.js
