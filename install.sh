#!/usr/bin/env bash
# MyCloud — instalador para Linux y macOS
#
#   curl -fsSL https://raw.githubusercontent.com/profilebiome/mycloud/main/install.sh | bash
#
# Descarga MyCloud en ~/MyCloud (o $MYCLOUD_DIR), comprueba Node.js 20+ y
# arranca el panel en http://127.0.0.1:8090.
# Variables: MYCLOUD_DIR, MYCLOUD_PORT, MYCLOUD_NO_START=1.

set -euo pipefail

REPO="https://github.com/profilebiome/mycloud"
TARGET="${MYCLOUD_DIR:-$HOME/MyCloud}"
PORT="${MYCLOUD_PORT:-8090}"

step() { printf '\033[36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!!\033[0m %s\n' "$*"; }

printf '\n  MyCloud · panel de archivos autoalojado\n\n'

# ---------------------------------------------------------------- Node.js ---
if ! command -v node >/dev/null 2>&1; then
  warn 'Node.js no está instalado.'
  cat <<'MSG'
   Instálalo y vuelve a ejecutar este comando:
     · Debian/Ubuntu : sudo apt install nodejs npm      (necesita Node 20+)
     · macOS         : brew install node
     · Cualquiera    : https://nodejs.org (botón LTS)
MSG
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  warn "Necesitas Node.js 20 o superior (tienes $(node -v))."
  echo '   Actualízalo desde https://nodejs.org y vuelve a ejecutar el comando.'
  exit 1
fi
step "Node.js $(node -v) detectado."

# -------------------------------------------------------------- descarga ----
if command -v git >/dev/null 2>&1; then
  if [ -d "$TARGET/.git" ]; then
    step "Actualizando MyCloud en ${TARGET}..."
    git -C "$TARGET" pull --ff-only
  else
    step "Descargando MyCloud en ${TARGET}..."
    git clone --depth 1 "$REPO" "$TARGET"
  fi
else
  step "Descargando MyCloud en ${TARGET} (sin git)..."
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$REPO/archive/refs/heads/main.tar.gz" -o "$TMP_DIR/mycloud.tar.gz"
  else
    wget -qO "$TMP_DIR/mycloud.tar.gz" "$REPO/archive/refs/heads/main.tar.gz"
  fi
  tar -xzf "$TMP_DIR/mycloud.tar.gz" -C "$TMP_DIR"
  mkdir -p "$TARGET"
  cp -R "$TMP_DIR"/mycloud-main/. "$TARGET"/
fi

if [ "${MYCLOUD_NO_START:-0}" = "1" ]; then
  step "Instalado en $TARGET"
  exit 0
fi

# -------------------------------------------------------------- arranque ----
echo
step "Arrancando MyCloud en http://127.0.0.1:$PORT"
echo '   (deja esta terminal abierta; Ctrl+C para detenerlo)'
echo
cd "$TARGET"
PORT="$PORT" exec node server/index.js
