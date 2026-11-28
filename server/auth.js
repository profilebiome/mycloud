import crypto from 'node:crypto';
import path from 'node:path';

import { DATA_DIR, ENV_PASSWORD, MIN_PASSWORD_LENGTH, SESSION_TTL_MS, SHARE_TICKET_TTL_MS } from './config.js';
import { HttpError } from './fsutil.js';
import { JsonStore } from './store.js';

const settings = new JsonStore(path.join(DATA_DIR, 'settings.json'), {
  adminHash: null,
  adminName: 'Administrador',
  secret: null,
  authEpoch: 0,
  createdAt: null,
});

if (!settings.data.secret) {
  settings.data.secret = crypto.randomBytes(32).toString('hex');
  settings.flush();
}

const secret = Buffer.from(settings.data.secret, 'hex');

/* ------------------------------- contraseñas ------------------------------ */

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const [scheme, saltB64, keyB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  let actual;
  try {
    actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, {
      N: 16384,
      r: 8,
      p: 1,
    });
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

const envHash = ENV_PASSWORD ? hashPassword(ENV_PASSWORD) : null;

export function hasEnvPassword() {
  return Boolean(envHash);
}

export function isConfigured() {
  return Boolean(envHash || settings.data.adminHash);
}

export function adminName() {
  return settings.data.adminName || 'Administrador';
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
  }
  if (password.length > 200) {
    throw new HttpError(400, 'La contraseña es demasiado larga');
  }
}

export function setAdminPassword(password) {
  settings.data.adminHash = hashPassword(password);
  settings.data.createdAt = settings.data.createdAt || Date.now();
  // Cambiar la contraseña invalida las sesiones abiertas con la anterior.
  settings.data.authEpoch = Number(settings.data.authEpoch || 0) + 1;
  settings.flush();
}

export function checkAdminPassword(password) {
  if (envHash) return verifyPassword(password, envHash);
  return verifyPassword(password, settings.data.adminHash);
}

/* -------------------------------- tickets -------------------------------- */

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function sign(label, exp) {
  return crypto.createHmac('sha256', secret).update(`${label}:${exp}`).digest('base64url');
}

export function makeTicket(label, ttlMs) {
  const exp = Date.now() + ttlMs;
  return `${exp}.${sign(label, exp)}`;
}

export function checkTicket(label, value) {
  if (typeof value !== 'string') return false;
  const dot = value.indexOf('.');
  if (dot < 1) return false;
  const exp = Number(value.slice(0, dot));
  const sig = value.slice(dot + 1);
  if (!Number.isFinite(exp) || exp < Date.now() || !sig) return false;
  return safeEqual(sig, sign(label, exp));
}

/* -------------------------------- sesiones ------------------------------- */

export const SESSION_COOKIE = 'mycloud_session';

function sessionLabel() {
  return `session:${Number(settings.data.authEpoch || 0)}`;
}

export function createSessionTicket() {
  return makeTicket(sessionLabel(), SESSION_TTL_MS);
}

export function isSessionValid(ticket) {
  return checkTicket(sessionLabel(), ticket);
}

export function createShareTicket(token) {
  return makeTicket(`share:${token}`, SHARE_TICKET_TTL_MS);
}

export function isShareTicketValid(token, ticket) {
  return checkTicket(`share:${token}`, ticket);
}

/* ------------------------------ rate limiting ---------------------------- */

export function createLimiter({ max, windowMs }) {
  const hits = new Map();
  return {
    hit(key) {
      const now = Date.now();
      const rec = hits.get(key);
      if (!rec || now > rec.resetAt) {
        hits.set(key, { count: 1, resetAt: now + windowMs });
        if (hits.size > 5000) {
          for (const [k, v] of hits) if (now > v.resetAt) hits.delete(k);
        }
        return { allowed: true, remaining: max - 1, retryAfter: 0 };
      }
      rec.count += 1;
      if (rec.count > max) {
        return { allowed: false, remaining: 0, retryAfter: rec.resetAt - now };
      }
      return { allowed: true, remaining: max - rec.count, retryAfter: 0 };
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

export const loginLimiter = createLimiter({ max: 12, windowMs: 15 * 60 * 1000 });
export const shareLimiter = createLimiter({ max: 15, windowMs: 10 * 60 * 1000 });
