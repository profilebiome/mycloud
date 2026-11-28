#!/usr/bin/env node
/**
 * Construye el instalador de Windows: `dist/MyCloud-Setup.exe`.
 *
 *   node scripts/build-installer.mjs
 *
 * Qué hace:
 *  1. Descarga Node.js para Windows (zip oficial) y lo guarda en `.cache/`.
 *  2. Copia `node.exe` y le cambia el subsistema de consola a GUI, para que el
 *     servidor arranque SIN ventana de consola (`mycloud-server.exe`).
 *  3. Prepara `dist/installer/` con el programa y el runtime.
 *  4. Compila `installer/mycloud.nsi` con makensis (NSIS).
 *
 * Requisitos: `makensis` en el PATH (NSIS 3). En Windows también vale
 * `.cache/nsis/*.exe` (por ejemplo el zip portable de NSIS).
 *
 * Variables: MYCLOUD_NODE_VERSION (por defecto la versión fijada abajo).
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const STAGE = path.join(DIST, 'installer');
const CACHE = path.join(ROOT, '.cache');
const OUT_EXE = path.join(DIST, 'MyCloud-Setup.exe');

const NODE_VERSION = (process.env.MYCLOUD_NODE_VERSION || '24.22.3').replace(/^v/, '');
const NODE_ZIP = `node-v${NODE_VERSION}-win-x64.zip`;
const NODE_URL = `https://nodejs.org/dist/v${NODE_VERSION}/${NODE_ZIP}`;

// cloudflared viaja dentro del instalador: el usuario no instala nada ni usa winget.
const CLOUDFLARED_FILE = 'cloudflared-windows-amd64.exe';
const CLOUDFLARED_URL = `https://github.com/cloudflare/cloudflared/releases/latest/download/${CLOUDFLARED_FILE}`;

const APP_FILES = ['server', 'public', 'package.json', 'README.md'];

function log(message) {
  console.log(`[instalador] ${message}`);
}

/** Ruta para mostrar (siempre con /). */
function show(target) {
  return path.relative(ROOT, target).split(path.sep).join('/');
}

/** Busca un archivo por nombre en un árbol de carpetas. */
function findFile(directory, wanted) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const nested = findFile(full, wanted);
      if (nested) return nested;
    } else if (entry.name.toLowerCase() === wanted) return full;
  }
  return null;
}

/** Copia recursiva sin dependencias. */
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target);
  }
}

async function download(url, destination) {
  log(`descargando ${url}`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`no se pudo descargar ${url} (HTTP ${response.status})`);
  const buffer = Buffer.from(await response.arrayBuffer());
  await fsp.writeFile(destination, buffer);
  log(`${(buffer.length / 1024 / 1024).toFixed(1)} MB guardados en ${show(destination)}`);
}

/** Extrae `node-vX-win-x64/node.exe` del zip oficial. */
async function extractNodeExe(zipPath, destination) {
  const work = path.join(CACHE, 'node-extract');
  await fsp.rm(work, { recursive: true, force: true });
  await fsp.mkdir(work, { recursive: true });

  const systemTar = 'C:\\Windows\\System32\\tar.exe';
  try {
    if (process.platform === 'win32' && fs.existsSync(systemTar)) {
      // bsdtar (Windows 10+) lee zip; el tar de Git Bash no.
      execFileSync(systemTar, ['-xf', zipPath, '-C', work, `node-v${NODE_VERSION}-win-x64/node.exe`], {
        stdio: 'pipe',
      });
    } else {
      execFileSync('unzip', ['-o', '-j', zipPath, '*/node.exe', '-d', work], { stdio: 'pipe' });
    }
  } catch (error) {
    throw new Error(`no se pudo extraer node.exe: ${error.message}`);
  }

  const found = findFile(work, 'node.exe');
  if (!found) throw new Error('el zip de Node no contenía node.exe');
  fs.copyFileSync(found, destination);
  await fsp.rm(work, { recursive: true, force: true });
}

/** Cambia el subsistema PE de consola (3) a ventanas (2). */
function makeWindowless(exePath) {
  const buffer = fs.readFileSync(exePath);
  const peOffset = buffer.readUInt32LE(0x3c);
  if (buffer.readUInt32LE(peOffset) !== 0x00004550) throw new Error('node.exe no parece un ejecutable PE');

  const optional = peOffset + 24;
  const magic = buffer.readUInt16LE(optional);
  if (magic !== 0x20b && magic !== 0x10b) throw new Error(`cabecera PE inesperada (0x${magic.toString(16)})`);

  const subsystemOffset = optional + 68;
  const before = buffer.readUInt16LE(subsystemOffset);
  // 3 = consola, 2 = ventanas. Cualquier otro valor significa que no estamos
  // leyendo el campo esperado: mejor abortar que corromper el ejecutable.
  if (before !== 3 && before !== 2) throw new Error(`subsistema PE inesperado (${before})`);
  buffer.writeUInt16LE(2, subsystemOffset); // IMAGE_SUBSYSTEM_WINDOWS_GUI
  if (buffer.readUInt16LE(subsystemOffset) !== 2) throw new Error('no se pudo marcar el ejecutable como GUI');
  fs.writeFileSync(exePath, buffer);
  log(`subsistema PE ${before} → 2 (sin consola) en ${path.basename(exePath)}`);
}

function findMakensis() {
  if (process.env.MAKENSIS) return process.env.MAKENSIS;
  const nsisCache = path.join(CACHE, 'nsis');
  if (fs.existsSync(nsisCache)) {
    for (const entry of fs.readdirSync(nsisCache)) {
      for (const candidate of [path.join(nsisCache, entry, 'makensis.exe'), path.join(nsisCache, entry, 'Bin', 'makensis.exe')]) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return 'makensis';
}

async function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

  await fsp.mkdir(CACHE, { recursive: true });
  const zipPath = path.join(CACHE, NODE_ZIP);
  if (!fs.existsSync(zipPath)) await download(NODE_URL, zipPath);

  await fsp.rm(STAGE, { recursive: true, force: true });
  const runtime = path.join(STAGE, 'runtime');
  const app = path.join(STAGE, 'app');
  fs.mkdirSync(runtime, { recursive: true });
  fs.mkdirSync(app, { recursive: true });

  log('preparando el programa...');
  for (const item of APP_FILES) {
    const source = path.join(ROOT, item);
    if (!fs.existsSync(source)) throw new Error(`falta ${item} en el proyecto`);
    if (fs.statSync(source).isDirectory()) copyTree(source, path.join(app, item));
    else fs.copyFileSync(source, path.join(app, item));
  }

  log('preparando el runtime de Node...');
  const exe = path.join(runtime, 'mycloud-server.exe');
  await extractNodeExe(zipPath, exe);
  makeWindowless(exe);

  log('preparando cloudflared (túnel de Cloudflare)...');
  const cloudflaredZip = path.join(CACHE, CLOUDFLARED_FILE);
  if (!fs.existsSync(cloudflaredZip)) await download(CLOUDFLARED_URL, cloudflaredZip);
  const cloudflaredSize = fs.statSync(cloudflaredZip).size;
  const head = Buffer.alloc(2);
  const descriptor = fs.openSync(cloudflaredZip, 'r');
  fs.readSync(descriptor, head, 0, 2, 0);
  fs.closeSync(descriptor);
  if (head.toString('latin1') !== 'MZ') throw new Error('cloudflared descargado no es un ejecutable de Windows');
  fs.copyFileSync(cloudflaredZip, path.join(runtime, 'cloudflared.exe'));
  log(`cloudflared.exe incluido (${(cloudflaredSize / 1048576).toFixed(1)} MB)`);

  fs.copyFileSync(path.join(ROOT, 'installer', 'MyCloud.ico'), path.join(STAGE, 'MyCloud.ico'));

  log('compilando el instalador con NSIS...');
  const makensis = findMakensis();
  const args = [
    '-NOCD',
    `-DVERSION=${pkg.version}`,
    `-DSTAGE=${STAGE}`,
    `-DOUTFILE=${OUT_EXE}`,
    path.join(ROOT, 'installer', 'mycloud.nsi'),
  ];
  try {
    const output = execFileSync(makensis, args, { encoding: 'utf8', stdio: 'pipe' });
    const interesting = output
      .split(/\r?\n/)
      .filter((line) => /warning|error|Total size|Output:/i.test(line))
      .join('\n');
    if (interesting) console.log(interesting);
  } catch (error) {
    const details = `${error.stdout || ''}${error.stderr || ''}`.trim();
    throw new Error(`makensis falló: ${details || error.message}`);
  }

  const installerSize = fs.statSync(OUT_EXE).size;
  log(`listo: ${show(OUT_EXE)} (${(installerSize / 1024 / 1024).toFixed(1)} MB, con Node y cloudflared)`);
}

await main();
