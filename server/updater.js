import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { DATA_DIR, ROOT_DIR, UPDATE_CHECK_MS, UPDATE_URL, VERSION } from './config.js';
import { HttpError } from './fsutil.js';
import { appendLog } from './logs.js';
import { extractTarGz } from './tar.js';

/**
 * Actualizaciones dentro de la propia app.
 *
 * - El servidor consulta un manifiesto JSON (`MYCLOUD_UPDATE_URL`), no GitHub:
 *   el navegador nunca sale de MyCloud.
 * - El paquete se descarga, se comprueba con sha256 y se descomprime en
 *   `data/updates`, y después se copia sobre la instalación (sin tocar `data/`).
 * - Al terminar, el proceso se reinicia solo con la versión nueva.
 *
 * Manifiesto esperado:
 *   { "version": "1.1.0", "notes": "…", "file": "mycloud-1.1.0.tar.gz", "sha256": "…" }
 */

const UPDATES_DIR = path.join(DATA_DIR, 'updates');
const BUSY = new Set(['downloading', 'verifying', 'installing', 'restarting']);

/** Nunca se sobrescribe la configuración ni el código de desarrollo. */
const SKIP_NAMES = new Set([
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
  'mycloud.log',
]);

const state = {
  status: 'idle',
  currentVersion: VERSION,
  available: false,
  manifest: null,
  progress: 0,
  error: '',
  checkedAt: 0,
  message: '',
};

export function updateState() {
  return {
    ...state,
    configured: Boolean(UPDATE_URL),
    checkIntervalHours: Math.round(UPDATE_CHECK_MS / 3_600_000),
    busy: BUSY.has(state.status),
  };
}

function parseVersion(value) {
  return String(value || '')
    .replace(/^v/i, '')
    .split(/[.+-]/)
    .map((part) => Number.parseInt(part, 10))
    .map((part) => (Number.isFinite(part) ? part : 0));
}

export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  const size = Math.max(left.length, right.length);
  for (let index = 0; index < size; index += 1) {
    const diff = (left[index] || 0) - (right[index] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function downloadTo(url, destination, onProgress) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30 * 60 * 1000),
    headers: { accept: 'application/octet-stream' },
  });
  if (!response.ok || !response.body) throw new Error(`La descarga falló (HTTP ${response.status})`);
  const total = Number(response.headers.get('content-length')) || 0;
  let received = 0;
  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      if (total > 0) onProgress(Math.min(0.99, received / total));
      callback(null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(destination));
  onProgress(1);
}

async function findPackageRoot(directory) {
  if (fs.existsSync(path.join(directory, 'package.json'))) return directory;
  const items = await fsp.readdir(directory, { withFileTypes: true });
  const candidates = items.filter((item) => item.isDirectory() && !SKIP_NAMES.has(item.name));
  for (const candidate of candidates) {
    const nested = path.join(directory, candidate.name);
    if (fs.existsSync(path.join(nested, 'package.json'))) return nested;
  }
  throw new Error('El paquete descargado no contiene un package.json');
}

async function copyTree(from, to, skip) {
  const items = await fsp.readdir(from, { withFileTypes: true });
  await fsp.mkdir(to, { recursive: true });
  for (const item of items) {
    if (skip.has(item.name)) continue;
    const source = path.join(from, item.name);
    const target = path.join(to, item.name);
    if (item.isDirectory()) {
      await copyTree(source, target, skip);
    } else if (item.isFile()) {
      await fsp.copyFile(source, target);
    }
  }
}

export async function checkUpdate({ silent = false } = {}) {
  if (!UPDATE_URL) {
    state.status = 'idle';
    state.message = 'Configura MYCLOUD_UPDATE_URL para recibir actualizaciones';
    return updateState();
  }
  if (BUSY.has(state.status)) return updateState();
  state.status = 'checking';
  state.error = '';
  try {
    const response = await fetch(UPDATE_URL, {
      signal: AbortSignal.timeout(15_000),
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    });
    if (!response.ok) throw new Error(`El manifiesto respondió HTTP ${response.status}`);
    const manifest = await response.json();
    const version = String(manifest.version || '').trim();
    if (!version) throw new Error('El manifiesto no indica versión');
    state.manifest = {
      version,
      notes: String(manifest.notes || '').slice(0, 4000),
      file: String(manifest.file || ''),
      sha256: String(manifest.sha256 || '').toLowerCase(),
      size: Number(manifest.size) || 0,
    };
    state.available = compareVersions(version, VERSION) > 0;
    state.status = state.available ? 'available' : 'uptodate';
    state.checkedAt = Date.now();
    state.message = state.available ? `Nueva versión ${version} disponible` : 'La plataforma está al día';
    if (state.available) appendLog('info', 'actualizacion', `Nueva versión disponible: ${version}`);
    else if (!silent) appendLog('info', 'actualizacion', `Sin actualizaciones (instalada ${VERSION})`);
  } catch (err) {
    state.status = 'error';
    state.error = err.message;
    state.checkedAt = Date.now();
    state.message = 'No se pudo comprobar la actualización';
    appendLog('warn', 'actualizacion', `No se pudo comprobar la actualización: ${err.message}`);
  }
  return updateState();
}

async function runInstall() {
  const manifest = state.manifest;
  const archive = path.join(UPDATES_DIR, `mycloud-${manifest.version}.tar.gz`);
  const base = new URL(UPDATE_URL);
  const downloadUrl = manifest.file ? new URL(manifest.file, base).toString() : UPDATE_URL;

  try {
    state.status = 'downloading';
    state.progress = 0;
    state.error = '';
    appendLog('info', 'actualizacion', `Descargando la versión ${manifest.version}`);
    await downloadTo(downloadUrl, archive, (value) => {
      state.progress = value;
    });

    state.status = 'verifying';
    state.progress = 1;
    const hash = await sha256File(archive);
    if (manifest.sha256 && hash.toLowerCase() !== manifest.sha256) {
      throw new Error('El sha256 del paquete no coincide con el manifiesto');
    }

    state.status = 'installing';
    const staging = path.join(UPDATES_DIR, `stage-${manifest.version}`);
    await fsp.rm(staging, { recursive: true, force: true });
    await fsp.mkdir(staging, { recursive: true });
    await extractTarGz(archive, staging);
    const root = await findPackageRoot(staging);
    await fsp.access(path.join(root, 'server', 'index.js'));

    await copyTree(root, ROOT_DIR, SKIP_NAMES);
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});

    state.status = 'restarting';
    state.message = `Versión ${manifest.version} instalada, reiniciando`;
    appendLog('info', 'actualizacion', `Versión ${manifest.version} instalada; reiniciando el servidor`);
    scheduleRestart();
  } catch (err) {
    state.status = 'error';
    state.error = err.message;
    state.message = 'La actualización no se pudo aplicar';
    appendLog('error', 'actualizacion', `Actualización fallida: ${err.message}`);
  }
}

export function installUpdate() {
  if (!state.available || !state.manifest) throw new HttpError(409, 'No hay ninguna actualización disponible');
  if (BUSY.has(state.status)) throw new HttpError(409, 'Ya hay una actualización en curso');
  runInstall();
  return updateState();
}

function scheduleRestart() {
  const entry = path.join(ROOT_DIR, 'server', 'index.js');
  const logFile = path.join(DATA_DIR, 'mycloud.log');
  // Un lanzador independiente espera a que muera este proceso y arranca el
  // servidor nuevo: si arrancáramos de inmediato chocaríamos con el puerto.
  // La salida del nuevo proceso va a data/mycloud.log para no perderla.
  const launcher = `
    const { spawn } = require('node:child_process');
    const fs = require('node:fs');
    const path = require('node:path');
    let fd = 'ignore';
    try {
      fs.mkdirSync(path.dirname(${JSON.stringify(logFile)}), { recursive: true });
      fd = fs.openSync(${JSON.stringify(logFile)}, 'a');
    } catch {
      fd = 'ignore';
    }
    setTimeout(() => {
      const child = spawn(process.execPath, [${JSON.stringify(entry)}], {
        cwd: ${JSON.stringify(ROOT_DIR)},
        detached: true,
        stdio: ['ignore', fd, fd],
        windowsHide: true,
        env: process.env,
      });
      child.unref();
    }, 1500);
  `;
  try {
    const child = spawn(process.execPath, ['-e', launcher], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: process.env,
    });
    child.unref();
  } catch (err) {
    appendLog('error', 'actualizacion', `No se pudo programar el reinicio: ${err.message}`);
  }
  setTimeout(() => process.exit(0), 250);
}

export function startUpdateChecks() {
  if (!UPDATE_URL) return;
  setTimeout(() => checkUpdate({ silent: true }), 8000).unref?.();
  const timer = setInterval(() => checkUpdate({ silent: true }), UPDATE_CHECK_MS);
  timer.unref?.();
}
