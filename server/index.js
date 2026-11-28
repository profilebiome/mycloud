import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import https from 'node:https';

import {
  APP_NAME,
  DATA_DIR,
  HOST,
  PORT,
  PUBLIC_BASE_URL,
  PUBLIC_DIR,
  SESSION_TTL_MS,
  VERSION,
} from './config.js';
import {
  SESSION_COOKIE,
  clientErrorLimiter,
  createShareTicket,
  hasEnvPassword,
  isShareTicketValid,
  loginLimiter,
  shareLimiter,
} from './auth.js';
import {
  HttpError,
  breadcrumbs,
  driveOf,
  httpErrorFrom,
  isDriveRoot,
  isSamePath,
  isWithin,
  listDirectory,
  parentOf,
  respondWithFile,
  safeJoinWithin,
  sanitizeName,
  statPath,
} from './fsutil.js';
import {
  ROLES,
  allUsers,
  can,
  createSessionTicket,
  createUser,
  deleteUser,
  findByUsername,
  isConfigured,
  isUsable,
  migrateLegacyAdmin,
  publicUser,
  setPassword,
  touchLogin,
  updateUser,
  userFromTicket,
  usersCount,
  validatePassword,
  verifyUserPassword,
} from './users.js';
import { allDrives, isVisiblePath, visibleDrives } from './drives.js';
import {
  hiddenDrives,
  listenLan,
  publicUrl,
  setHiddenDrives,
  setListenLan,
  setPublicAccess,
  theme,
  tunnelConfig,
} from './state.js';
import { appendLog, clearLogs, listLogs, logSummary, scopes as logScopes } from './logs.js';
import { checkUpdate, installUpdate, startUpdateChecks, updateState } from './updater.js';
import {
  accessCommands,
  assertAvailableDomain,
  cloudflaredStatus,
  connectNamedTunnel,
  installCloudflared,
  installProgress,
  localTarget,
  namedTunnelState,
  quickTunnelState,
  refreshNamedTunnels,
  resumeNamedTunnel,
  resumeQuickTunnel,
  startCloudflareLogin,
  startQuickTunnel,
  stopNamedTunnel,
  stopQuickTunnel,
  tunnelRuntime,
} from './tunnel.js';
import { buildDownload } from './packaging.js';
import {
  allShares,
  checkSharePassword,
  createShare,
  findByToken,
  publicShare,
  registerDownload,
  removeShare,
  shareState,
} from './shares.js';

/* --------------------------------- arranque ------------------------------- */

// El instalador de Windows arranca este archivo con un ejecutable sin ventana
// de consola: si stdout no existe, un console.log no debe tumbar el servidor.
for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
  const original = console[method].bind(console);
  console[method] = (...args) => {
    try {
      original(...args);
    } catch {
      /* sin consola: el registro está en data/logs.json */
    }
  };
}

const CLI_FLAGS = new Set(process.argv.slice(2));

/** Archivo con el PID del servidor: permite pararlo sin abrir una consola. */
const PID_FILE = path.join(DATA_DIR, 'server.pid');

function readPidFile() {
  try {
    const data = JSON.parse(fs.readFileSync(PID_FILE, 'utf8'));
    return data && Number(data.pid) > 0 ? data : null;
  } catch {
    return null;
  }
}

/** ¿El servidor apuntado por el pidfile sigue siendo el nuestro? */
async function stopTargetAlive(info) {
  try {
    const response = await fetch(`http://${info.host || '127.0.0.1'}:${info.port}/healthz`, {
      signal: AbortSignal.timeout(2500),
    });
    const body = await response.json();
    return response.ok && Number(body.pid) === Number(info.pid);
  } catch {
    return false;
  }
}

if (CLI_FLAGS.has('--stop')) {
  const info = readPidFile();
  if (!info) {
    console.log(`[${APP_NAME}] no hay ningún servidor en marcha (falta ${PID_FILE})`);
    process.exit(1);
  }
  if (!(await stopTargetAlive(info))) {
    fs.rmSync(PID_FILE, { force: true });
    console.log(`[${APP_NAME}] el servidor ya no estaba en marcha; he borrado ${PID_FILE}`);
    process.exit(1);
  }
  try {
    process.kill(info.pid);
    fs.rmSync(PID_FILE, { force: true });
    console.log(`[${APP_NAME}] servidor detenido (pid ${info.pid})`);
    process.exit(0);
  } catch (error) {
    console.log(`[${APP_NAME}] no se pudo detener el servidor ${info.pid}: ${error.message}`);
    process.exit(1);
  }
}

/* --------------------------------- helpers -------------------------------- */

function json(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

function addCookie(res, req, name, value, maxAgeMs) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAgeMs != null) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAgeMs / 1000))}`);
  if (isHttps(req)) parts.push('Secure');
  const previous = res.getHeader('Set-Cookie');
  const list = previous ? (Array.isArray(previous) ? previous.slice() : [previous]) : [];
  list.push(parts.join('; '));
  res.setHeader('Set-Cookie', list);
}

function clearCookie(res, req, name) {
  addCookie(res, req, name, '', 0);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const out = Object.create(null);
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const key = part.slice(0, index).trim();
    let value = part.slice(index + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* valor no codificado */
    }
    if (key) out[key] = value;
  }
  return out;
}

function isHttps(req) {
  if (req.socket && req.socket.encrypted) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

function baseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const stored = publicUrl();
  if (stored) return stored;
  const host = req.headers['x-forwarded-host'] || req.headers.host || `${HOST}:${PORT}`;
  return `${isHttps(req) ? 'https' : 'http'}://${host}`;
}

/** Solo la raíz: https://dominio (sin ruta, sin barra final). */
function normalizePublicUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  // Tolerante a lo que la gente pega: «HTTPS://dominio.com/», «https://https://dominio.com».
  const scheme = /^http:\/\//i.test(text) ? 'http' : 'https';
  const rest = text.replace(/^(?:https?:\/\/)+/i, '').replace(/\/+$/, '');
  const host = rest.split('/')[0];
  if (!/^[a-z0-9.-]+(?::\d{2,5})?$/i.test(host) || !host.includes('.')) {
    throw new HttpError(
      400,
      'La URL pública no es válida: escribe solo el dominio, por ejemplo https://cloud.tudominio.com',
    );
  }
  return `${scheme}://${host.toLowerCase()}`;
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.socket.remoteAddress || 'desconocida';
}

function currentUser(req) {
  return userFromTicket(parseCookies(req)[SESSION_COOKIE]);
}

function requireUser(req, permission) {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'Sesión no válida o caducada');
  if (permission && !can(user, permission)) {
    throw new HttpError(403, 'Tu usuario no tiene permiso para esta acción');
  }
  return user;
}

async function readJsonBody(req, limit = 100 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Solicitud demasiado grande');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Cuerpo JSON no válido');
  }
}

function shareCookieName(token) {
  return `mycloud_share_${token}`;
}

/** Impide que una operación destructiva alcance la carpeta de datos de MyCloud. */
function assertOutsideData(target, message) {
  if (isWithin(DATA_DIR, target) || isWithin(target, DATA_DIR)) throw new HttpError(403, message);
}

/** Ninguna ruta que no esté en una unidad visible puede tocarse. */
async function assertVisiblePath(target) {
  if (!(await isVisiblePath(target))) {
    throw new HttpError(403, 'Esa unidad no está disponible en MyCloud');
  }
  // La carpeta de datos (usuarios, hashes, secreto, registro) no se sirve nunca,
  // ni siquiera en sistemas donde convive con los archivos (p. ej. Linux, donde
  // la única unidad visible es la raíz).
  if (isWithin(DATA_DIR, target)) {
    throw new HttpError(403, 'La carpeta de datos de MyCloud no es accesible desde el panel');
  }
}

function platformLabel() {
  return process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : process.platform;
}

/* --------------------------- cómo se entra aquí --------------------------- */

// `--lan` obliga a escuchar en toda la red local; si no, manda HOST/MYCLOUD_HOST
// y, en último caso, la preferencia guardada desde «Mi cuenta».
const ENV_HOST = Boolean((process.env.HOST || process.env.MYCLOUD_HOST || '').trim());
const WANTS_LAN = CLI_FLAGS.has('--lan') || (!ENV_HOST && listenLan());
let listenHost = WANTS_LAN ? '0.0.0.0' : HOST;

function isLoopback(host) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(String(host).toLowerCase());
}

/** Direcciones para entrar desde el móvil u otro equipo de la red. */
function lanUrls(host = listenHost) {
  if (isLoopback(host)) return [];
  const urls = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const address of list || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      urls.push({ name, address: address.address, url: `http://${address.address}:${PORT}` });
    }
  }
  return urls;
}

/** Abre una URL en el navegador del equipo (sin bloquear ni fallar si no hay). */
function openInBrowser(url) {
  const attempts =
    process.platform === 'win32'
      ? [
          ['cmd', ['/c', 'start', '', url]],
          ['rundll32', ['url.dll,FileProtocolHandler', url]],
          ['explorer.exe', [url]],
        ]
      : process.platform === 'darwin'
        ? [['open', [url]]]
        : [
            ['xdg-open', [url]],
            ['gio', ['open', url]],
          ];
  for (const [command, args] of attempts) {
    try {
      const result = spawnSync(command, args, { timeout: 5000, windowsHide: true, stdio: 'ignore' });
      if (!result.error) return true;
    } catch {
      /* se prueba el siguiente */
    }
  }
  logToFile(`no se pudo abrir el navegador para ${url}`);
  return false;
}

/** Registro de arranque para cuando no hay consola (instalador de Windows). */
function logToFile(message, detail = '') {
  try {
    const line = `${new Date().toISOString()} ${message}${detail ? ` → ${detail}` : ''}\n`;
    fs.appendFileSync(path.join(DATA_DIR, 'mycloud.log'), line);
  } catch {
    /* sin registro tampoco pasa nada */
  }
}

/** ¿Este puerto ya lo ocupa un MyCloud nuestro? Devuelve su URL o ''. */
async function runningInstanceUrl() {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/healthz`, { signal: AbortSignal.timeout(2500) });
    const body = await response.json();
    if (response.ok && body.app === APP_NAME) return `http://127.0.0.1:${PORT}`;
  } catch {
    /* no hay nadie escuchando */
  }
  return '';
}

/* ------------------------------- middleware ------------------------------- */

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, urlPath) {
  let relative;
  try {
    relative = decodeURIComponent(urlPath);
  } catch {
    throw new HttpError(400, 'Ruta no válida');
  }
  if (relative === '/' || relative === '') relative = '/index.html';
  const full = path.join(PUBLIC_DIR, path.normalize(relative).replace(/^[\\/]+/, ''));
  if (!isWithin(PUBLIC_DIR, full)) throw new HttpError(403, 'Ruta no permitida');

  let stats;
  try {
    stats = fs.statSync(full);
  } catch {
    throw new HttpError(404, 'No encontrado');
  }
  if (!stats.isFile()) throw new HttpError(404, 'No encontrado');

  res.setHeader('Content-Type', STATIC_TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream');
  res.setHeader('Content-Length', String(stats.size));
  res.setHeader('Last-Modified', stats.mtime.toUTCString());
  // El panel se cambia al actualizar: el HTML nunca se guarda en caché; los
  // recursos se revalidan con ETag (respuesta 304 si no cambiaron).
  const isHtml = path.extname(full).toLowerCase() === '.html';
  const etag = `W/"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`;
  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', isHtml ? 'no-store' : 'no-cache');
  if (!isHtml && req.headers['if-none-match'] === etag) {
    res.removeHeader('Content-Length');
    res.writeHead(304);
    res.end();
    return;
  }
  res.writeHead(200);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(full);
  stream.on('error', (err) => {
    console.error(`[mycloud] error sirviendo ${full}: ${err.message}`);
    res.destroy(err);
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/* --------------------------------- sesión -------------------------------- */

async function handleSession(req, res) {
  const user = currentUser(req);
  const drives = user ? await visibleDrives() : [];
  const configured = isConfigured();
  const setup = configured && user ? null : await setupInfo();
  json(res, 200, {
    appName: APP_NAME,
    configured,
    authenticated: Boolean(user),
    user: user ? publicUser(user) : null,
    baseUrl: baseUrl(req),
    publicUrl: publicUrl(),
    accessMode: tunnelConfig().mode,
    version: VERSION,
    localUrl: `http://127.0.0.1:${PORT}`,
    lanEnabled: !isLoopback(listenHost),
    listenHost,
    lanUrls: lanUrls(),
    tunnelRunning: Boolean(tunnelRuntime().running),
    platform: process.platform,
    platformLabel: platformLabel(),
    hostname: os.hostname(),
    envManaged: hasEnvPassword(),
    theme: theme(),
    drives: drives.map((drive) => ({ name: drive.name, label: drive.label, path: drive.root })),
    setup,
  });
}

/** Datos para terminar de configurar en el asistente de primer uso. */
async function setupInfo() {
  const cloudflared = await cloudflaredStatus();
  return {
    localTarget: localTarget(),
    localUrl: baseUrl({ headers: {}, socket: {} }),
    port: PORT,
    cloudflared,
    commands: accessCommands(),
    publicUrl: publicUrl(),
    envBaseUrl: Boolean(PUBLIC_BASE_URL),
    tunnel: quickTunnelState(),
    named: namedTunnelState(),
  };
}

async function handleSetup(req, res) {
  if (isConfigured()) throw new HttpError(409, 'MyCloud ya tiene usuarios configurados');
  const { username, password, access } = await readJsonBody(req);
  const user = createUser({ username: username || 'admin', password, role: 'admin', kind: 'fijo' });

  // El asistente puede dejar configurado el acceso público en el mismo paso.
  if (access && typeof access === 'object') {
    const url = normalizePublicUrl(access.publicUrl || '');
    setPublicAccess({
      publicUrl: url,
      mode: access.mode,
      domain: access.domain,
      quickUrl: access.quickUrl,
    });
  }

  appendLog('info', 'acceso', `Primer administrador creado: ${user.username}`);
  addCookie(res, req, SESSION_COOKIE, createSessionTicket(user), SESSION_TTL_MS);
  json(res, 201, { ok: true, user: publicUser(user), setup: await setupInfo(), access: accessInfo(req) });
}

function accessInfo(req) {
  return {
    publicUrl: publicUrl(),
    effectiveBaseUrl: baseUrl(req),
    envManaged: Boolean(PUBLIC_BASE_URL),
    tunnel: tunnelConfig(),
    localTarget: localTarget(),
    commands: accessCommands(),
    runtime: quickTunnelState(),
    named: namedTunnelState(),
    running: tunnelRuntime(),
  };
}

async function handleLogin(req, res) {
  const body = await readJsonBody(req);
  const username = String(body.username ?? '').trim();
  const password = String(body.password ?? '');
  const ip = clientIp(req);
  const limit = loginLimiter.hit(`${ip}|${username.toLowerCase()}`);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(limit.retryAfter / 1000)));
    throw new HttpError(429, 'Demasiados intentos. Vuelve a probar en unos minutos.');
  }
  if (!isConfigured()) throw new HttpError(409, 'Primero crea el usuario administrador');

  const user = findByUsername(username);
  if (!user || !verifyUserPassword(user, password)) {
    appendLog('warn', 'acceso', `Intento fallido para «${username || '(vacío)'}» desde ${ip}`);
    throw new HttpError(401, 'Usuario o contraseña incorrectos');
  }
  if (!isUsable(user)) {
    const motivo = user.active === false ? 'cuenta desactivada' : 'cuenta caducada';
    appendLog('warn', 'acceso', `Acceso rechazado para «${user.username}»: ${motivo}`);
    throw new HttpError(403, user.active === false ? 'Esta cuenta está desactivada' : 'Esta cuenta ha caducado');
  }
  loginLimiter.reset(`${ip}|${username.toLowerCase()}`);
  touchLogin(user);
  appendLog('info', 'acceso', `Entrada de «${user.username}» (${user.role}) desde ${ip}`);
  addCookie(res, req, SESSION_COOKIE, createSessionTicket(user), SESSION_TTL_MS);
  json(res, 200, { ok: true, user: publicUser(user) });
}

async function handleChangePassword(req, res) {
  const user = requireUser(req);
  const { current, next } = await readJsonBody(req);
  if (!verifyUserPassword(user, current)) throw new HttpError(401, 'La contraseña actual no es correcta');
  validatePassword(next);
  const updated = setPassword(user.id, next);
  appendLog('info', 'acceso', `Contraseña actualizada por «${user.username}»`);
  addCookie(res, req, SESSION_COOKIE, createSessionTicket(updated), SESSION_TTL_MS);
  json(res, 200, { ok: true });
}

/* -------------------------------- archivos ------------------------------- */

async function handleDrives(req, res) {
  const user = requireUser(req, 'files:read');
  const drives = await visibleDrives();
  json(res, 200, {
    drives: drives.map((drive) => ({
      name: drive.name,
      label: drive.label,
      path: drive.root,
      external: drive.external,
      type: drive.type,
      total: drive.total,
      free: drive.free,
    })),
    home: drives[0]?.root || null,
    platform: process.platform,
    hostname: os.hostname(),
    role: user.role,
  });
}

async function handleList(req, res, url) {
  requireUser(req, 'files:read');
  const available = await visibleDrives();
  const target = url.searchParams.get('path') || available[0]?.root;
  if (!target) throw new HttpError(404, 'No hay ninguna unidad disponible');
  if (!path.isAbsolute(target)) throw new HttpError(400, 'La ruta debe ser absoluta');
  await assertVisiblePath(target);
  const entries = await listDirectory(target);
  json(res, 200, {
    path: path.resolve(target),
    parent: parentOf(target),
    breadcrumbs: breadcrumbs(target),
    drive: driveOf(target),
    entries,
  });
}

async function handleDownload(req, res, url) {
  requireUser(req, 'files:read');
  const target = url.searchParams.get('path');
  if (!target) throw new HttpError(400, 'Falta el parámetro path');
  if (!path.isAbsolute(target)) throw new HttpError(400, 'La ruta debe ser absoluta');
  await assertVisiblePath(target);
  const stats = await statPath(target);
  if (!stats) throw new HttpError(404, 'El archivo no existe');
  if (stats.isDirectory()) throw new HttpError(400, 'No se puede descargar una carpeta aquí');
  respondWithFile(req, res, target, { stats, name: path.basename(target) });
}

async function handleRaw(req, res, url) {
  requireUser(req, 'files:read');
  const target = url.searchParams.get('path');
  if (!target) throw new HttpError(400, 'Falta el parámetro path');
  if (!path.isAbsolute(target)) throw new HttpError(400, 'La ruta debe ser absoluta');
  await assertVisiblePath(target);
  const stats = await statPath(target);
  if (!stats || stats.isDirectory()) throw new HttpError(404, 'El archivo no existe');
  respondWithFile(req, res, target, { stats, name: path.basename(target), disposition: 'inline' });
}

async function uniqueTarget(dir, name, overwrite) {
  const parsed = path.parse(name);
  let candidate = path.join(dir, name);
  if (overwrite) return { filePath: candidate, finalName: name };
  let counter = 1;
  while (await statPath(candidate)) {
    candidate = path.join(dir, `${parsed.name} (${counter})${parsed.ext}`);
    counter += 1;
    if (counter > 999) throw new HttpError(409, 'Demasiados archivos con el mismo nombre');
  }
  return { filePath: candidate, finalName: path.basename(candidate) };
}

async function handleUpload(req, res, url) {
  requireUser(req, 'files:write');
  const dir = url.searchParams.get('path');
  if (!dir) throw new HttpError(400, 'Falta la carpeta de destino');
  if (!path.isAbsolute(dir)) throw new HttpError(400, 'La ruta debe ser absoluta');
  await assertVisiblePath(dir);
  const dirStats = await statPath(dir);
  if (!dirStats || !dirStats.isDirectory()) throw new HttpError(404, 'La carpeta de destino no existe');

  const rawName = url.searchParams.get('name') || req.headers['x-file-name'] || '';
  const name = sanitizeName(rawName);
  const overwrite = url.searchParams.get('overwrite') === '1';
  const { filePath, finalName } = await uniqueTarget(dir, name, overwrite);
  if (overwrite) {
    const existing = await statPath(filePath);
    if (existing && existing.isDirectory()) throw new HttpError(409, `«${finalName}» es una carpeta`);
  }

  const tmp = path.join(DATA_DIR, 'tmp', `upload-${crypto.randomUUID()}`);
  try {
    await pipeline(req, fs.createWriteStream(tmp));
    try {
      await fsp.rename(tmp, filePath);
    } catch (err) {
      // Renombrar entre discos distintos (C: → D:) no es posible: copiamos.
      if (err.code !== 'EXDEV') throw err;
      await fsp.copyFile(tmp, filePath);
      await fsp.rm(tmp, { force: true }).catch(() => {});
    }
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }

  const stats = await statPath(filePath);
  json(res, 201, {
    name: finalName,
    path: filePath,
    size: stats ? stats.size : null,
  });
}

async function handleMkdir(req, res) {
  requireUser(req, 'files:write');
  const { path: dir, name } = await readJsonBody(req);
  if (!dir) throw new HttpError(400, 'Falta la carpeta base');
  if (!path.isAbsolute(String(dir))) throw new HttpError(400, 'La ruta debe ser absoluta');
  await assertVisiblePath(String(dir));
  const baseStats = await statPath(String(dir));
  if (!baseStats) throw new HttpError(404, 'La carpeta base no existe');
  if (!baseStats.isDirectory()) throw new HttpError(400, 'La ruta base no es una carpeta');
  const safe = sanitizeName(name);
  const target = path.join(String(dir), safe);
  if (await statPath(target)) throw new HttpError(409, 'Ya existe un elemento con ese nombre');
  await fsp.mkdir(target);
  json(res, 201, { name: safe, path: target });
}

async function handleRename(req, res) {
  requireUser(req, 'files:write');
  const { path: target, name } = await readJsonBody(req);
  if (!target) throw new HttpError(400, 'Falta la ruta');
  if (!path.isAbsolute(String(target))) throw new HttpError(400, 'La ruta debe ser absoluta');
  if (isDriveRoot(target)) throw new HttpError(400, 'No se puede renombrar una unidad completa');
  await assertVisiblePath(String(target));
  const stats = await statPath(target);
  if (!stats) throw new HttpError(404, 'El elemento no existe');
  const safe = sanitizeName(name);
  const resolved = path.resolve(target);
  const next = path.join(path.dirname(resolved), safe);
  assertOutsideData(next, 'No se puede mover nada a la carpeta de datos de MyCloud');
  assertOutsideData(resolved, 'No se puede renombrar la carpeta de datos de MyCloud');
  if (!isSamePath(next, resolved) && (await statPath(next))) {
    throw new HttpError(409, 'Ya existe un elemento con ese nombre');
  }
  await fsp.rename(resolved, next);
  json(res, 200, { name: safe, path: next });
}

async function handleDelete(req, res) {
  requireUser(req, 'files:write');
  const { paths } = await readJsonBody(req);
  if (!Array.isArray(paths) || paths.length === 0) throw new HttpError(400, 'No hay nada que eliminar');
  const deleted = [];
  for (const target of paths) {
    if (typeof target !== 'string' || !path.isAbsolute(target)) continue;
    if (isDriveRoot(target)) throw new HttpError(400, 'No se puede eliminar una unidad completa');
    assertOutsideData(target, 'No se puede eliminar la carpeta de datos de MyCloud');
    await assertVisiblePath(target);
    const stats = await statPath(target);
    if (!stats) continue;
    await fsp.rm(target, { recursive: true, force: true });
    deleted.push(target);
  }
  json(res, 200, { deleted });
}

/* -------------------------------- enlaces -------------------------------- */

function adminShare(share, baseUrlValue) {
  return {
    ...publicShare(share, baseUrlValue),
    id: share.id,
    path: share.path,
    ownerId: share.ownerId || null,
    ownerName: share.ownerName || null,
  };
}

async function handleListShares(req, res) {
  requireUser(req, 'shares:read');
  const base = baseUrl(req);
  json(res, 200, { shares: allShares().map((share) => adminShare(share, base)) });
}

async function handleCreateShare(req, res) {
  const user = requireUser(req, 'shares:write');
  const body = await readJsonBody(req);
  const target = body.path;
  if (typeof target !== 'string' || !path.isAbsolute(target)) throw new HttpError(400, 'Ruta no válida');
  if (isWithin(DATA_DIR, target)) throw new HttpError(403, 'No se puede compartir la carpeta de datos de MyCloud');
  await assertVisiblePath(target);
  if (body.password != null && String(body.password).length > 0 && String(body.password).length < 4) {
    throw new HttpError(400, 'La contraseña del enlace debe tener al menos 4 caracteres');
  }
  const share = await createShare({
    target,
    password: body.password ? String(body.password) : null,
    expiresInHours: body.expiresInHours,
    maxDownloads: body.maxDownloads,
    owner: user,
  });
  appendLog('info', 'enlaces', `«${user.username}» compartió «${share.name}»`, share.token);
  json(res, 201, { share: adminShare(share, baseUrl(req)) });
}

async function handleDeleteShare(req, res, id) {
  const user = requireUser(req, 'shares:write');
  const share = allShares().find((item) => item.id === id);
  if (!removeShare(id)) throw new HttpError(404, 'El enlace no existe');
  appendLog('info', 'enlaces', `«${user.username}» revocó el enlace de «${share?.name || id}»`);
  json(res, 200, { ok: true });
}

/* ------------------------------ enlaces públicos -------------------------- */

async function loadShare(token) {
  const share = findByToken(token);
  if (!share) throw new HttpError(404, 'Este enlace no existe o fue eliminado');
  if (!(await isVisiblePath(share.path))) {
    throw new HttpError(404, 'Este enlace ya no está disponible');
  }
  return share;
}

function assertShareUsable(share) {
  const state = shareState(share);
  if (state.expired) throw new HttpError(410, 'Este enlace ha caducado');
  if (state.exhausted) throw new HttpError(410, 'Este enlace alcanzó su límite de descargas');
  if (!state.exists) throw new HttpError(404, 'El contenido compartido ya no está disponible');
}

function shareUnlocked(req, share) {
  if (!share.passwordHash) return true;
  return isShareTicketValid(share.token, parseCookies(req)[shareCookieName(share.token)]);
}

async function handlePublicInfo(req, res, token) {
  const share = await loadShare(token);
  const data = publicShare(share, baseUrl(req));
  data.unlocked = shareUnlocked(req, share);
  data.breadcrumbs = [];
  if (data.isDir && data.unlocked) {
    data.breadcrumbs = [{ name: share.name, rel: '' }];
  }
  json(res, 200, data);
}

async function handleUnlock(req, res, token) {
  const share = await loadShare(token);
  assertShareUsable(share);
  const limit = shareLimiter.hit(`${clientIp(req)}|${token}`);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(limit.retryAfter / 1000)));
    throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
  }
  if (!share.passwordHash) {
    json(res, 200, { ok: true, unlocked: true });
    return;
  }
  const { password } = await readJsonBody(req);
  if (!checkSharePassword(share, password)) throw new HttpError(401, 'Contraseña incorrecta');
  shareLimiter.reset(`${clientIp(req)}|${token}`);
  addCookie(res, req, shareCookieName(token), createShareTicket(token), 12 * 60 * 60 * 1000);
  json(res, 200, { ok: true, unlocked: true });
}

async function handleShareListing(req, res, token, url) {
  const share = await loadShare(token);
  assertShareUsable(share);
  if (!shareUnlocked(req, share)) throw new HttpError(401, 'Este enlace está protegido con contraseña');
  if (!share.isDir) throw new HttpError(400, 'Este enlace no es una carpeta');

  const rel = url.searchParams.get('path') || '';
  const target = safeJoinWithin(share.path, rel);
  const entries = await listDirectory(target);
  const relativeOf = (full) => path.relative(share.path, full).split(path.sep).join('/');

  json(res, 200, {
    path: path.relative(share.path, target).split(path.sep).join('/'),
    entries: entries.map((entry) => ({
      ...entry,
      rel: relativeOf(entry.path),
    })),
    breadcrumbs: [
      { name: share.name, rel: '' },
      ...path
        .relative(share.path, target)
        .split(path.sep)
        .filter(Boolean)
        .map((part, index, all) => ({
          name: part,
          rel: all.slice(0, index + 1).join('/'),
        })),
    ],
  });
}

async function handleShareDownloadByRel(req, res, token, url) {
  const rel = url.searchParams.get('path') || '';
  return streamShareFile(req, res, token, rel);
}

async function streamShareFile(req, res, token, rel) {
  const share = await loadShare(token);
  assertShareUsable(share);
  if (!shareUnlocked(req, share)) {
    res.writeHead(302, { Location: `/s/${encodeURIComponent(token)}?locked=1` });
    res.end();
    return;
  }

  let target = path.resolve(share.path);
  if (share.isDir) {
    if (!rel) {
      res.writeHead(302, { Location: `/s/${encodeURIComponent(token)}` });
      res.end();
      return;
    }
    target = safeJoinWithin(share.path, rel);
  }

  const stats = await statPath(target);
  if (!stats) throw new HttpError(404, 'El archivo no existe');
  if (stats.isDirectory()) throw new HttpError(400, 'Esa ruta es una carpeta');

  respondWithFile(req, res, target, {
    stats,
    name: path.basename(target),
    onStream: () => registerDownload(share),
  });
}

/* ------------------------------ administración ---------------------------- */

async function handleAdminUsers(req, res) {
  requireUser(req, 'users:manage');
  json(res, 200, { users: allUsers().map((user) => publicUser(user)), roles: ROLES });
}

async function handleAdminCreateUser(req, res) {
  const actor = requireUser(req, 'users:manage');
  const body = await readJsonBody(req);
  const user = createUser({
    username: body.username,
    password: body.password,
    role: body.role || 'invitado',
    kind: body.kind || 'fijo',
    expiresAt: body.expiresAt,
    name: body.name,
  });
  appendLog('info', 'usuarios', `«${actor.username}» creó a «${user.username}» (${user.role}/${user.kind})`);
  json(res, 201, { user: publicUser(user) });
}

async function handleAdminUpdateUser(req, res, id) {
  const actor = requireUser(req, 'users:manage');
  const body = await readJsonBody(req);
  if (id === actor.id && body.role && body.role !== 'admin') {
    throw new HttpError(400, 'No puedes quitarte el rol de administrador');
  }
  if (id === actor.id && body.active === false) {
    throw new HttpError(400, 'No puedes desactivar tu propio usuario');
  }
  const user = updateUser(id, body);
  const changes = Object.keys(body).filter((key) => key !== 'password');
  if (body.password) changes.push('password');
  appendLog('info', 'usuarios', `«${actor.username}» editó a «${user.username}» (${changes.join(', ')})`);
  json(res, 200, { user: publicUser(user) });
}

async function handleAdminDeleteUser(req, res, id) {
  const actor = requireUser(req, 'users:manage');
  if (id === actor.id) throw new HttpError(400, 'No puedes borrar tu propio usuario');
  const removed = deleteUser(id);
  appendLog('info', 'usuarios', `«${actor.username}» eliminó a «${removed.username}»`);
  json(res, 200, { ok: true });
}

async function handleAdminDrives(req, res) {
  requireUser(req, 'drives:manage');
  const drives = await allDrives({ fresh: true });
  json(res, 200, { drives, hidden: hiddenDrives() });
}

async function handleAdminSetDrives(req, res) {
  const actor = requireUser(req, 'drives:manage');
  const body = await readJsonBody(req);
  if (!Array.isArray(body.hidden)) throw new HttpError(400, 'Falta la lista de unidades ocultas');
  const hidden = setHiddenDrives(body.hidden);
  const drives = await allDrives({ fresh: true });
  appendLog(
    'info',
    'unidades',
    `«${actor.username}» actualizó las unidades visibles`,
    drives
      .filter((drive) => drive.visible)
      .map((drive) => drive.name)
      .join(', ') || 'ninguna',
  );
  json(res, 200, { drives, hidden });
}

function tmpStats() {
  const dir = path.join(DATA_DIR, 'tmp');
  try {
    const names = fs.readdirSync(dir);
    let bytes = 0;
    for (const name of names) {
      try {
        bytes += fs.statSync(path.join(dir, name)).size;
      } catch {
        /* archivo movido */
      }
    }
    return { files: names.length, bytes };
  } catch {
    return { files: 0, bytes: 0 };
  }
}

async function handleAdminStatus(req, res) {
  requireUser(req, 'system:manage');
  const drives = await allDrives();
  const users = allUsers();
  const shares = allShares();
  const missingShares = shares.filter((share) => !shareState(share).exists);
  const expiredShares = shares.filter((share) => shareState(share).expired);
  const expiredUsers = users.filter((user) => !isUsable(user));
  const tmp = tmpStats();

  const checks = [];
  let writable = true;
  const probe = path.join(DATA_DIR, `.probe-${crypto.randomUUID()}`);
  try {
    await fsp.writeFile(probe, 'ok');
    await fsp.rm(probe, { force: true });
  } catch {
    writable = false;
  }
  checks.push({
    id: 'data',
    level: writable ? 'ok' : 'error',
    label: writable ? 'Carpeta de datos escribible' : 'No se puede escribir en la carpeta de datos',
    detail: DATA_DIR,
  });
  checks.push({
    id: 'drives',
    level: drives.some((drive) => drive.visible) ? 'ok' : 'warn',
    label: `${drives.filter((drive) => drive.visible).length} de ${drives.length} unidades visibles`,
    detail: drives
      .filter((drive) => drive.visible)
      .map((drive) => drive.name)
      .join(', ') || 'Ninguna unidad activa',
  });
  checks.push({
    id: 'shares',
    level: missingShares.length ? 'warn' : 'ok',
    label: missingShares.length
      ? `${missingShares.length} ${missingShares.length === 1 ? 'enlace apunta' : 'enlaces apuntan'} a archivos que ya no existen`
      : `${shares.length} ${shares.length === 1 ? 'enlace correcto' : 'enlaces correctos'}`,
    detail: expiredShares.length ? `${expiredShares.length} ${expiredShares.length === 1 ? 'caducado' : 'caducados'}` : '',
  });
  checks.push({
    id: 'tmp',
    level: tmp.files ? 'warn' : 'ok',
    label: tmp.files ? `${tmp.files} ${tmp.files === 1 ? 'archivo temporal' : 'archivos temporales'} sin terminar` : 'Sin archivos temporales',
    detail: tmp.files ? `${Math.round(tmp.bytes / 1024)} KB` : '',
  });
  checks.push({
    id: 'users',
    level: expiredUsers.length ? 'warn' : 'ok',
    label: `${users.length} ${users.length === 1 ? 'usuario' : 'usuarios'} · ${expiredUsers.length} ${expiredUsers.length === 1 ? 'caducado o desactivado' : 'caducados o desactivados'}`,
    detail: '',
  });

  const usage = driveOf(DATA_DIR);
  json(res, 200, {
    app: {
      name: APP_NAME,
      version: VERSION,
      node: process.version,
      platform: platformLabel(),
      hostname: os.hostname(),
      uptimeSeconds: Math.round(process.uptime()),
      dataDir: DATA_DIR,
      baseUrl: baseUrl(req),
      envManaged: hasEnvPassword(),
    },
    counts: {
      users: users.length,
      admins: users.filter((user) => user.role === 'admin').length,
      shares: shares.length,
      missingShares: missingShares.length,
      expiredShares: expiredShares.length,
      expiredUsers: expiredUsers.length,
      tmpFiles: tmp.files,
      logErrors: logSummary().error,
    },
    checks,
    storage: usage,
    theme: theme(),
    update: updateState(),
    logs: logSummary(),
  });
}

async function handleAdminMaintenance(req, res) {
  const actor = requireUser(req, 'system:manage');
  const body = await readJsonBody(req);
  const action = String(body.action || '');
  if (action === 'clean-tmp') {
    const dir = path.join(DATA_DIR, 'tmp');
    const names = await fsp.readdir(dir).catch(() => []);
    await Promise.all(names.map((name) => fsp.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {})));
    appendLog('info', 'mantenimiento', `«${actor.username}» limpió ${names.length} temporal(es)`);
    json(res, 200, { ok: true, removed: names.length });
    return;
  }
  if (action === 'prune-shares') {
    const broken = allShares().filter((share) => !shareState(share).exists || shareState(share).expired);
    for (const share of broken) removeShare(share.id);
    appendLog('info', 'mantenimiento', `«${actor.username}» eliminó ${broken.length} enlace(s) roto(s)`);
    json(res, 200, { ok: true, removed: broken.length });
    return;
  }
  throw new HttpError(400, 'Acción de mantenimiento desconocida');
}

/* ------------------------------- registro --------------------------------- */

async function handleAdminLogs(req, res, url) {
  requireUser(req, 'system:manage');
  const entries = listLogs({
    level: url.searchParams.get('level') || '',
    scope: url.searchParams.get('scope') || '',
    query: url.searchParams.get('q') || '',
    limit: url.searchParams.get('limit') || 200,
  });
  json(res, 200, { entries, summary: logSummary(), scopes: logScopes() });
}

async function handleAdminClearLogs(req, res) {
  const actor = requireUser(req, 'system:manage');
  const removed = clearLogs();
  appendLog('info', 'registro', `«${actor.username}» vació el registro (${removed} entrada(s))`);
  json(res, 200, { ok: true, removed });
}

async function handleClientError(req, res) {
  const limit = clientErrorLimiter.hit(clientIp(req));
  if (!limit.allowed) {
    json(res, 429, { ok: false });
    return;
  }
  const body = await readJsonBody(req, 20 * 1024);
  const message = String(body.message || 'Error del navegador').slice(0, 300);
  const where = [body.source, body.line ? `${body.line}:${body.column || 0}` : '', body.url]
    .filter(Boolean)
    .join(' · ');
  appendLog('error', 'cliente', message, [where, body.stack].filter(Boolean).join('\n').slice(0, 2000));
  json(res, 202, { ok: true });
}

/* ---------------------------- acceso público ----------------------------- */

async function handleAdminAccess(req, res) {
  requireUser(req, 'system:manage');
  await refreshNamedTunnels().catch(() => {});
  json(res, 200, {
    ...accessInfo(req),
    cloudflared: await cloudflaredStatus(),
    platform: process.platform,
  });
}

/** Activa o desactiva el acceso desde la red local (sin reiniciar). */
async function handleAdminNetwork(req, res) {
  const actor = requireUser(req, 'system:manage');
  const body = await readJsonBody(req);
  const lan = body.lan === true;
  if (ENV_HOST) {
    throw new HttpError(409, 'La interfaz la fija HOST/MYCLOUD_HOST en el entorno: quítalo para cambiar esto desde el panel');
  }
  const target = lan ? '0.0.0.0' : '127.0.0.1';
  if (target === listenHost) {
    setListenLan(lan);
    json(res, 200, { lan, listenHost, lanUrls: lanUrls() });
    return;
  }
  // Se responde antes de cambiar de interfaz: al reabrir se cortan las conexiones.
  json(res, 200, { lan, listenHost: target, lanUrls: lanUrls(target) });
  appendLog('info', 'acceso', `«${actor.username}» ${lan ? 'abrió' : 'cerró'} el acceso desde la red local`);
  setTimeout(() => {
    listenOn(lan).catch((error) =>
      appendLog('error', 'servidor', `No se pudo cambiar la interfaz: ${error.message}`),
    );
  }, 300).unref();
}

async function handleAdminSetAccess(req, res) {
  const actor = requireUser(req, 'system:manage');
  const body = await readJsonBody(req);
  const mode = ['local', 'quick', 'domain'].includes(body.mode) ? body.mode : 'local';
  const domain = String(body.domain || '').trim();
  const quickUrl = String(body.quickUrl || '').trim();
  const url = normalizePublicUrl(body.publicUrl || '');

  if (mode === 'domain' && !url) {
    throw new HttpError(400, 'Indica la URL de tu dominio (por ejemplo https://cloud.tudominio.com)');
  }
  if (mode === 'quick' && url && !/^https:\/\//i.test(url)) {
    throw new HttpError(400, 'La URL del túnel de Cloudflare debe ser https://…');
  }

  const saved = setPublicAccess({ publicUrl: url, mode, domain, quickUrl });
  // Si se deja de usar el túnel rápido, no se queda abierto en segundo plano.
  if (mode !== 'quick') stopQuickTunnel();
  appendLog(
    'info',
    'acceso',
    `«${actor.username}» configuró el acceso público`,
    url ? `${mode} · ${url}` : 'solo red local',
  );
  json(res, 200, { ...accessInfo(req), ...saved, cloudflared: await cloudflaredStatus() });
}

async function handleAdminTestAccess(req, res) {
  requireUser(req, 'system:manage');
  const body = await readJsonBody(req).catch(() => ({}));
  const target = normalizePublicUrl(body.publicUrl || '') || publicUrl() || baseUrl(req);
  const started = Date.now();

  const probe = async (url) => {
    try {
      const response = await fetch(`${url}/healthz`, {
        signal: AbortSignal.timeout(8000),
        headers: { 'cache-control': 'no-cache' },
      });
      const text = await response.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      return {
        ok: response.ok && Boolean(data?.ok),
        status: response.status,
        app: data?.app || '',
        text: data ? '' : text.slice(0, 2000),
      };
    } catch (err) {
      return { ok: false, status: 0, error: err.cause?.code || err.message };
    }
  };

  const result = await probe(target);

  // Cloudflare devuelve su propia página cuando el túnel no está conectado.
  if (!result.ok && result.text && /cloudflare tunnel|error (code:?\s*)?1033|unable to resolve (this )?host|is currently unable to resolve/i.test(result.text)) {
    result.tunnelError = 1033;
    result.hint =
      'Cloudflare responde 1033: el dominio apunta a un túnel que no está conectado desde este equipo. Pulsa «Conectar mi dominio» para que MyCloud arranque cloudflared con ese dominio.';
  }

  if (!result.ok && !result.hint && result.status === 0) {
    // Un túnel recién creado puede tardar en resolver por el DNS del equipo,
    // aunque el dominio ya exista en internet. Se distinguen los casos.
    let parsed = null;
    try {
      parsed = new URL(target);
    } catch {
      parsed = null;
    }
    const hostname = parsed?.hostname || '';
    if (hostname && !/^(localhost|127\.|\[?::1)/.test(hostname)) {
      let addresses = [];
      try {
        const resolver = new dns.Resolver({ timeout: 4000, tries: 1 });
        resolver.setServers(['1.1.1.1', '8.8.8.8']);
        addresses = await resolver.resolve4(hostname);
      } catch {
        addresses = [];
      }
      if (addresses.length) {
        // Se comprueba por IP (con SNI y Host correctos) para no depender del DNS local.
        const direct = parsed.protocol === 'https:' ? await probeByAddress(parsed, addresses[0]) : { ok: false };
        result.dns = 'local-only';
        if (direct.ok) {
          result.ok = true;
          result.status = direct.status;
          result.app = direct.app || '';
          result.byAddress = addresses[0];
          result.hint =
            'Túnel funcionando (comprobado por IP). El DNS de este equipo aún no resuelve el dominio: los demás equipos deberían entrar sin problema; aquí puede tardar un par de minutos.';
        } else {
          result.hint =
            'El dominio ya existe en internet, pero el DNS de este equipo todavía no lo resuelve. Suele tardar un par de minutos: vuelve a probar en un momento.';
        }
      } else {
        result.dns = 'missing';
        result.hint =
          'Cloudflare todavía no ha publicado el dominio (suele tardar unos segundos). Si sigue así, el túnel puede no estar conectado.';
      }
    } else {
      const local = await probe(localTarget());
      result.dns = 'local';
      result.hint = local.ok
        ? 'El servidor local responde, pero la URL pública no.'
        : 'El servidor local tampoco responde en ese momento.';
    }
  }

  json(res, 200, { ...result, ms: Date.now() - started, url: target });
}

/** Pide /healthz a una IP concreta conservando Host y SNI del dominio. */
function probeByAddress(parsed, address) {
  return new Promise((resolve) => {
    const request = https.request(
      {
        host: address,
        servername: parsed.hostname,
        port: parsed.port || 443,
        path: '/healthz',
        method: 'GET',
        timeout: 8000,
        family: address.includes(':') ? 6 : 4,
        headers: { Host: parsed.hostname, 'cache-control': 'no-cache', accept: 'application/json' },
      },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => {
          let ok = false;
          let app = '';
          try {
            const data = JSON.parse(body);
            ok = response.statusCode === 200 && Boolean(data.ok);
            app = data.app || '';
          } catch {
            ok = false;
          }
          resolve({ ok, status: response.statusCode || 0, app });
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', (error) => resolve({ ok: false, status: 0, error: error.code || error.message }));
    request.end();
  });
}

/* --------------------------- cloudflared y túnel --------------------------- */

async function handleAdminCloudflared(req, res) {
  requireUser(req, 'system:manage');
  json(res, 200, { ...(await cloudflaredStatus()), install: installProgress() });
}

async function handleAdminInstallCloudflared(req, res) {
  const actor = requireUser(req, 'system:manage');
  const status = await cloudflaredStatus();
  if (status.installed) {
    json(res, 200, { ...status, install: installProgress() });
    return;
  }
  appendLog('info', 'tunel', `«${actor.username}» pidió instalar cloudflared`);
  // La descarga son decenas de MB: se lanza y la interfaz consulta el progreso.
  installCloudflared().catch(() => {});
  json(res, 202, { installing: true, install: installProgress() });
}

async function handleAdminStartTunnel(req, res) {
  requireUser(req, 'system:manage');
  try {
    const state = await startQuickTunnel();
    json(res, 200, { ...state, publicUrl: publicUrl(), access: accessInfo(req) });
  } catch (err) {
    throw new HttpError(502, err.message);
  }
}

async function handleAdminStopTunnel(req, res) {
  requireUser(req, 'system:manage');
  stopQuickTunnel();
  const state = stopNamedTunnel();
  json(res, 200, { ...state, access: accessInfo(req) });
}

async function handleAdminLoginCloudflare(req, res) {
  const actor = requireUser(req, 'system:manage');
  appendLog('info', 'tunel', `«${actor.username}» inició sesión en Cloudflare`);
  const state = await startCloudflareLogin();
  json(res, 200, { ...state, access: accessInfo(req) });
}

async function handleAdminConnectNamed(req, res) {
  const actor = requireUser(req, 'system:manage');
  const body = await readJsonBody(req).catch(() => ({}));
  // El dominio sale siempre de lo que escribe el usuario, nunca del código.
  let hostname = String(body.hostname || body.domain || '').trim();
  if (!hostname && body.publicUrl) {
    try {
      hostname = new URL(String(body.publicUrl)).hostname;
    } catch {
      hostname = '';
    }
  }
  hostname = hostname.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').replace(/\.$/, '').toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(hostname)) {
    throw new HttpError(400, 'Escribe un dominio válido (por ejemplo cloud.tudominio.com)');
  }
  // El dominio del sitio oficial de descargas no se puede reclamar: el túnel
  // reescribiría su DNS y dejaría la web con el error 1033.
  try {
    assertAvailableDomain(hostname);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  try {
    const tunnelName = String(body.tunnelName || '').trim();
    if (tunnelName && !/^[A-Za-z0-9_-]{1,64}$/.test(tunnelName)) {
      throw new HttpError(400, 'Nombre de túnel no válido');
    }
    const state = await connectNamedTunnel(hostname, { tunnelName });
    appendLog('info', 'acceso', `«${actor.username}» conectó el dominio ${hostname}`);
    // Si Cloudflare sigue devolviendo 1033, el DNS apunta a otro túnel.
    let warning = '';
    try {
      const probe = await fetch(`${state.url}/healthz`, { signal: AbortSignal.timeout(6000) });
      const text = await probe.text();
      if (!probe.ok && /1033|cloudflare tunnel|unable to resolve/i.test(text)) {
        warning = `Cloudflare sigue devolviendo 1033: el DNS de ${hostname} puede estar apuntando a otro túnel. Elige otro túnel en la lista y vuelve a conectar.`;
        appendLog('warn', 'tunel', warning);
      }
    } catch {
      /* aún sin DNS: normal en los primeros segundos */
    }

    json(res, 200, { ...state, warning, access: accessInfo(req) });
  } catch (err) {
    if (err.code === 'NEED_LOGIN' || err.code === 'NEED_CREDENTIALS') {
      json(res, 409, {
        error: err.message,
        needLogin: err.code === 'NEED_LOGIN',
        needCredentials: err.code === 'NEED_CREDENTIALS',
        named: namedTunnelState(),
      });
      return;
    }
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, err.message);
  }
}

/* -------------------------- descargas de la app --------------------------- */

async function handleDownloadApp(req, res, kind) {
  let file;
  try {
    file = await buildDownload(kind);
  } catch (err) {
    appendLog('error', 'descargas', `No se pudo preparar la descarga: ${err.message}`);
    throw new HttpError(500, 'No se pudo preparar la descarga');
  }
  if (!file) throw new HttpError(404, 'Descarga no disponible');
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
  res.setHeader('Content-Length', String(file.size));
  res.setHeader('Cache-Control', 'no-store');
  res.writeHead(200);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file.path).pipe(res);
}

/* ---------------------------- actualizaciones ----------------------------- */

async function handleAdminUpdate(req, res) {
  requireUser(req, 'system:manage');
  json(res, 200, updateState());
}

async function handleAdminCheckUpdate(req, res) {
  requireUser(req, 'system:manage');
  const state = await checkUpdate();
  json(res, 200, state);
}

async function handleAdminInstallUpdate(req, res) {
  const actor = requireUser(req, 'system:manage');
  const state = installUpdate();
  appendLog('info', 'actualizacion', `«${actor.username}» inició la instalación de la versión ${state.manifest?.version || ''}`);
  json(res, 202, state);
}

/* -------------------------------- despacho -------------------------------- */

/**
 * Tabla de rutas de la API. Una sola definición da el despacho y el 405 con
 * cabecera Allow, sin listas de rutas duplicadas que se desincronicen.
 */
const API_ROUTES = [
  { path: /^\/api\/session$/, methods: ['GET'], run: ({ req, res }) => handleSession(req, res) },
  { path: /^\/api\/setup$/, methods: ['POST'], run: ({ req, res }) => handleSetup(req, res) },
  { path: /^\/api\/login$/, methods: ['POST'], run: ({ req, res }) => handleLogin(req, res) },
  {
    path: /^\/api\/logout$/,
    methods: ['POST'],
    run: ({ req, res }) => {
      const user = currentUser(req);
      if (user) appendLog('info', 'acceso', `Salida de «${user.username}»`);
      clearCookie(res, req, SESSION_COOKIE);
      json(res, 200, { ok: true });
    },
  },
  { path: /^\/api\/password$/, methods: ['POST'], run: ({ req, res }) => handleChangePassword(req, res) },

  { path: /^\/api\/drives$/, methods: ['GET'], run: ({ req, res }) => handleDrives(req, res) },
  { path: /^\/api\/list$/, methods: ['GET'], run: ({ req, res, url }) => handleList(req, res, url) },
  {
    path: /^\/api\/download$/,
    methods: ['GET', 'HEAD'],
    run: ({ req, res, url }) => handleDownload(req, res, url),
  },
  { path: /^\/api\/raw$/, methods: ['GET', 'HEAD'], run: ({ req, res, url }) => handleRaw(req, res, url) },
  { path: /^\/api\/upload$/, methods: ['POST'], run: ({ req, res, url }) => handleUpload(req, res, url) },
  { path: /^\/api\/mkdir$/, methods: ['POST'], run: ({ req, res }) => handleMkdir(req, res) },
  { path: /^\/api\/rename$/, methods: ['POST'], run: ({ req, res }) => handleRename(req, res) },
  { path: /^\/api\/delete$/, methods: ['POST'], run: ({ req, res }) => handleDelete(req, res) },

  { path: /^\/api\/shares$/, methods: ['GET'], run: ({ req, res }) => handleListShares(req, res) },
  { path: /^\/api\/shares$/, methods: ['POST'], run: ({ req, res }) => handleCreateShare(req, res) },
  {
    path: /^\/api\/shares\/([A-Za-z0-9-]+)$/,
    methods: ['DELETE'],
    run: ({ req, res, params }) => handleDeleteShare(req, res, params[0]),
  },

  { path: /^\/api\/admin\/users$/, methods: ['GET'], run: ({ req, res }) => handleAdminUsers(req, res) },
  {
    path: /^\/api\/admin\/users$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminCreateUser(req, res),
  },
  {
    path: /^\/api\/admin\/users\/([A-Za-z0-9-]+)$/,
    methods: ['PATCH'],
    run: ({ req, res, params }) => handleAdminUpdateUser(req, res, params[0]),
  },
  {
    path: /^\/api\/admin\/users\/([A-Za-z0-9-]+)$/,
    methods: ['DELETE'],
    run: ({ req, res, params }) => handleAdminDeleteUser(req, res, params[0]),
  },
  { path: /^\/api\/admin\/drives$/, methods: ['GET'], run: ({ req, res }) => handleAdminDrives(req, res) },
  { path: /^\/api\/admin\/drives$/, methods: ['PUT'], run: ({ req, res }) => handleAdminSetDrives(req, res) },
  { path: /^\/api\/admin\/status$/, methods: ['GET'], run: ({ req, res }) => handleAdminStatus(req, res) },
  {
    path: /^\/api\/admin\/maintenance$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminMaintenance(req, res),
  },
  { path: /^\/api\/admin\/logs$/, methods: ['GET'], run: ({ req, res, url }) => handleAdminLogs(req, res, url) },
  { path: /^\/api\/admin\/logs$/, methods: ['DELETE'], run: ({ req, res }) => handleAdminClearLogs(req, res) },
  { path: /^\/api\/admin\/access$/, methods: ['GET'], run: ({ req, res }) => handleAdminAccess(req, res) },
  { path: /^\/api\/admin\/access$/, methods: ['PUT'], run: ({ req, res }) => handleAdminSetAccess(req, res) },
  { path: /^\/api\/admin\/network$/, methods: ['POST'], run: ({ req, res }) => handleAdminNetwork(req, res) },
  {
    path: /^\/api\/admin\/access\/test$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminTestAccess(req, res),
  },
  {
    path: /^\/api\/admin\/cloudflared$/,
    methods: ['GET'],
    run: ({ req, res }) => handleAdminCloudflared(req, res),
  },
  {
    path: /^\/api\/admin\/cloudflared\/install$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminInstallCloudflared(req, res),
  },
  {
    path: /^\/api\/admin\/tunnel\/start$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminStartTunnel(req, res),
  },
  {
    path: /^\/api\/admin\/tunnel\/stop$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminStopTunnel(req, res),
  },
  {
    path: /^\/api\/admin\/tunnel\/login$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminLoginCloudflare(req, res),
  },
  {
    path: /^\/api\/admin\/tunnel\/connect$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminConnectNamed(req, res),
  },
  {
    path: /^\/downloads\/mycloud-windows\.zip$/,
    methods: ['GET', 'HEAD'],
    run: ({ req, res }) => handleDownloadApp(req, res, 'windows'),
  },
  {
    path: /^\/downloads\/mycloud-linux\.tar\.gz$/,
    methods: ['GET', 'HEAD'],
    run: ({ req, res }) => handleDownloadApp(req, res, 'linux'),
  },
  { path: /^\/api\/admin\/update$/, methods: ['GET'], run: ({ req, res }) => handleAdminUpdate(req, res) },
  {
    path: /^\/api\/admin\/update\/check$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminCheckUpdate(req, res),
  },
  {
    path: /^\/api\/admin\/update\/install$/,
    methods: ['POST'],
    run: ({ req, res }) => handleAdminInstallUpdate(req, res),
  },
  { path: /^\/api\/client-errors$/, methods: ['POST'], run: ({ req, res }) => handleClientError(req, res) },

  {
    path: /^\/api\/public\/([A-Za-z0-9_-]+)$/,
    methods: ['GET'],
    run: ({ req, res, params }) => handlePublicInfo(req, res, params[0]),
  },
  {
    path: /^\/api\/public\/([A-Za-z0-9_-]+)\/unlock$/,
    methods: ['POST'],
    run: ({ req, res, params }) => handleUnlock(req, res, params[0]),
  },
  {
    path: /^\/api\/public\/([A-Za-z0-9_-]+)\/list$/,
    methods: ['GET'],
    run: ({ req, res, url, params }) => handleShareListing(req, res, params[0], url),
  },
  {
    path: /^\/api\/public\/([A-Za-z0-9_-]+)\/download$/,
    methods: ['GET', 'HEAD'],
    run: ({ req, res, url, params }) => handleShareDownloadByRel(req, res, params[0], url),
  },
];

async function handleRequest(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; media-src 'self'; form-action 'self'; base-uri 'none'",
  );

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const route = url.pathname;
  const method = req.method || 'GET';

  if (route === '/healthz') {
    json(res, 200, { ok: true, app: APP_NAME, pid: process.pid });
    return;
  }

  let allowedMethods = null;
  for (const entry of API_ROUTES) {
    const match = entry.path.exec(route);
    if (!match) continue;
    allowedMethods = allowedMethods ? [...new Set([...allowedMethods, ...entry.methods])] : entry.methods;
    if (!entry.methods.includes(method)) continue;
    return entry.run({ req, res, url, params: match.slice(1) });
  }

  if (route.startsWith('/api/')) {
    if (allowedMethods) {
      res.setHeader('Allow', allowedMethods.join(', '));
      throw new HttpError(405, 'Método no permitido');
    }
    throw new HttpError(404, 'Ruta de API desconocida');
  }

  const sharePageMatch = /^\/s\/([A-Za-z0-9_-]+)\/?$/.exec(route);
  if (sharePageMatch && method === 'GET') return serveStatic(req, res, '/share.html');

  if ((method === 'GET' || method === 'HEAD') && (route === '/instalar' || route === '/instalar/')) {
    return serveStatic(req, res, '/instalar.html');
  }

  const sharePrettyDownload = /^\/s\/([A-Za-z0-9_-]+)\/download$/.exec(route);
  if (sharePrettyDownload && (method === 'GET' || method === 'HEAD')) {
    return streamShareFile(req, res, sharePrettyDownload[1], url.searchParams.get('path') || '');
  }

  if (method === 'GET' || method === 'HEAD') {
    if (route === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    return serveStatic(req, res, route);
  }

  throw new HttpError(405, 'Método no permitido');
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    // Los errores del sistema de archivos se traducen a 4xx con un mensaje
    // entendible; solo lo realmente inesperado se registra como error.
    const httpErr = err instanceof HttpError ? err : httpErrorFrom(err);
    const status = Number.isInteger(httpErr.status) && httpErr.status >= 400 && httpErr.status < 600 ? httpErr.status : 500;
    const route = String(req.url || '').split('?')[0];
    if (status >= 500) {
      appendLog('error', 'servidor', `${req.method} ${route} → ${status}: ${httpErr.message}`, err?.stack || '');
    } else if (!(err instanceof HttpError)) {
      // 4xx que vienen de un fallo del sistema de archivos, no de una regla.
      appendLog('warn', 'servidor', `${req.method} ${route} → ${status}: ${httpErr.message}`);
    }
    if (res.headersSent || res.writableEnded) {
      res.destroy();
      return;
    }
    const message = status < 500 && httpErr.message ? httpErr.message : 'Error interno del servidor';
    const isApi = String(req.url || '').startsWith('/api/');
    if (isApi) {
      json(res, status, { error: message });
    } else {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(message);
    }
  });
});

// El servidor escucha en local (o tras un túnel): cortamos cabeceras lentas,
// pero dejamos tiempo de sobra para subir archivos grandes.
server.headersTimeout = 30_000;
server.requestTimeout = 30 * 60_000;

/* ------------------------------- arranque -------------------------------- */

async function cleanTmpDir() {
  const dir = path.join(DATA_DIR, 'tmp');
  try {
    const names = await fsp.readdir(dir);
    await Promise.all(names.map((name) => fsp.rm(path.join(dir, name), { recursive: true, force: true }).catch(() => {})));
  } catch {
    /* la carpeta se crea en config.js; si falla, no es crítico */
  }
}

/** Con MYCLOUD_PASSWORD el usuario `admin` se sincroniza con la variable. */
function syncEnvAdmin() {
  if (!hasEnvPassword()) return;
  const existing = findByUsername('admin');
  if (!existing) {
    createUser({ username: 'admin', password: process.env.MYCLOUD_PASSWORD, role: 'admin', kind: 'fijo' });
    return;
  }
  if (!verifyUserPassword(existing, process.env.MYCLOUD_PASSWORD)) {
    updateUser(existing.id, { password: process.env.MYCLOUD_PASSWORD, role: 'admin', kind: 'fijo', active: true });
  }
}

migrateLegacyAdmin();
syncEnvAdmin();

/** Arranca el servidor y deja el panel listo (se reutiliza al cambiar de interfaz). */
function startListening() {
  server.listen(PORT, listenHost, () => {
    const localHost = 'localhost';
    const panelUrl = `http://${localHost}:${PORT}`;
    const addresses = lanUrls();
    const firstRun = !isConfigured();
    console.log(`[${APP_NAME}] escuchando en http://${listenHost}:${PORT}`);
    console.log(`[${APP_NAME}] proceso ${process.pid}`);
    console.log(`[${APP_NAME}] datos en ${DATA_DIR}`);
    console.log(`[${APP_NAME}] ${usersCount()} usuario(s) · versión ${VERSION}`);
    if (firstRun) console.log(`[${APP_NAME}] primera vez: abre la web y crea el usuario administrador`);
    console.log('');
    console.log(`  Panel:  ${panelUrl}`);
    if (addresses.length) console.log(`  En tu red:  ${addresses.map((item) => item.url).join('  ')}`);
    console.log('  Ahí se configura todo: usuario administrador, discos, usuarios y roles,');
    console.log('  acceso público (Cloudflare), registro y actualizaciones.');
    console.log('  Deja esta ventana abierta; Ctrl+C para detenerlo.');
    console.log('');

    // Primera vez: el panel se abre solo. `--open` lo fuerza (lanzador del
    // instalador), MYCLOUD_OPEN=0 lo desactiva.
    const shouldOpen =
      CLI_FLAGS.has('--open') || process.env.MYCLOUD_OPEN === '1' || (firstRun && process.env.MYCLOUD_OPEN !== '0');
    if (shouldOpen) setTimeout(() => openInBrowser(panelUrl), 800).unref();

    try {
      fs.writeFileSync(PID_FILE, JSON.stringify({ pid: process.pid, port: PORT, host: localHost, startedAt: Date.now() }));
    } catch {
      /* sin pidfile solo se pierde la orden de parar desde el acceso directo */
    }

    appendLog('info', 'servidor', `MyCloud ${VERSION} iniciado en http://${listenHost}:${PORT}`);
    cleanTmpDir();
    startUpdateChecks();
    // Si el acceso configurado es el túnel rápido, se reanuda solo.
    resumeQuickTunnel().catch(() => {});
    // Si es un dominio propio, se reconecta el túnel con nombre.
    resumeNamedTunnel().catch(() => {});
  });
}

/** Cambia entre «solo este equipo» y «también la red local» sin reiniciar. */
async function listenOn(lan) {
  const target = lan ? '0.0.0.0' : '127.0.0.1';
  if (target === listenHost) return { listenHost, lanUrls: lanUrls() };
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections?.();
  });
  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(PORT, target);
  });
  listenHost = target;
  setListenLan(lan);
  appendLog('info', 'servidor', `Escuchando en ${target === '0.0.0.0' ? 'toda la red local' : 'solo este equipo'}`);
  return { listenHost, lanUrls: lanUrls() };
}

startListening();

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    // Lo más habitual al pulsar dos veces el acceso directo: ya hay un MyCloud
    // en ese puerto. Si es nuestro, se abre el panel y se sale sin ruido.
    void (async () => {
      const url = await runningInstanceUrl();
      if (url) {
        logToFile(`ya había un MyCloud en marcha en el puerto ${PORT}`);
        console.log(`[${APP_NAME}] ya estaba en marcha en ${url}`);
        const wantsOpen = CLI_FLAGS.has('--open') || process.env.MYCLOUD_OPEN === '1';
        if (wantsOpen) openInBrowser(url);
        process.exit(0);
      }
      logToFile(`el puerto ${PORT} está ocupado por otro programa`);
      console.error(`\n[${APP_NAME}] el puerto ${PORT} ya está ocupado por otro programa.`);
      console.error(`[${APP_NAME}] arranca en otro puerto:`);
      console.error(`[${APP_NAME}]   Windows      set MYCLOUD_PORT=8091 && node server\\index.js`);
      console.error(`[${APP_NAME}]   Linux/macOS  MYCLOUD_PORT=8091 node server/index.js`);
      process.exit(1);
    })();
    return;
  }
  logToFile(`no se pudo arrancar: ${error.message}`);
  console.error(`[${APP_NAME}] no se pudo arrancar: ${error.message}`);
  process.exit(1);
});

process.on('uncaughtException', (error) => {
  logToFile('uncaughtException', error?.stack || String(error));
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logToFile('unhandledRejection', reason?.stack || String(reason));
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

process.on('exit', () => {
  try {
    const info = readPidFile();
    if (info && Number(info.pid) === process.pid) fs.rmSync(PID_FILE, { force: true });
  } catch {
    /* ya no está */
  }
});
