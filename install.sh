#!/usr/bin/env bash
# MyCloud — instalador para Linux y macOS
#
#   curl -fsSL https://mycloud.profilebio.me/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/profilebiome/mycloud/main/install.sh | bash
#
# Descarga el último paquete publicado en GitHub Releases, lo deja en
# ~/MyCloud (o $MYCLOUD_DIR) y arranca el panel en http://127.0.0.1:8090.
# Si ya había una instalación, se actualiza el programa y se conserva data/
# (usuarios, enlaces y registro).
#
# Variables:
#   MYCLOUD_DIR        carpeta de instalación   (por defecto ~/MyCloud)
#   MYCLOUD_PORT       puerto del panel         (por defecto 8090)
#   MYCLOUD_NO_START=1 instala y no arranca

set -euo pipefail

REPO="https://github.com/profilebiome/mycloud"
PACKAGE_URL="${MYCLOUD_PACKAGE_URL:-$REPO/releases/latest/download/mycloud-linux.tar.gz}"
TARGET="${MYCLOUD_DIR:-$HOME/MyCloud}"
PORT="${MYCLOUD_PORT:-8090}"

step() { printf '\033[36m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!!\033[0m %s\n' "$*"; }
fail() { printf '\033[31mxx\033[0m %s\n' "$*" >&2; exit 1; }

printf '\n  MyCloud · panel de archivos autoalojado\n\n'
# ---------------------------------------------------------------- Node.js ---
if ! command -v node >/dev/null 2>&1; then
  warn 'Node.js no está instalado.'
  cat <<'MSG'
   Instálalo y vuelve a ejecutar este comando:
     · Debian/Ubuntu : sudo apt install nodejs npm      (necesita Node 20+)
     · Fedora        : sudo dnf install nodejs
     · macOS         : brew install node
     · Cualquiera    : https://nodejs.org (botón LTS)
MSG
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  fail "Necesitas Node.js 20 o superior (tienes $(node -v)). Actualízalo desde https://nodejs.org y vuelve a ejecutar el comando."
fi
step "Node.js $(node -v) detectado."

# -------------------------------------------------------------- descarga ----
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

step 'Descargando el último paquete de MyCloud...'
if command -v curl >/dev/null 2>&1; then
  curl -fL --retry 3 --retry-delay 2 -o "$TMP_DIR/mycloud.tar.gz" "$PACKAGE_URL" ||
    fail "No se pudo descargar el paquete. Descárgalo a mano desde $REPO/releases"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$TMP_DIR/mycloud.tar.gz" "$PACKAGE_URL" ||
    fail "No se pudo descargar el paquete. Descárgalo a mano desde $REPO/releases"
else
  fail 'Necesitas curl o wget para descargar MyCloud.'
fi

mkdir -p "$TMP_DIR/unpack"
tar -xzf "$TMP_DIR/mycloud.tar.gz" -C "$TMP_DIR/unpack"

# --------------------------------------------------------------- instalación -
mkdir -p "$TARGET"
# Se copia el programa; data/ se queda como estaba si ya existía.
(cd "$TMP_DIR/unpack/mycloud" && tar -cf - .) | (cd "$TARGET" && tar -xf -)
chmod +x "$TARGET/iniciar.sh" 2>/dev/null || true

step "MyCloud instalado en $TARGET"
step "Datos, usuarios y enlaces: $TARGET/data"

if [ "${MYCLOUD_NO_START:-0}" = "1" ]; then
  step "Para arrancarlo: cd \"$TARGET\" && MYCLOUD_PORT=$PORT ./iniciar.sh"
  exit 0
fi

# -------------------------------------------------------------- arranque ----
echo
step "Arrancando MyCloud en http://127.0.0.1:$PORT"
echo '   (deja esta terminal abierta; Ctrl+C para detenerlo)'
echo '   El panel se abre solo en el navegador.'
echo
cd "$TARGET"
PORT="$PORT" exec ./iniciar.sh
