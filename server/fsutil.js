import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Traduce los errores del sistema de archivos a respuestas HTTP con sentido,
 * para que un fallo esperable (no existe, sin permisos, disco lleno) no acabe
 * como un 500 con traza en el log.
 */
const FS_ERRORS = {
  ENOENT: [404, 'El elemento ya no existe en el disco'],
  ENOTDIR: [400, 'La ruta indicada no es una carpeta'],
  EISDIR: [400, 'La ruta indicada es una carpeta'],
  EEXIST: [409, 'Ya existe un elemento con ese nombre'],
  EACCES: [403, 'Sin permisos para acceder a este elemento'],
  EPERM: [403, 'La operación no está permitida por el sistema'],
  EINVAL: [400, 'Ruta o nombre no válido'],
  ENAMETOOLONG: [400, 'El nombre es demasiado largo'],
  ENOSPC: [507, 'No queda espacio libre en el disco'],
  EROFS: [403, 'El disco es de solo lectura'],
  EBUSY: [409, 'El elemento está en uso por otro proceso'],
  EMFILE: [503, 'El servidor tiene demasiados archivos abiertos'],
  ENFILE: [503, 'El servidor tiene demasiados archivos abiertos'],
  EIO: [500, 'Error de lectura/escritura en el disco'],
};

export function httpErrorFrom(err, fallbackMessage = 'Error interno del servidor') {
  if (err instanceof HttpError) return err;
  const mapped = FS_ERRORS[err?.code];
  if (mapped) return new HttpError(mapped[0], mapped[1]);
  return new HttpError(500, fallbackMessage);
}

const MIME = {
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  json: 'application/json; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  py: 'text/plain; charset=utf-8',
  java: 'text/plain; charset=utf-8',
  c: 'text/plain; charset=utf-8',
  cpp: 'text/plain; charset=utf-8',
  h: 'text/plain; charset=utf-8',
  sh: 'text/plain; charset=utf-8',
  ps1: 'text/plain; charset=utf-8',
  bat: 'text/plain; charset=utf-8',
  ini: 'text/plain; charset=utf-8',
  yml: 'text/plain; charset=utf-8',
  yaml: 'text/plain; charset=utf-8',
  env: 'text/plain; charset=utf-8',
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  heic: 'image/heic',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  opus: 'audio/opus',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  zip: 'application/zip',
  rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  bz2: 'application/x-bzip2',
  xz: 'application/x-xz',
  iso: 'application/x-iso9660-image',
  exe: 'application/vnd.microsoft.portable-executable',
  msi: 'application/x-msi',
  apk: 'application/vnd.android.package-archive',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  epub: 'application/epub+zip',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

export function mimeFor(name) {
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

export function kindFor(name, isDir) {
  if (isDir) return 'folder';
  const ext = path.extname(String(name)).slice(1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico', 'heic', 'tif', 'tiff'].includes(ext)) {
    return 'image';
  }
  if (['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus'].includes(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'].includes(ext)) return 'archive';
  if (['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'epub', 'txt', 'md', 'csv'].includes(ext)) {
    return 'document';
  }
  if (['js', 'mjs', 'ts', 'jsx', 'tsx', 'json', 'py', 'java', 'c', 'cpp', 'h', 'sh', 'ps1', 'bat', 'css', 'html', 'yml', 'yaml', 'xml'].includes(ext)) {
    return 'code';
  }
  return 'file';
}

export function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const decimals = value >= 100 || i === 0 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[i]}`;
}

/* --------------------------------- discos -------------------------------- */

function diskUsage(root) {
  try {
    const stats = fs.statfsSync(root);
    const total = stats.blocks * stats.bsize;
    const free = stats.bavail * stats.bsize;
    if (Number.isFinite(total) && total > 0) return { total, free };
  } catch {
    /* algunos sistemas no exponen statfs */
  }
  return { total: null, free: null };
}

export function listDrives() {
  const drives = [];
  if (process.platform === 'win32') {
    for (let code = 65; code <= 90; code += 1) {
      const letter = String.fromCharCode(code);
      const root = `${letter}:\\`;
      let stats;
      try {
        stats = fs.statSync(root);
      } catch {
        continue;
      }
      if (!stats.isDirectory()) continue;
      drives.push({
        name: `${letter}:`,
        label: `Unidad ${letter}:`,
        path: root,
        ...diskUsage(root),
      });
    }
  } else {
    const root = path.parse(process.cwd()).root;
    drives.push({ name: root, label: 'Sistema', path: root, ...diskUsage(root) });
    try {
      const home = fs.statSync(process.env.HOME || '/');
      if (home.isDirectory()) {
        drives.push({
          name: 'Inicio',
          label: 'Carpeta personal',
          path: process.env.HOME || '/',
          ...diskUsage(process.env.HOME || '/'),
        });
      }
    } catch {
      /* ignorado */
    }
  }
  return drives;
}

export function driveOf(target) {
  const root = path.parse(target).root;
  if (!root) return null;
  return { path: root, ...diskUsage(root) };
}

/* --------------------------------- rutas --------------------------------- */

export function isWithin(base, target) {
  const baseResolved = path.resolve(base);
  const targetResolved = path.resolve(target);
  const caseInsensitive = process.platform === 'win32';
  const a = caseInsensitive ? baseResolved.toLowerCase() : baseResolved;
  const b = caseInsensitive ? targetResolved.toLowerCase() : targetResolved;
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

export function safeJoinWithin(base, relative) {
  const clean = String(relative ?? '').replace(/^[\\/]+/, '');
  const target = path.resolve(base, clean);
  if (!isWithin(base, target)) throw new HttpError(403, 'Ruta fuera del recurso compartido');
  return target;
}

export function isDriveRoot(target) {
  return path.parse(path.resolve(target)).root === path.resolve(target);
}

/** ¿Son la misma ruta? En Windows y macOS sin distinguir mayúsculas. */
export function isSamePath(a, b) {
  const left = path.resolve(a);
  const right = path.resolve(b);
  if (process.platform === 'linux') return left === right;
  return left.toLowerCase() === right.toLowerCase();
}

export function parentOf(target) {
  const resolved = path.resolve(target);
  if (isDriveRoot(resolved)) return null;
  const parent = path.dirname(resolved);
  return parent === resolved ? null : parent;
}

export function breadcrumbs(target) {
  const resolved = path.resolve(target);
  const parsed = path.parse(resolved);
  const rootLabel = parsed.root.replace(/[\\/]+$/, '') || parsed.root;
  const crumbs = [{ name: rootLabel, path: parsed.root }];
  const parts = resolved.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (const part of parts) {
    current = path.join(current, part);
    crumbs.push({ name: part, path: current });
  }
  return crumbs;
}

export function sanitizeName(raw) {
  const name = String(raw ?? '').trim();
  if (!name) throw new HttpError(400, 'El nombre no puede estar vacío');
  if (name === '.' || name === '..') throw new HttpError(400, 'Nombre no permitido');
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
    throw new HttpError(400, 'El nombre contiene caracteres no permitidos (\\ / : * ? " < > |)');
  }
  if (/[. ]$/.test(name)) throw new HttpError(400, 'El nombre no puede terminar en punto o espacio');
  if (Buffer.byteLength(name, 'utf8') > 240) throw new HttpError(400, 'El nombre es demasiado largo');
  return name;
}

/* ------------------------------- listados -------------------------------- */

export async function statPath(target) {
  try {
    return await fsp.stat(target);
  } catch {
    return null;
  }
}

export async function listDirectory(dir) {
  const stats = await statPath(dir);
  if (!stats) throw new HttpError(404, 'La carpeta no existe');
  if (!stats.isDirectory()) throw new HttpError(400, 'La ruta no es una carpeta');

  let dirents;
  try {
    dirents = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') throw new HttpError(403, 'Sin permisos para leer esta carpeta');
    throw new HttpError(500, `No se pudo leer la carpeta: ${err.message}`);
  }

  const entries = [];
  const CHUNK = 32;
  for (let i = 0; i < dirents.length; i += CHUNK) {
    const slice = dirents.slice(i, i + CHUNK);
    const batch = await Promise.all(
      slice.map(async (dirent) => {
        const full = path.join(dir, dirent.name);
        const info = await statPath(full);
        if (!info) return null;
        const isDir = info.isDirectory();
        return {
          name: dirent.name,
          path: full,
          isDir,
          size: isDir ? null : info.size,
          mtime: info.mtimeMs,
          kind: kindFor(dirent.name, isDir),
        };
      }),
    );
    for (const item of batch) if (item) entries.push(item);
  }

  const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    return collator.compare(a.name, b.name);
  });

  return entries;
}

/* ------------------------------- streaming ------------------------------- */

function contentDisposition(type, name) {
  const ascii = String(name).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** Tipos que pueden ejecutar código si el navegador los abre en línea. */
const UNSAFE_INLINE = new Set(['text/html', 'application/xhtml+xml', 'image/svg+xml', 'text/xml', 'application/xml']);

export function respondWithFile(req, res, filePath, { stats, name, disposition = 'attachment', onStream }) {
  const total = stats.size;
  const fileName = name || path.basename(filePath);
  const mime = mimeFor(fileName);
  // Un HTML/SVG servido en línea dentro del panel podría ejecutar scripts con
  // la sesión del administrador, así que esos tipos siempre se descargan.
  const finalDisposition =
    disposition === 'inline' && UNSAFE_INLINE.has(mime.split(';')[0].trim()) ? 'attachment' : disposition;

  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', contentDisposition(finalDisposition, fileName));
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Last-Modified', stats.mtime.toUTCString());
  res.setHeader('ETag', `W/"${total.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`);
  res.setHeader('Cache-Control', 'private, no-cache');

  let start = 0;
  let end = total - 1;
  let status = 200;

  const rangeHeader = req.headers.range;
  if (rangeHeader && total > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
    if (match) {
      const [, rawStart, rawEnd] = match;
      if (rawStart === '' && rawEnd !== '') {
        const suffix = Number(rawEnd);
        start = Math.max(0, total - suffix);
        end = total - 1;
      } else if (rawStart !== '') {
        start = Number(rawStart);
        end = rawEnd === '' ? total - 1 : Math.min(Number(rawEnd), total - 1);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      status = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    }
  }

  const length = total === 0 ? 0 : end - start + 1;
  res.setHeader('Content-Length', String(length));
  res.writeHead(status);

  if (req.method === 'HEAD' || length === 0) {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath, { start, end });
  if (onStream) stream.once('end', onStream);
  stream.on('error', (err) => {
    console.error(`[mycloud] error leyendo ${filePath}: ${err.message}`);
    res.destroy(err);
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}
