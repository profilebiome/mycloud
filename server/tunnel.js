import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { DATA_DIR, HOST, PORT, ROOT_DIR } from './config.js';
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

// Dominios que ya son de otro sitio: el túnel de la app nunca debe reescribir su
// DNS (es lo que dejaba el dominio oficial con el error 1033).
const RESERVED_DOMAINS = new Set(['mycloud.profilebio.me', 'www.mycloud.profilebio.me']);

/** Lanza un error explicativo si el dominio pertenece al sitio oficial. */
export function assertAvailableDomain(domain) {
  const clean = String(domain || '').trim().toLowerCase().replace(/\.$/, '');
  if (!RESERVED_DOMAINS.has(clean)) return;
  const error = new Error(
    `${clean} es el sitio oficial de descargas de MyCloud y no puede apuntar a tu panel. ` +
      'Usa otro subdominio, por ejemplo cloud.tudominio.com.',
  );
  error.code = 'RESERVED_DOMAIN';
  throw error;
}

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

/**
 * cloudflared que instala el instalador de Windows junto a la app
 * (`runtime\cloudflared.exe`), para no depender de winget ni de la red.
 */
export function bundledBinaryPath() {
  const names = process.platform === 'win32' ? ['cloudflared.exe'] : ['cloudflared'];
  for (const folder of ['runtime', 'bin', '']) {
    for (const name of names) {
      const candidate = path.join(ROOT_DIR, folder, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return '';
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
  const bundled = bundledBinaryPath();
  if (bundled) return bundled;
  if (managedBinaryExists()) return binaryTarget().path;
  const version = await runVersion('cloudflared');
  return version ? 'cloudflared' : null;
}

export async function cloudflaredStatus() {
  if (versionCache.value && Date.now() - versionCache.at < CACHE_MS && install.status !== 'downloading') {
    return { ...versionCache.value, install: installState() };
  }
  const bundled = bundledBinaryPath();
  const managed = managedBinaryExists();
  const version = bundled
    ? await runVersion(bundled)
    : managed
      ? await runVersion(binaryTarget().path)
      : await runVersion('cloudflared');
  const value = {
    installed: Boolean(version),
    managed,
    bundled: Boolean(bundled),
    source: bundled
      ? 'incluido con MyCloud'
      : managed
        ? 'descargado por MyCloud'
        : version
          ? 'sistema'
          : '',
    version: version || '',
    path: bundled || (managed ? binaryTarget().path : version ? 'cloudflared' : ''),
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
  // Solo puede haber un túnel activo a la vez.
  stopNamedTunnel();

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

/* --------------------- túnel con nombre (dominio propio) ------------------- */

/**
 * Flujo con dominio propio, sin salir de la app:
 *   1. `cloudflared tunnel login` una sola vez (abre el navegador; el usuario
 *      autoriza su cuenta y cloudflared guarda cert.pem).
 *   2. La app crea el túnel si no existe, crea la ruta DNS del dominio y
 *      arranca `cloudflared tunnel run` con un config de ingress local.
 *   3. El proceso queda vivo y se reanuda al reiniciar el servidor.
 * No hay ningún dominio escrito en el código: siempre viene del usuario.
 */

const CF_HOME = process.env.TUNNEL_ORIGIN_CERT
  ? path.dirname(process.env.TUNNEL_ORIGIN_CERT)
  : path.join(process.env.USERPROFILE || process.env.HOME || os.homedir(), '.cloudflared');
const CERT_FILE = path.join(CF_HOME, 'cert.pem');
const TUNNEL_NAME = 'mycloud';

const named = { child: null, url: '', startedAt: 0, error: '', tunnelId: '', hostname: '', tunnels: [] };
const login = { child: null, url: '', startedAt: 0, error: '' };

export function namedTunnelState() {
  return {
    loggedIn: fs.existsSync(CERT_FILE),
    running: Boolean(named.child),
    url: named.url,
    hostname: named.hostname,
    tunnelId: named.tunnelId,
    name: named.name || TUNNEL_NAME,
    tunnels: named.tunnels,
    startedAt: named.startedAt,
    error: named.error,
    login: {
      running: Boolean(login.child),
      url: login.url,
      error: login.error,
    },
  };
}

function runCf(binary, args, { timeout = 90_000 } = {}) {
  return new Promise((resolve) => {
    execFile(binary, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        error: error ? error.message : '',
      });
    });
  });
}

async function binaryForTunnel() {
  let binary = await resolveBinary();
  if (!binary) {
    await installCloudflared();
    binary = await resolveBinary();
  }
  if (!binary) throw new Error('cloudflared no está disponible');
  return binary;
}

async function listTunnels(binary) {
  const result = await runCf(binary, ['tunnel', 'list', '--output', 'json']);
  if (!result.ok) return { tunnels: [], error: (result.stderr || result.error).trim() };
  try {
    const parsed = JSON.parse(result.stdout || '[]');
    return { tunnels: Array.isArray(parsed) ? parsed : [], error: '' };
  } catch {
    return { tunnels: [], error: 'Respuesta inesperada de cloudflared' };
  }
}

/** Abre el navegador para autorizar la cuenta de Cloudflare (una sola vez). */
export async function startCloudflareLogin() {
  if (fs.existsSync(CERT_FILE)) return namedTunnelState();
  if (login.child) return namedTunnelState();
  const binary = await binaryForTunnel();
  login.child = null;
  login.url = '';
  login.error = '';
  login.startedAt = Date.now();
  const child = spawn(binary, ['tunnel', 'login'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  login.child = child;
  const consume = (chunk) => {
    const text = String(chunk);
    const match = /https:\/\/dash\.cloudflare\.com\/argotunnel[^\s"'<>]+/.exec(text);
    if (match && !login.url) {
      login.url = match[0];
      appendLog('info', 'tunel', 'Esperando la autorización de Cloudflare en el navegador');
    }
  };
  child.stdout.on('data', consume);
  child.stderr.on('data', consume);
  child.on('error', (error) => {
    login.error = error.message;
    login.child = null;
  });
  child.on('exit', (code) => {
    login.child = null;
    if (!fs.existsSync(CERT_FILE)) {
      login.error = `El inicio de sesión no se completó (código ${code})`;
      appendLog('warn', 'tunel', login.error);
    } else {
      appendLog('info', 'tunel', 'Cuenta de Cloudflare autorizada');
    }
  });
  return namedTunnelState();
}

export function stopNamedTunnel() {
  const child = named.child;
  if (child) {
    try {
      child.kill();
    } catch {
      /* ya estaba cerrado */
    }
  }
  const wasRunning = Boolean(child);
  named.child = null;
  named.startedAt = 0;
  named.error = '';
  if (wasRunning) appendLog('info', 'tunel', 'Túnel con dominio detenido');
  return namedTunnelState();
}

/**
 * Crea (si hace falta) el túnel, la ruta DNS del dominio y arranca cloudflared.
 * El dominio llega por parámetro: nunca está escrito en el proyecto.
 */
export async function connectNamedTunnel(hostname, { tunnelName = '' } = {}) {
  const domain = String(hostname || '').trim().toLowerCase();
  if (!domain) throw new Error('Indica el dominio que quieres usar');
  assertAvailableDomain(domain);
  if (!fs.existsSync(CERT_FILE)) {
    const error = new Error('Primero hay que iniciar sesión en Cloudflare (una sola vez)');
    error.code = 'NEED_LOGIN';
    throw error;
  }

  stopQuickTunnel();
  stopNamedTunnel();
  const binary = await binaryForTunnel();

  const listed = await listTunnels(binary);
  if (listed.error) throw new Error(`Cloudflare no respondió: ${listed.error}`);
  named.tunnels = listed.tunnels.map((item) => ({
    id: item.id,
    name: item.name,
    createdAt: item.created_at || '',
    connections: Array.isArray(item.connections) ? item.connections.length : 0,
  }));

  const wanted = String(tunnelName || '').trim();
  const label = domain.split('.')[0];
  const hasCredentials = (item) => Boolean(item?.id && fs.existsSync(path.join(CF_HOME, `${item.id}.json`)));

  let tunnel = null;
  let created = false;

  if (wanted) {
    tunnel = listed.tunnels.find((item) => item.name === wanted || item.id === wanted) || null;
    if (tunnel && !hasCredentials(tunnel)) {
      const error = new Error(
        `El túnel «${tunnel.name}» no tiene credenciales en este equipo (se creó en otro sitio). ` +
          'Elige «Automático» para crear uno aquí y apuntar tu dominio a él.',
      );
      error.code = 'NEED_CREDENTIALS';
      throw error;
    }
  } else {
    // Preferencia: un túnel que ya tenga credenciales en este equipo y que
    // encaje con el dominio; si no hay ninguno, se crea uno nuevo.
    const local = listed.tunnels.filter(hasCredentials);
    tunnel = local.find((item) => item.name && label.includes(item.name.toLowerCase())) || local[0] || null;
  }

  if (!tunnel) {
    const baseName = TUNNEL_NAME;
    let name = baseName;
    for (let attempt = 1; attempt <= 20 && listed.tunnels.some((item) => item.name === name); attempt += 1) {
      name = `${baseName}-${attempt + 1}`;
    }
    appendLog('info', 'tunel', `Creando el túnel «${name}»`);
    const result = await runCf(binary, ['tunnel', 'create', name]);
    if (!result.ok) throw new Error(`No se pudo crear el túnel: ${(result.stderr || result.error).trim()}`);
    const again = await listTunnels(binary);
    tunnel = again.tunnels.find((item) => item.name === name);
    created = true;
    if (!tunnel) throw new Error('El túnel se creó pero no aparece en la lista');
  }

  const tunnelId = tunnel.id;
  const credentials = path.join(CF_HOME, `${tunnelId}.json`);
  if (!fs.existsSync(credentials)) {
    throw new Error(`Falta el archivo de credenciales del túnel (${credentials})`);
  }

  // Si el túnel ya existía, el dominio probablemente ya tiene su ruta DNS.
  // Solo se crea cuando el túnel es nuevo; si falla por "ya existe" se avisa.
  let routeMessage = '';
  if (created) {
    appendLog('info', 'tunel', `Configurando el dominio ${domain}`);
    // --overwrite-dns corrige el caso típico del error 1033: el dominio ya tenía
    // una ruta DNS apuntando a un túnel que no está conectado.
    const route = await runCf(binary, ['tunnel', 'route', 'dns', '--overwrite-dns', tunnel.name, domain]);
    const routeOutput = `${route.stdout}\n${route.stderr}`.trim();
    const already = /already (exists|configured)|record with that host|duplicate/i.test(routeOutput);
    if (!route.ok && !already) {
      throw new Error(`No se pudo crear el DNS de ${domain}: ${routeOutput}`);
    }
    routeMessage = already ? 'El DNS ya existía y se mantiene' : 'DNS apuntado a este túnel';
  }

  const configDirectory = path.join(DATA_DIR, 'cloudflared');
  await fsp.mkdir(configDirectory, { recursive: true });
  const configPath = path.join(configDirectory, 'config.yml');
  const yaml = [
    `tunnel: ${tunnelId}`,
    `credentials-file: ${credentials}`,
    'ingress:',
    `  - hostname: ${domain}`,
    `    service: ${localTarget()}`,
    '  - service: http_status:404',
    '',
  ].join('\n');
  await fsp.writeFile(configPath, yaml, 'utf8');

  const child = spawn(binary, ['--config', configPath, 'tunnel', 'run', tunnel.name || TUNNEL_NAME], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  named.child = child;
  named.tunnelId = tunnelId;
  named.name = tunnel.name || TUNNEL_NAME;
  named.hostname = domain;
  named.url = `https://${domain}`;
  named.startedAt = Date.now();
  named.error = '';

  let buffer = '';
  const consume = (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (/\bERR\b|error|failed/i.test(line) && !/no error/i.test(line)) {
        named.error = line.trim().slice(0, 300);
      }
    }
  };
  child.stdout.on('data', consume);
  child.stderr.on('data', consume);
  child.on('error', (error) => {
    named.error = error.message;
    named.child = null;
  });
  child.on('exit', (code) => {
    if (named.child === child) {
      named.child = null;
      named.error = named.error || `cloudflared terminó (código ${code})`;
      appendLog('warn', 'tunel', `El túnel con dominio se ha cerrado: ${named.error}`);
    }
  });

  try {
    setPublicAccess({ publicUrl: named.url, mode: 'domain', domain, tunnelName: named.name });
  } catch {
    /* el estado en memoria sigue valiendo */
  }
  if (routeMessage) appendLog('info', 'tunel', `${routeMessage} (${tunnel.name})`);
  appendLog('info', 'tunel', `Túnel con dominio activo: ${domain} con «${tunnel.name}»`);
  return namedTunnelState();
}

/** Al arrancar: si el modo es dominio propio, se intenta reconectar. */
export async function resumeNamedTunnel() {
  const config = tunnelConfig();
  if (config.mode !== 'domain' || !config.domain) return null;
  try {
    return await connectNamedTunnel(config.domain, { tunnelName: config.tunnelName });
  } catch (error) {
    appendLog('warn', 'tunel', `No se pudo reconectar el dominio: ${error.message}`);
    return null;
  }
}

/** Estado combinado para la API de acceso. */
export function tunnelRuntime() {
  return {
    quick: quickTunnelState(),
    named: namedTunnelState(),
    running: Boolean(quick.child) || Boolean(named.child),
    url: named.child ? named.url : quick.url,
  };
}

let tunnelsCache = { at: 0, list: [] };

/** Lista de túneles de la cuenta (con caché corta: la UI consulta a menudo). */
export async function refreshNamedTunnels({ force = false } = {}) {
  if (!fs.existsSync(CERT_FILE)) {
    named.tunnels = [];
    return named.tunnels;
  }
  if (!force && Date.now() - tunnelsCache.at < 15_000) {
    named.tunnels = tunnelsCache.list;
    return named.tunnels;
  }
  try {
    // Solo se listan túneles si cloudflared ya está: abrir la pestaña de acceso
    // no debe descargar 50 MB por su cuenta.
    const binary = await resolveBinary();
    if (!binary) {
      named.tunnels = [];
      return named.tunnels;
    }
    const listed = await listTunnels(binary);
    if (!listed.error) {
      named.tunnels = listed.tunnels.map((item) => ({
        id: item.id,
        name: item.name,
        createdAt: item.created_at || '',
        connections: Array.isArray(item.connections) ? item.connections.length : 0,
      }));
      tunnelsCache = { at: Date.now(), list: named.tunnels };
    }
  } catch {
    /* sin lista: se queda la anterior */
  }
  return named.tunnels;
}
