import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import crypto from 'node:crypto';

import {
  APP_NAME,
  DATA_DIR,
  HOST,
  PORT,
  PUBLIC_BASE_URL,
  PUBLIC_DIR,
  SESSION_TTL_MS,
} from './config.js';
import {
  SESSION_COOKIE,
  adminName,
  checkAdminPassword,
  createSessionTicket,
  createShareTicket,
  isConfigured,
  isSessionValid,
  isShareTicketValid,
  loginLimiter,
  setAdminPassword,
  shareLimiter,
  validatePassword,
  hasEnvPassword,
} from './auth.js';
import {
  HttpError,
  breadcrumbs,
  driveOf,
  isDriveRoot,
  isWithin,
  listDirectory,
  listDrives,
  mimeFor,
  parentOf,
  respondWithFile,
  safeJoinWithin,
  sanitizeName,
  statPath,
} from './fsutil.js';
import {
  allShares,
  checkSharePassword,
  createShare,
  findByToken,
  findById,
  publicShare,
  registerDownload,
  removeShare,
  shareState,
} from './shares.js';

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
  const host = req.headers['x-forwarded-host'] || req.headers.host || `${HOST}:${PORT}`;
  return `${isHttps(req) ? 'https' : 'http'}://${host}`;
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.socket.remoteAddress || 'desconocida';
}

function isAuthenticated(req) {
  return isSessionValid(parseCookies(req)[SESSION_COOKIE]);
}

function requireAuth(req) {
  if (!isAuthenticated(req)) throw new HttpError(401, 'Sesión no válida');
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
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Last-Modified', stats.mtime.toUTCString());
  res.writeHead(200);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(full).pipe(res);
}

/* --------------------------------- sesión -------------------------------- */

async function handleSession(req, res) {
  json(res, 200, {
    appName: APP_NAME,
    configured: isConfigured(),
    authenticated: isAuthenticated(req),
    user: { name: adminName() },
    baseUrl: baseUrl(req),
    platform: process.platform,
    envManaged: hasEnvPassword(),
  });
}

async function handleSetup(req, res) {
  if (isConfigured()) throw new HttpError(409, 'MyCloud ya tiene una contraseña configurada');
  const { password } = await readJsonBody(req);
  validatePassword(password);
  setAdminPassword(password);
  addCookie(res, req, SESSION_COOKIE, createSessionTicket(), SESSION_TTL_MS);
  json(res, 201, { ok: true });
}

async function handleLogin(req, res) {
  const ip = clientIp(req);
  const limit = loginLimiter.hit(ip);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(Math.ceil(limit.retryAfter / 1000)));
    throw new HttpError(429, 'Demasiados intentos. Vuelve a probar en unos minutos.');
  }
  if (!isConfigured()) throw new HttpError(409, 'Primero crea la contraseña de administrador');
  const { password } = await readJsonBody(req);
  if (!checkAdminPassword(String(password ?? ''))) {
    throw new HttpError(401, 'Contraseña incorrecta');
  }
  loginLimiter.reset(ip);
  addCookie(res, req, SESSION_COOKIE, createSessionTicket(), SESSION_TTL_MS);
  json(res, 200, { ok: true });
}

async function handleChangePassword(req, res) {
  requireAuth(req);
  const { current, next } = await readJsonBody(req);
  if (!checkAdminPassword(String(current ?? ''))) throw new HttpError(401, 'La contraseña actual no es correcta');
  validatePassword(next);
  setAdminPassword(next);
  addCookie(res, req, SESSION_COOKIE, createSessionTicket(), SESSION_TTL_MS);
  json(res, 200, { ok: true });
}

/* -------------------------------- archivos ------------------------------- */

async function handleDrives(req, res) {
  requireAuth(req);
  json(res, 200, {
    drives: listDrives(),
    home: os.homedir(),
    platform: process.platform,
    hostname: os.hostname(),
  });
}

async function handleList(req, res, url) {
  requireAuth(req);
  const target = url.searchParams.get('path') || os.homedir();
  if (!path.isAbsolute(target)) throw new HttpError(400, 'La ruta debe ser absoluta');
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
  requireAuth(req);
  const target = url.searchParams.get('path');
  if (!target) throw new HttpError(400, 'Falta el parámetro path');
  const stats = await statPath(target);
  if (!stats) throw new HttpError(404, 'El archivo no existe');
  if (stats.isDirectory()) throw new HttpError(400, 'No se puede descargar una carpeta aquí');
  respondWithFile(req, res, target, { stats, name: path.basename(target) });
}

async function handleRaw(req, res, url) {
  requireAuth(req);
  const target = url.searchParams.get('path');
  if (!target) throw new HttpError(400, 'Falta el parámetro path');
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
  requireAuth(req);
  const dir = url.searchParams.get('path');
  if (!dir) throw new HttpError(400, 'Falta la carpeta de destino');
  const dirStats = await statPath(dir);
  if (!dirStats || !dirStats.isDirectory()) throw new HttpError(404, 'La carpeta de destino no existe');

  const rawName = url.searchParams.get('name') || req.headers['x-file-name'] || '';
  const name = sanitizeName(rawName);
  const overwrite = url.searchParams.get('overwrite') === '1';
  const { filePath, finalName } = await uniqueTarget(dir, name, overwrite);

  const tmp = path.join(DATA_DIR, 'tmp', `upload-${crypto.randomUUID()}`);
  try {
    await pipeline(req, fs.createWriteStream(tmp));
    await fsp.rename(tmp, filePath);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    if (err instanceof HttpError) throw err;
    throw new HttpError(500, `No se pudo guardar el archivo: ${err.message}`);
  }

  const stats = await statPath(filePath);
  json(res, 201, {
    name: finalName,
    path: filePath,
    size: stats ? stats.size : null,
  });
}

async function handleMkdir(req, res) {
  requireAuth(req);
  const { path: dir, name } = await readJsonBody(req);
  if (!dir) throw new HttpError(400, 'Falta la carpeta base');
  const safe = sanitizeName(name);
  const target = path.join(dir, safe);
  if (await statPath(target)) throw new HttpError(409, 'Ya existe un elemento con ese nombre');
  await fsp.mkdir(target);
  json(res, 201, { name: safe, path: target });
}

async function handleRename(req, res) {
  requireAuth(req);
  const { path: target, name } = await readJsonBody(req);
  if (!target) throw new HttpError(400, 'Falta la ruta');
  if (isDriveRoot(target)) throw new HttpError(400, 'No se puede renombrar una unidad completa');
  const stats = await statPath(target);
  if (!stats) throw new HttpError(404, 'El elemento no existe');
  const safe = sanitizeName(name);
  const next = path.join(path.dirname(path.resolve(target)), safe);
  if (next !== path.resolve(target) && (await statPath(next))) {
    throw new HttpError(409, 'Ya existe un elemento con ese nombre');
  }
  await fsp.rename(target, next);
  json(res, 200, { name: safe, path: next });
}

async function handleDelete(req, res) {
  requireAuth(req);
  const { paths } = await readJsonBody(req);
  if (!Array.isArray(paths) || paths.length === 0) throw new HttpError(400, 'No hay nada que eliminar');
  const deleted = [];
  for (const target of paths) {
    if (typeof target !== 'string' || !path.isAbsolute(target)) continue;
    if (isDriveRoot(target)) throw new HttpError(400, 'No se puede eliminar una unidad completa');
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
  };
}

async function handleListShares(req, res) {
  requireAuth(req);
  const base = baseUrl(req);
  json(res, 200, { shares: allShares().map((share) => adminShare(share, base)) });
}

async function handleCreateShare(req, res) {
  requireAuth(req);
  const body = await readJsonBody(req);
  const target = body.path;
  if (typeof target !== 'string' || !path.isAbsolute(target)) throw new HttpError(400, 'Ruta no válida');
  if (body.password != null && String(body.password).length > 0 && String(body.password).length < 4) {
    throw new HttpError(400, 'La contraseña del enlace debe tener al menos 4 caracteres');
  }
  const share = await createShare({
    target,
    password: body.password ? String(body.password) : null,
    expiresInHours: body.expiresInHours,
    maxDownloads: body.maxDownloads,
  });
  json(res, 201, { share: adminShare(share, baseUrl(req)) });
}

async function handleDeleteShare(req, res, id) {
  requireAuth(req);
  if (!removeShare(id)) throw new HttpError(404, 'El enlace no existe');
  json(res, 200, { ok: true });
}

/* ------------------------------ enlaces públicos -------------------------- */

async function loadShare(token) {
  const share = findByToken(token);
  if (!share) throw new HttpError(404, 'Este enlace no existe o fue eliminado');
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

  registerDownload(share);
  respondWithFile(req, res, target, { stats, name: path.basename(target) });
}

/* -------------------------------- despacho -------------------------------- */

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
    json(res, 200, { ok: true, app: APP_NAME });
    return;
  }

  if (route === '/api/session' && method === 'GET') return handleSession(req, res);
  if (route === '/api/setup' && method === 'POST') return handleSetup(req, res);
  if (route === '/api/login' && method === 'POST') return handleLogin(req, res);
  if (route === '/api/logout' && method === 'POST') {
    clearCookie(res, req, SESSION_COOKIE);
    return json(res, 200, { ok: true });
  }
  if (route === '/api/password' && method === 'POST') return handleChangePassword(req, res);

  if (route === '/api/drives' && method === 'GET') return handleDrives(req, res);
  if (route === '/api/list' && method === 'GET') return handleList(req, res, url);
  if (route === '/api/download' && (method === 'GET' || method === 'HEAD')) return handleDownload(req, res, url);
  if (route === '/api/raw' && (method === 'GET' || method === 'HEAD')) return handleRaw(req, res, url);
  if (route === '/api/upload' && method === 'POST') return handleUpload(req, res, url);
  if (route === '/api/mkdir' && method === 'POST') return handleMkdir(req, res);
  if (route === '/api/rename' && method === 'POST') return handleRename(req, res);
  if (route === '/api/delete' && method === 'POST') return handleDelete(req, res);

  if (route === '/api/shares' && method === 'GET') return handleListShares(req, res);
  if (route === '/api/shares' && method === 'POST') return handleCreateShare(req, res);

  const adminShareMatch = /^\/api\/shares\/([A-Za-z0-9-]+)$/.exec(route);
  if (adminShareMatch && method === 'DELETE') return handleDeleteShare(req, res, adminShareMatch[1]);

  const publicInfoMatch = /^\/api\/public\/([A-Za-z0-9_-]+)$/.exec(route);
  if (publicInfoMatch && method === 'GET') return handlePublicInfo(req, res, publicInfoMatch[1]);

  const unlockMatch = /^\/api\/public\/([A-Za-z0-9_-]+)\/unlock$/.exec(route);
  if (unlockMatch && method === 'POST') return handleUnlock(req, res, unlockMatch[1]);

  const listMatch = /^\/api\/public\/([A-Za-z0-9_-]+)\/list$/.exec(route);
  if (listMatch && method === 'GET') return handleShareListing(req, res, listMatch[1], url);

  const publicDownloadMatch = /^\/api\/public\/([A-Za-z0-9_-]+)\/download$/.exec(route);
  if (publicDownloadMatch && (method === 'GET' || method === 'HEAD')) {
    return handleShareDownloadByRel(req, res, publicDownloadMatch[1], url);
  }

  const sharePageMatch = /^\/s\/([A-Za-z0-9_-]+)\/?$/.exec(route);
  if (sharePageMatch && method === 'GET') return serveStatic(req, res, '/share.html');

  const sharePrettyDownload = /^\/s\/([A-Za-z0-9_-]+)\/download$/.exec(route);
  if (sharePrettyDownload && (method === 'GET' || method === 'HEAD')) {
    return streamShareFile(req, res, sharePrettyDownload[1], url.searchParams.get('path') || '');
  }

  if (route.startsWith('/api/')) throw new HttpError(404, 'Ruta de API desconocida');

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
    const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error('[mycloud]', err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const message = status < 500 && err?.message ? err.message : 'Error interno del servidor';
    const isApi = String(req.url || '').startsWith('/api/');
    if (isApi) {
      json(res, status, { error: message });
    } else {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(message);
    }
  });
});

server.headersTimeout = 0;
server.requestTimeout = 0;

server.listen(PORT, HOST, () => {
  const host = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`[${APP_NAME}] escuchando en http://${host}:${PORT}`);
  console.log(`[${APP_NAME}] proceso ${process.pid}`);
  console.log(`[${APP_NAME}] datos en ${DATA_DIR}`);
  if (!isConfigured()) console.log(`[${APP_NAME}] primera vez: abre la web y crea tu contraseña`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
