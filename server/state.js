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
  // Acceso público (la URL que deben usar los enlaces compartidos)
  publicUrl: '',
  // Escuchar también en la red local (0.0.0.0) en lugar de solo este equipo
  listenLan: false,
  tunnel: { mode: 'local', domain: '', quickUrl: '', updatedAt: 0 },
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

/* ------------------------------ acceso público ---------------------------- */

/**
 * Deja una dirección pública en forma canónica (`https://host`), tolerando los
 * datos antiguos que guardaban cosas como `https://https://host`.
 */
export function cleanPublicUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const scheme = /^http:\/\//i.test(text) ? 'http' : 'https';
  const rest = text.replace(/^(?:https?:\/\/)+/i, '').replace(/\/+$/, '');
  const host = rest.split('/')[0];
  if (!/^[a-z0-9.-]+(?::\d{2,5})?$/i.test(host)) return '';
  return `${scheme}://${host}`;
}

/** Solo el nombre del dominio, sin esquema ni ruta. */
export function cleanDomain(raw) {
  return String(raw || '')
    .trim()
    .replace(/^(?:https?:\/\/)+/i, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '')
    .toLowerCase();
}

/** ¿El panel debe escuchar también en la red local (0.0.0.0)? */
export function listenLan() {
  return settings.data.listenLan === true;
}

export function setListenLan(value) {
  settings.data.listenLan = Boolean(value);
  settings.flush();
  return settings.data.listenLan;
}

export function publicUrl() {
  return cleanPublicUrl(settings.data.publicUrl);
}

// Autorreparación: una vez, al arrancar, se corrige lo que quedó mal guardado.
{
  const stored = String(settings.data.publicUrl || '');
  const fixed = cleanPublicUrl(stored);
  let touched = false;
  if (fixed !== stored.replace(/\/+$/, '')) {
    settings.data.publicUrl = fixed;
    touched = true;
  }
  const tunnel = settings.data.tunnel && typeof settings.data.tunnel === 'object' ? settings.data.tunnel : null;
  if (tunnel) {
    const domain = String(tunnel.domain || '');
    const clean = cleanDomain(domain);
    if (clean !== domain) {
      tunnel.domain = clean;
      touched = true;
    }
  }
  if (touched) settings.flush();
}

const TUNNEL_MODES = ['local', 'quick', 'domain'];

export function tunnelConfig() {
  const value = settings.data.tunnel && typeof settings.data.tunnel === 'object' ? settings.data.tunnel : {};
  return {
    mode: TUNNEL_MODES.includes(value.mode) ? value.mode : 'local',
    domain: cleanDomain(value.domain),
    quickUrl: cleanPublicUrl(value.quickUrl),
    tunnelName: String(value.tunnelName || ''),
    updatedAt: Number(value.updatedAt) || 0,
  };
}

/** Guarda la URL pública y el tipo de acceso. Ya validado en el llamador. */
export function setPublicAccess({ publicUrl: url = '', mode = 'local', domain = '', quickUrl = '', tunnelName = null } = {}) {
  const current = tunnelConfig();
  settings.data.publicUrl = cleanPublicUrl(url);
  settings.data.tunnel = {
    mode: TUNNEL_MODES.includes(mode) ? mode : 'local',
    domain: cleanDomain(domain),
    quickUrl: cleanPublicUrl(quickUrl),
    tunnelName:
      tunnelName === null ? String(current.tunnelName || '') : String(tunnelName || '').trim(),
    updatedAt: Date.now(),
  };
  settings.flush();
  return { publicUrl: publicUrl(), tunnel: tunnelConfig() };
}
