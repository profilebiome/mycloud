import crypto from 'node:crypto';

import { ENV_PASSWORD, SHARE_TICKET_TTL_MS } from './config.js';
import { secretKey } from './state.js';
import { hashPassword, verifyPassword } from './users.js';

// Reexportados para quien ya los importaba desde aquí (enlaces compartidos).
export { validatePassword, hashPassword, verifyPassword } from './users.js';

/* ------------------------------ tickets firmados -------------------------- */

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function sign(label, exp) {
  return crypto.createHmac('sha256', secretKey).update(`${label}:${exp}`).digest('base64url');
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

/* --------------------------- contraseña de entorno ------------------------ */

const envHash = ENV_PASSWORD ? hashPassword(ENV_PASSWORD) : null;

export function hasEnvPassword() {
  return Boolean(envHash);
}

export function envPasswordMatches(storedHash) {
  if (!envHash) return false;
  return verifyPassword(ENV_PASSWORD, storedHash);
}

/* --------------------------- tickets de enlace ---------------------------- */

export const SESSION_COOKIE = 'mycloud_session';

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
/** Errores que reporta el navegador: unas pocas por IP y ventana bastan. */
export const clientErrorLimiter = createLimiter({ max: 20, windowMs: 5 * 60 * 1000 });
