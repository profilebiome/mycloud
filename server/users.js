import crypto from 'node:crypto';
import path from 'node:path';

import { DATA_DIR, MIN_PASSWORD_LENGTH, SESSION_TTL_MS } from './config.js';
import { HttpError } from './fsutil.js';
import { JsonStore } from './store.js';
import { secretKey, settings } from './state.js';

/* ---------------------------------- roles --------------------------------- */

export const ROLES = ['admin', 'moderador', 'invitado'];
export const KINDS = ['fijo', 'temporal'];

const PERMISSIONS = {
  admin: ['files:read', 'files:write', 'shares:read', 'shares:write', 'users:manage', 'drives:manage', 'system:manage'],
  moderador: ['files:read', 'files:write', 'shares:read', 'shares:write'],
  invitado: ['files:read'],
};

export function permissionsOf(role) {
  return [...(PERMISSIONS[role] || [])];
}

export function can(user, permission) {
  if (!user) return false;
  return (PERMISSIONS[user.role] || []).includes(permission);
}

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

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres`);
  }
  if (password.length > 200) throw new HttpError(400, 'La contraseña es demasiado larga');
}

/* --------------------------------- usuarios ------------------------------- */

const store = new JsonStore(path.join(DATA_DIR, 'users.json'), { users: [] });

function users() {
  if (!Array.isArray(store.data.users)) store.data.users = [];
  return store.data.users;
}

function save() {
  store.flush();
}

export function allUsers() {
  return users()
    .slice()
    .sort((a, b) => {
      if (a.role !== b.role) return ROLES.indexOf(a.role) - ROLES.indexOf(b.role);
      return String(a.username).localeCompare(String(b.username), 'es');
    });
}

export function findById(id) {
  if (!id) return null;
  return users().find((user) => user.id === id) || null;
}

export function findByUsername(username) {
  const needle = String(username ?? '').trim().toLowerCase();
  if (!needle) return null;
  return users().find((user) => String(user.username).toLowerCase() === needle) || null;
}

export function usersCount() {
  return users().length;
}

export function isConfigured() {
  return users().length > 0;
}

export function sanitizeUsername(raw) {
  const username = String(raw ?? '').trim();
  if (username.length < 3) throw new HttpError(400, 'El usuario debe tener al menos 3 caracteres');
  if (username.length > 32) throw new HttpError(400, 'El usuario es demasiado largo');
  if (!/^[A-Za-z0-9._-]+$/.test(username)) {
    throw new HttpError(400, 'El usuario solo admite letras, números, punto, guion y guion bajo');
  }
  return username;
}

export function isExpired(user, now = Date.now()) {
  return user.kind === 'temporal' && Number.isFinite(user.expiresAt) && now >= user.expiresAt;
}

/** Un usuario sirve si está activo y su caducidad no ha llegado. */
export function isUsable(user, now = Date.now()) {
  if (!user || user.active === false) return false;
  if (user.kind === 'temporal') {
    if (!Number.isFinite(user.expiresAt)) return false;
    if (now >= user.expiresAt) return false;
  }
  return true;
}

export function verifyUserPassword(user, password) {
  if (!user) return false;
  return verifyPassword(String(password ?? ''), user.passwordHash);
}

export function publicUser(user, now = Date.now()) {
  return {
    id: user.id,
    username: user.username,
    name: user.name || user.username,
    role: user.role,
    kind: user.kind,
    expiresAt: user.expiresAt ?? null,
    active: user.active !== false,
    expired: isExpired(user, now),
    createdAt: user.createdAt ?? null,
    lastLoginAt: user.lastLoginAt ?? null,
    permissions: permissionsOf(user.role),
  };
}

function normalizeExpiry(kind, expiresAt) {
  if (kind !== 'temporal') return null;
  const value = Number(expiresAt);
  if (!Number.isFinite(value) || value <= 0) throw new HttpError(400, 'Indica la fecha de caducidad del usuario temporal');
  if (value <= Date.now()) throw new HttpError(400, 'La fecha de caducidad debe ser futura');
  return Math.floor(value);
}

export function createUser({ username, password, role = 'invitado', kind = 'fijo', expiresAt = null, name = null }) {
  const clean = sanitizeUsername(username);
  if (findByUsername(clean)) throw new HttpError(409, 'Ese usuario ya existe');
  if (!ROLES.includes(role)) throw new HttpError(400, 'Rol no válido');
  if (!KINDS.includes(kind)) throw new HttpError(400, 'Tipo de usuario no válido');
  validatePassword(password);

  const user = {
    id: crypto.randomUUID(),
    username: clean,
    name: name ? String(name).trim().slice(0, 60) || clean : clean,
    passwordHash: hashPassword(password),
    role,
    kind,
    expiresAt: normalizeExpiry(kind, expiresAt),
    active: true,
    sessionVersion: 0,
    createdAt: Date.now(),
    lastLoginAt: null,
  };
  users().push(user);
  save();
  return user;
}

export function activeAdmins() {
  return users().filter((user) => user.role === 'admin' && isUsable(user));
}

export function updateUser(id, patch = {}) {
  const user = findById(id);
  if (!user) throw new HttpError(404, 'El usuario no existe');
  let bumpSessions = false;

  if (patch.username != null) {
    const clean = sanitizeUsername(patch.username);
    const other = findByUsername(clean);
    if (other && other.id !== user.id) throw new HttpError(409, 'Ese usuario ya existe');
    if (clean !== user.username) {
      user.username = clean;
      if (!patch.name) user.name = clean;
    }
  }
  if (patch.name != null) user.name = String(patch.name).trim().slice(0, 60) || user.username;

  if (patch.role != null && patch.role !== user.role) {
    if (!ROLES.includes(patch.role)) throw new HttpError(400, 'Rol no válido');
    if (user.role === 'admin' && patch.role !== 'admin' && activeAdmins().length <= 1) {
      throw new HttpError(409, 'Debe quedar al menos un administrador activo');
    }
    user.role = patch.role;
    bumpSessions = true;
  }

  if (patch.kind != null && patch.kind !== user.kind) {
    if (!KINDS.includes(patch.kind)) throw new HttpError(400, 'Tipo de usuario no válido');
    user.kind = patch.kind;
    user.expiresAt = normalizeExpiry(user.kind, patch.expiresAt ?? user.expiresAt);
    bumpSessions = true;
  } else if (patch.expiresAt != null && user.kind === 'temporal') {
    user.expiresAt = normalizeExpiry(user.kind, patch.expiresAt);
    bumpSessions = true;
  }

  if (patch.active != null) {
    const active = Boolean(patch.active);
    if (!active && user.role === 'admin' && activeAdmins().length <= 1) {
      throw new HttpError(409, 'Debe quedar al menos un administrador activo');
    }
    if (active !== (user.active !== false)) {
      user.active = active;
      bumpSessions = true;
    }
  }

  if (patch.password != null && String(patch.password).length > 0) {
    validatePassword(patch.password);
    user.passwordHash = hashPassword(patch.password);
    bumpSessions = true;
  }

  if (bumpSessions) user.sessionVersion = Number(user.sessionVersion || 0) + 1;
  save();
  return user;
}

export function setPassword(id, password) {
  return updateUser(id, { password });
}

export function deleteUser(id) {
  const user = findById(id);
  if (!user) throw new HttpError(404, 'El usuario no existe');
  if (user.role === 'admin' && activeAdmins().length <= 1) {
    throw new HttpError(409, 'No se puede borrar el único administrador activo');
  }
  const list = users();
  const index = list.findIndex((item) => item.id === id);
  list.splice(index, 1);
  save();
  return user;
}

export function touchLogin(user) {
  user.lastLoginAt = Date.now();
  save();
}

/** La primera vez: el hash de administrador heredado pasa a ser el usuario `admin`. */
export function migrateLegacyAdmin() {
  if (users().length > 0) return null;
  if (!settings.data.adminHash) return null;
  const user = {
    id: crypto.randomUUID(),
    username: 'admin',
    name: settings.data.adminName || 'Administrador',
    passwordHash: settings.data.adminHash,
    role: 'admin',
    kind: 'fijo',
    expiresAt: null,
    active: true,
    sessionVersion: 0,
    createdAt: settings.data.createdAt || Date.now(),
    lastLoginAt: null,
  };
  users().push(user);
  save();
  return user;
}

/* --------------------------------- sesiones ------------------------------- */

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function signSession(user, exp) {
  const version = Number(user.sessionVersion || 0);
  return crypto.createHmac('sha256', secretKey).update(`session:${user.id}:${version}:${exp}`).digest('base64url');
}

export function createSessionTicket(user) {
  const exp = Date.now() + SESSION_TTL_MS;
  return `${user.id}.${exp}.${signSession(user, exp)}`;
}

export function userFromTicket(ticket) {
  if (typeof ticket !== 'string') return null;
  const parts = ticket.split('.');
  if (parts.length !== 3) return null;
  const [id, expRaw, signature] = parts;
  const exp = Number(expRaw);
  if (!id || !signature || !Number.isFinite(exp) || exp < Date.now()) return null;
  const user = findById(id);
  if (!user) return null;
  if (!safeEqual(signature, signSession(user, exp))) return null;
  if (!isUsable(user)) return null;
  return user;
}
