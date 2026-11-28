import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

import { DATA_DIR, ROOT_DIR, VERSION } from './config.js';

/**
 * Distribución descargable de la propia app: ZIP para Windows y tar.gz para
 * Linux/macOS, generados desde esta instalación (sin dependencias externas).
 * Nunca se incluye `data/` ni archivos de desarrollo.
 */

const SKIP = new Set([
  'data',
  '.git',
  'node_modules',
  '.dev',
  '.thinkrail',
  '.oil-ui',
  '.freebuff',
  '.github',
  '.cache',
  'installer',
  'scripts',
  'dist',
  'dist-site',
]);
const SKIP_FILES = [/\.log$/i, /^\.env/i, /^install\.(sh|ps1)$/i];

const WINDOWS_SCRIPT = `@echo off\r
cd /d "%~dp0"\r
if not defined PORT if defined MYCLOUD_PORT set PORT=%MYCLOUD_PORT%\r
if not defined PORT set PORT=8090\r
where node >nul 2>nul\r
if errorlevel 1 (\r
  echo Necesitas Node.js 20 o superior: https://nodejs.org\r
  pause\r
  exit /b 1\r
)\r
echo Iniciando MyCloud... abre http://127.0.0.1:%PORT%\r
node server\\index.js\r
pause\r
`;

const POSIX_SCRIPT = `#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
PORT="${'${MYCLOUD_PORT:-${PORT:-8090}}'}"
if ! command -v node >/dev/null 2>&1; then
  echo "Necesitas Node.js 20 o superior: https://nodejs.org"
  exit 1
fi
echo "Iniciando MyCloud... abre http://127.0.0.1:$PORT"
export PORT
exec node server/index.js
`;

const cache = new Map();

async function collect(directory, base = '') {
  const entries = [];
  const items = await fsp.readdir(directory, { withFileTypes: true });
  for (const item of items) {
    if (SKIP.has(item.name) || SKIP_FILES.some((pattern) => pattern.test(item.name))) continue;
    const absolute = path.join(directory, item.name);
    const relative = base ? `${base}/${item.name}` : item.name;
    if (item.isDirectory()) entries.push(...(await collect(absolute, relative)));
    else if (item.isFile()) entries.push({ name: relative, absolute });
  }
  return entries;
}

/* --------------------------------- ZIP ------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[index]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

function dosDateTime(date) {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() / 2) & 0x1f);
  const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0xf) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}

function buildZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const data = file.data;
    const name = Buffer.from(file.name, 'utf8');
    const crc = crc32(data);
    const { time, day } = dosDateTime(file.mtime);
    const flags = 0x0800; // nombres en UTF-8

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, data);

    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0);
    directory.writeUInt16LE(20, 4);
    directory.writeUInt16LE(20, 6);
    directory.writeUInt16LE(flags, 8);
    directory.writeUInt16LE(0, 10);
    directory.writeUInt16LE(time, 12);
    directory.writeUInt16LE(day, 14);
    directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20);
    directory.writeUInt32LE(data.length, 24);
    directory.writeUInt16LE(name.length, 28);
    directory.writeUInt16LE(0, 30);
    directory.writeUInt16LE(0, 32);
    directory.writeUInt16LE(0, 34);
    directory.writeUInt16LE(0, 36);
    const mode = (file.mode === 0o755 ? 0o100755 : 0o100644) << 16;
    directory.writeUInt32LE(mode >>> 0, 38);
    directory.writeUInt32LE(offset, 42);
    central.push(directory, name);

    offset += local.length + name.length + data.length;
  }

  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, centralBuffer, end]);
}

/* --------------------------------- TAR.GZ --------------------------------- */

function tarHeader(name, size, mtime, mode) {
  const header = Buffer.alloc(512);
  header.write(name.slice(0, 100), 0, 'utf8');
  header.write((mode & 0o7777).toString(8).padStart(7, '0') + '\0', 100);
  header.write('0000000\0', 108);
  header.write('0000000\0', 116);
  header.write(size.toString(8).padStart(11, '0') + '\0', 124);
  header.write(Math.floor(mtime.getTime() / 1000).toString(8).padStart(11, '0') + '\0', 136);
  header.write('        ', 148);
  header.write('0', 156);
  header.write('ustar\0', 257);
  header.write('00', 263);
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148);
  return header;
}

function buildTarGz(files) {
  const chunks = [];
  for (const file of files) {
    chunks.push(tarHeader(file.name, file.data.length, file.mtime, file.mode));
    chunks.push(file.data);
    const padding = (512 - (file.data.length % 512)) % 512;
    if (padding) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

/* ------------------------------- API pública ------------------------------ */

async function prepare() {
  const files = await collect(ROOT_DIR);
  const now = new Date();
  const prepared = files.map((file) => ({
    name: `mycloud/${file.name}`,
    data: fs.readFileSync(file.absolute),
    mtime: fs.statSync(file.absolute).mtime,
    mode: 0o644,
  }));
  prepared.push({ name: 'mycloud/iniciar.bat', data: Buffer.from(WINDOWS_SCRIPT, 'utf8'), mtime: now, mode: 0o644 });
  prepared.push({ name: 'mycloud/iniciar.sh', data: Buffer.from(POSIX_SCRIPT, 'utf8'), mtime: now, mode: 0o755 });
  prepared.sort((a, b) => a.name.localeCompare(b.name));
  return prepared;
}

export const DOWNLOADS = {
  windows: { ext: 'zip', label: 'Windows', name: 'mycloud-windows.zip', contentType: 'application/zip' },
  linux: { ext: 'tar.gz', label: 'Linux / macOS', name: 'mycloud-linux.tar.gz', contentType: 'application/gzip' },
};

/**
 * Construye el paquete de un sistema en memoria. Es la pieza que comparten la
 * app (descarga desde el panel) y `scripts/package.mjs` (assets del release),
 * para que ambos entreguen exactamente el mismo contenido.
 */
export async function buildPackage(kind) {
  const config = DOWNLOADS[kind];
  if (!config) return null;
  const files = await prepare();
  const buffer = kind === 'windows' ? buildZip(files) : buildTarGz(files);
  return {
    kind,
    name: config.name,
    buffer,
    size: buffer.length,
    contentType: config.contentType,
    files: files.length,
    version: VERSION,
  };
}

export async function buildDownload(kind) {
  const cached = cache.get(kind);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.value;

  const built = await buildPackage(kind);
  if (!built) return null;

  const directory = path.join(DATA_DIR, 'downloads');
  await fsp.mkdir(directory, { recursive: true });
  const target = path.join(directory, built.name);
  await fsp.writeFile(target, built.buffer);

  const value = { ...built, path: target };
  delete value.buffer;
  cache.set(kind, { at: Date.now(), value });
  return value;
}
