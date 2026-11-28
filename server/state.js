import crypto from 'node:crypto';
import path from 'node:path';

import { DATA_DIR } from './config.js';
import { JsonStore } from './store.js';

/**
 * Estado persistente de la instalación (data/settings.json).
 * Un único almacén para todo: dos JsonStore sobre el mismo archivo se pisarían.
 */
const DEFAULTS = {
  secret: null,
  adminName: 'Administrador',
  authEpoch: 0,
  createdAt: null,
  // Preferencias de la plataforma
  drives: { hidden: [] },
  theme: 'dark',
};

export const settings = new JsonStore(path.join(DATA_DIR, 'settings.json'), DEFAULTS);

if (!settings.data.secret) {
  settings.data.secret = crypto.randomBytes(32).toString('hex');
  settings.flush();
}

export const secretKey = Buffer.from(settings.data.secret, 'hex');

function normalizeDrives() {
  const value = settings.data.drives;
  if (!value || typeof value !== 'object') settings.data.drives = { hidden: [] };
  if (!Array.isArray(settings.data.drives.hidden)) settings.data.drives.hidden = [];
  return settings.data.drives;
}

export function hiddenDrives() {
  return normalizeDrives().hidden.map((item) => String(item));
}

export function setHiddenDrives(list) {
  const unique = [...new Set((list || []).map((item) => String(item)))];
  normalizeDrives().hidden = unique;
  settings.flush();
  return unique;
}

export function isDriveHidden(root) {
  const target = String(root).toLowerCase().replace(/[\\/]+$/, '');
  return hiddenDrives().some((item) => item.toLowerCase().replace(/[\\/]+$/, '') === target);
}

export function theme() {
  return settings.data.theme === 'light' ? 'light' : 'dark';
}

export function setTheme(value) {
  settings.data.theme = value === 'light' ? 'light' : 'dark';
  settings.flush();
  return settings.data.theme;
}
