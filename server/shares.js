import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { DATA_DIR } from './config.js';
import { HttpError, kindFor, statPath } from './fsutil.js';
import { hashPassword, verifyPassword } from './auth.js';
import { JsonStore } from './store.js';

const store = new JsonStore(path.join(DATA_DIR, 'shares.json'), { shares: [] });

function shares() {
  if (!Array.isArray(store.data.shares)) store.data.shares = [];
  return store.data.shares;
}

export function allShares() {
  return shares()
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function findByToken(token) {
  if (!token) return null;
  return shares().find((share) => share.token === token) || null;
}

export function findById(id) {
  return shares().find((share) => share.id === id) || null;
}

export async function createShare({ target, password, expiresInHours, maxDownloads, owner = null }) {
  const stats = await statPath(target);
  if (!stats) throw new HttpError(404, 'El archivo o la carpeta ya no existe');

  const name = path.basename(target) || target;
  let token = crypto.randomBytes(12).toString('base64url');
  while (findByToken(token)) token = crypto.randomBytes(12).toString('base64url');

  const hours = Number(expiresInHours);
  const limit = Number(maxDownloads);

  const share = {
    id: crypto.randomUUID(),
    token,
    path: path.resolve(target),
    name,
    isDir: stats.isDirectory(),
    kind: kindFor(name, stats.isDirectory()),
    size: stats.isDirectory() ? null : stats.size,
    passwordHash: password ? hashPassword(password) : null,
    ownerId: owner?.id || null,
    ownerName: owner?.username || null,
    createdAt: Date.now(),
    expiresAt: Number.isFinite(hours) && hours > 0 ? Date.now() + hours * 3600 * 1000 : null,
    maxDownloads: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : null,
    downloads: 0,
    lastAccessAt: null,
  };

  shares().push(share);
  store.flush();
  return share;
}

export function removeShare(id) {
  const list = shares();
  const index = list.findIndex((share) => share.id === id);
  if (index === -1) return false;
  list.splice(index, 1);
  store.flush();
  return true;
}

export function checkSharePassword(share, password) {
  if (!share.passwordHash) return true;
  return verifyPassword(String(password ?? ''), share.passwordHash);
}

export function shareState(share) {
  const now = Date.now();
  const expired = Boolean(share.expiresAt && now > share.expiresAt);
  const exhausted = share.maxDownloads != null && share.downloads >= share.maxDownloads;
  let exists = true;
  try {
    fs.statSync(share.path);
  } catch {
    exists = false;
  }
  return { expired, exhausted, exists };
}

export function registerDownload(share) {
  share.downloads = (share.downloads || 0) + 1;
  share.lastAccessAt = Date.now();
  // Escritura agrupada: una descarga no bloquea el bucle de eventos.
  store.save();
}

/**
 * Forma pública de un enlace: nunca expone la ruta real del disco.
 */
export function publicShare(share, baseUrl) {
  const state = shareState(share);
  return {
    token: share.token,
    name: share.name,
    isDir: share.isDir,
    kind: share.kind,
    size: share.size,
    protected: Boolean(share.passwordHash),
    createdAt: share.createdAt,
    expiresAt: share.expiresAt,
    maxDownloads: share.maxDownloads,
    downloads: share.downloads,
    lastAccessAt: share.lastAccessAt,
    available: state.exists && !state.expired && !state.exhausted,
    expired: state.expired,
    exhausted: state.exhausted,
    missing: !state.exists,
    url: `${baseUrl}/s/${share.token}`,
    downloadUrl: `${baseUrl}/s/${share.token}/download`,
  };
}
