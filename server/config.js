import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const ROOT_DIR = path.resolve(here, '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

export const DATA_DIR = process.env.MYCLOUD_DATA_DIR
  ? path.resolve(process.env.MYCLOUD_DATA_DIR)
  : path.join(ROOT_DIR, 'data');

const rawPort = Number(process.env.PORT);
export const PORT = Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536 ? rawPort : 8090;
export const HOST = (process.env.HOST || process.env.MYCLOUD_HOST || '127.0.0.1').trim() || '127.0.0.1';

// Opcional: dominio público (p. ej. https://cloud.tudominio.com) para que los
// enlaces compartidos salgan absolutos aunque el servidor esté tras un túnel.
export const PUBLIC_BASE_URL = (process.env.MYCLOUD_BASE_URL || '').replace(/\/+$/, '');

export const APP_NAME = process.env.MYCLOUD_NAME || 'MyCloud';
export const ENV_PASSWORD = process.env.MYCLOUD_PASSWORD || '';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const SHARE_TICKET_TTL_MS = 12 * 60 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 8;

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'tmp'), { recursive: true });
