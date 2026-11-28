# MyCloud - instalador para Windows
#
#   irm https://mycloud.profilebio.me/install.ps1 | iex
#   irm https://raw.githubusercontent.com/profilebiome/mycloud/main/install.ps1 | iex
#
# Descarga el ultimo paquete publicado en GitHub Releases, lo deja en
# %USERPROFILE%\MyCloud (o $env:MYCLOUD_DIR) y arranca el panel en
# http://127.0.0.1:8090. Si ya habia una instalacion, se actualiza el programa
# y se conserva data\ (usuarios, enlaces y registro).
#
# Variables:
#   MYCLOUD_DIR        carpeta de instalacion   (por defecto $HOME\MyCloud)
#   MYCLOUD_PORT       puerto del panel         (por defecto 8090)
#   MYCLOUD_NO_START=1 instala y no arranca

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repo = 'https://github.com/profilebiome/mycloud'
$packageUrl = if ($env:MYCLOUD_PACKAGE_URL) { $env:MYCLOUD_PACKAGE_URL } else { "$repo/releases/latest/download/mycloud-windows.zip" }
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
        Write-Step 'Node.js no esta (o es antiguo). Instalando la version LTS con winget...'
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
    Write-Warn 'Necesitas Node.js 20 o superior.'
    Write-Host '   Instalalo desde https://nodejs.org (boton LTS) y vuelve a ejecutar este comando.'
    Write-Host '   Despues: irm https://mycloud.profilebio.me/install.ps1 | iex'
    exit 1
}
Write-Step "Node.js $($node.ToString()) detectado."

# -------------------------------------------------------------- descarga ----
$tempZip = Join-Path $env:TEMP ("mycloud-" + [guid]::NewGuid().ToString('N') + '.zip')
$tempDir = Join-Path $env:TEMP ("mycloud-" + [guid]::NewGuid().ToString('N'))

Write-Step 'Descargando el ultimo paquete de MyCloud...'
try {
    Invoke-WebRequest -Uri $packageUrl -OutFile $tempZip -UseBasicParsing
    Expand-Archive -Path $tempZip -DestinationPath $tempDir -Force
}
catch {
    Remove-Item $tempZip, $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Warn "No se pudo descargar el paquete: $($_.Exception.Message)"
    Write-Host "   Descargalo a mano desde $repo/releases y descomprime el ZIP."
    exit 1
}

# --------------------------------------------------------------- instalacion -
$inner = Get-ChildItem $tempDir -Directory | Select-Object -First 1
if (-not $inner) {
    Remove-Item $tempZip, $tempDir -Recurse -Force -ErrorAction SilentlyContinue
    Write-Warn 'El paquete descargado esta vacio o danado.'
    exit 1
}

New-Item -ItemType Directory -Force -Path $target | Out-Null
# Se copia el programa; data\ se queda como estaba si ya existia.
Copy-Item -Path (Join-Path $inner.FullName '*') -Destination $target -Recurse -Force
Remove-Item $tempZip, $tempDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Step "MyCloud instalado en $target"
Write-Step "Datos, usuarios y enlaces: $(Join-Path $target 'data')"

if ($env:MYCLOUD_NO_START -eq '1') {
    Write-Step "Para arrancarlo: abre $target\iniciar.bat"
    exit 0
}

# ------------------------------------------------------------- arranque ----
Write-Host ''
Write-Step "Arrancando MyCloud en http://127.0.0.1:$port"
Write-Host '   (deja esta ventana abierta; Ctrl+C para detenerlo)'
Write-Host "   Cuando aparezca el mensaje de escucha, abre http://127.0.0.1:$port"
Write-Host ''
Set-Location $target
$env:PORT = $port
& node server/index.js
