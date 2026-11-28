import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { DATA_DIR, HOST, PORT } from './config.js';
import { appendLog } from './logs.js';
import { setPublicAccess, tunnelConfig } from './state.js';

/**
 * cloudflared gestionado por la propia app.
 *
 * - Si no está en el sistema, se descarga el binario oficial a `data/bin`
 *   (no hace falta administrador ni winget/apt) y se usa ese.
 * - Con el túnel rápido se arranca el proceso, se lee del stderr la URL
 *   `https://….trycloudflare.com` y se guarda como URL pública.
 * - El túnel con dominio propio necesita `cloudflared tunnel login` una vez
 *   (lo guía la interfaz con los comandos exactos).
 */

const BIN_DIR = path.join(DATA_DIR, 'bin');
const RELEASES = 'https://github.com/cloudflare/cloudflared/releases/latest/download';
const ASSETS = {
  'win32-x64': { file: 'cloudflared.exe', url: `${RELEASES}/cloudflared-windows-amd64.exe` },
  'win32-arm64': { file: 'cloudflared.exe', url: `${RELEASES}/cloudflared-windows-arm64.exe` },
  'linux-x64': { file: 'cloudflared', url: `${RELEASES}/cloudflared-linux-amd64` },
  'linux-arm64': { file: 'cloudflared', url: `${RELEASES}/cloudflared-linux-arm64` },
  'linux-arm': { file: 'cloudflared', url: `${RELEASES}/cloudflared-linux-arm` },
};

const CACHE_MS = 60_000;
let versionCache = { at: 0, value: null };

const install = { status: 'idle', progress: 0, error: '', startedAt: 0, finishedAt: 0 };
let quick = { child: null, url: '', startedAt: 0, error: '', waiters: [] };

export function localTarget() {
  const host = HOST === '0.0.0.0' ? 'localhost' : HOST;
  return `http://${host}:${PORT}`;
}

export function binaryTarget() {
  const asset = ASSETS[`${process.platform}-${process.arch}`];
  return {
    supported: Boolean(asset),
    url: asset?.url || '',
    platform: `${process.platform}-${process.arch}`,
    path: asset ? path.join(BIN_DIR, asset.file) : '',
  };
}

export function managedBinaryExists() {
  const target = binaryTarget();
  return Boolean(target.path && fs.existsSync(target.path));
}

function runVersion(binary) {
  return new Promise((resolve) => {
    execFile(binary, ['--version'], { timeout: 8000, windowsHide: true }, (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }
      resolve(String(stdout || '').trim().split('\n')[0] || 'cloudflared');
    });
  });
}

/** Ruta del binario a usar: el gestionado si existe, si no el del sistema. */
export async function resolveBinary() {
  if (managedBinaryExists()) return binaryTarget().path;
  const version = await runVersion('cloudflared');
  return version ? 'cloudflared' : null;
}

export async function cloudflaredStatus() {
  if (versionCache.value && Date.now() - versionCache.at < CACHE_MS && install.status !== 'downloading') {
    return { ...versionCache.value, install: installState() };
  }
  const managed = managedBinaryExists();
  const version = managed ? await runVersion(binaryTarget().path) : await runVersion('cloudflared');
  const value = {
    installed: Boolean(version),
    managed,
    source: managed ? 'descargado por MyCloud' : version ? 'sistema' : '',
    version: version || '',
    path: managed ? binaryTarget().path : version ? 'cloudflared' : '',
    supported: binaryTarget().supported,
    platform: binaryTarget().platform,
  };
  versionCache = { at: Date.now(), value };
  return { ...value, install: installState() };
}

function installState() {
  return {
    status: install.status,
    progress: install.progress,
    error: install.error,
    startedAt: install.startedAt,
    finishedAt: install.finishedAt,
  };
}

export function installProgress() {
  return installState();
}

async function downloadBinary(url, destination, onProgress) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10 * 60 * 1000), redirect: 'follow' });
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

/** Descarga el binario oficial a data/bin. Sin permisos de administrador. */
export async function installCloudflared() {
  if (install.status === 'downloading') return installState();
  const target = binaryTarget();
  if (!target.supported) {
    throw new Error(`No hay binario automático para ${target.platform}. Instálalo a mano desde cloudflare.com`);
  }
  if (managedBinaryExists() || (await runVersion('cloudflared'))) {
    install.status = 'installed';
    install.progress = 1;
    install.error = '';
    install.finishedAt = Date.now();
    return installState();
  }

  install.status = 'downloading';
  install.progress = 0;
  install.error = '';
  install.startedAt = Date.now();
  install.finishedAt = 0;
  appendLog('info', 'tunel', `Descargando cloudflared (${target.platform})`);

  const temp = `${target.path}.download`;
  try {
    await fsp.mkdir(BIN_DIR, { recursive: true });
    await downloadBinary(target.url, temp, (value) => {
      install.progress = value;
    });
    if (process.platform !== 'win32') await fsp.chmod(temp, 0o755);
    await fsp.rename(temp, target.path);
    versionCache = { at: 0, value: null };
    const version = await runVersion(target.path);
    if (!version) throw new Error('El binario descargado no se pudo ejecutar');
    install.status = 'installed';
    install.progress = 1;
    install.finishedAt = Date.now();
    appendLog('info', 'tunel', `cloudflared instalado (${version})`);
  } catch (error) {
    await fsp.rm(temp, { force: true }).catch(() => {});
    install.status = 'error';
    install.error = error.message;
    install.finishedAt = Date.now();
    appendLog('error', 'tunel', `No se pudo instalar cloudflared: ${error.message}`);
    throw error;
  }
  return installState();
}

/* ------------------------------ túnel rápido ------------------------------ */

export function quickTunnelState() {
  const config = tunnelConfig();
  return {
    running: Boolean(quick.child),
    url: quick.url,
    startedAt: quick.startedAt,
    error: quick.error,
    autoStart: config.mode === 'quick',
  };
}

function settleQuick(error) {
  const waiters = quick.waiters.splice(0);
  for (const waiter of waiters) {
    if (error) waiter.reject(new Error(error));
    else waiter.resolve(quick.url);
  }
}

function handleLine(line) {
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(line);
  if (!match || quick.url) return;
  quick.url = match[0];
  quick.error = '';
  try {
    setPublicAccess({ publicUrl: quick.url, mode: 'quick', quickUrl: quick.url });
  } catch {
    /* la URL se queda en memoria aunque no se pueda guardar */
  }
  appendLog('info', 'tunel', `Túnel rápido activo: ${quick.url}`);
  settleQuick(null);
}

/** Arranca el túnel rápido y espera a tener la URL (máx. 40 s). */
export async function startQuickTunnel({ auto = false } = {}) {
  if (quick.child) return { ...quickTunnelState(), started: false };

  let binary = await resolveBinary();
  if (!binary) {
    await installCloudflared();
    binary = await resolveBinary();
  }
  if (!binary) throw new Error('cloudflared no está disponible');

  quick = { child: null, url: '', startedAt: Date.now(), error: '', waiters: [] };

  const child = spawn(binary, ['tunnel', '--url', localTarget(), '--no-autoupdate'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  quick.child = child;

  let buffer = '';
  const consume = (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) handleLine(line);
  };
  child.stdout.on('data', consume);
  child.stderr.on('data', consume);

  const started = new Promise((resolve, reject) => {
    quick.waiters.push({ resolve, reject });
    setTimeout(() => {
      if (!quick.url) reject(new Error('El túnel no devolvió una URL a tiempo'));
    }, 40_000);
  });

  child.on('error', (error) => {
    quick.error = error.message;
    quick.child = null;
    settleQuick(error.message);
    appendLog('error', 'tunel', `Error del túnel: ${error.message}`);
  });
  child.on('exit', (code) => {
    if (quick.child === child) {
      quick.child = null;
      if (!quick.url) quick.error = `El túnel terminó con código ${code}`;
      settleQuick(quick.url ? null : `El túnel terminó con código ${code}`);
      if (quick.url) appendLog('warn', 'tunel', 'El túnel rápido se ha cerrado');
    }
  });

  appendLog('info', 'tunel', auto ? 'Reanudando el túnel rápido' : 'Arrancando el túnel rápido');
  const url = await started;
  versionCache = { at: 0, value: null };
  return { ...quickTunnelState(), started: true, url };
}

export function stopQuickTunnel() {
  const child = quick.child;
  if (!child) return { ...quickTunnelState(), stopped: false };
  const previousUrl = quick.url;
  try {
    child.kill();
  } catch {
    /* ya estaba terminado */
  }
  quick.child = null;
  quick.url = '';
  quick.error = '';
  // Una URL de trycloudflare deja de existir al cerrar el túnel: no se queda
  // guardada como «URL en uso» para no generar enlaces muertos.
  if (previousUrl && tunnelConfig().mode === 'quick') {
    try {
      setPublicAccess({ publicUrl: '', mode: 'quick', domain: '' });
    } catch {
      /* se ignora */
    }
  }
  appendLog('info', 'tunel', 'Túnel rápido detenido');
  return { ...quickTunnelState(), stopped: true };
}

/** Al arrancar: si el acceso configurado es el túnel rápido, se reanuda solo. */
export async function resumeQuickTunnel() {
  const config = tunnelConfig();
  if (config.mode !== 'quick') return null;
  try {
    const state = await startQuickTunnel({ auto: true });
    return state;
  } catch (error) {
    appendLog('warn', 'tunel', `No se pudo reanudar el túnel: ${error.message}`);
    return null;
  }
}

/* --------------------------- comandos manuales ---------------------------- */

export function accessCommands() {
  const target = localTarget();
  const config = tunnelConfig();
  const domain = config.domain || 'cloud.tudominio.com';
  return {
    install:
      process.platform === 'win32'
        ? 'winget install --id Cloudflare.cloudflared'
        : process.platform === 'darwin'
          ? 'brew install cloudflared'
          : 'sudo apt install cloudflared',
    quick: `cloudflared tunnel --url ${target}`,
    domain: [
      'cloudflared tunnel login',
      'cloudflared tunnel create mycloud',
      `cloudflared tunnel route dns mycloud ${domain}`,
      `cloudflared tunnel run --url ${target} mycloud`,
    ],
  };
}

export function installCommand(platform = process.platform) {
  return accessCommands().install;
}
