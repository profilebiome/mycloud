import path from 'node:path';

import { DATA_DIR } from './config.js';
import { JsonStore } from './store.js';

/**
 * Registro de actividad y problemas de la plataforma (data/logs.json).
 *
 * Es un búfer circular: las entradas más recientes primero y un tope duro para
 * que el archivo no crezca sin límite. La consola sigue recibiendo los errores.
 */
const MAX_ENTRIES = 400;
const MAX_MESSAGE = 500;
const MAX_DETAIL = 2000;

export const LEVELS = ['error', 'warn', 'info'];

const store = new JsonStore(path.join(DATA_DIR, 'logs.json'), { entries: [], seq: 0 });

function entries() {
  if (!Array.isArray(store.data.entries)) store.data.entries = [];
  return store.data.entries;
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+$/, '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function appendLog(level, scope, message, detail = '') {
  const safeLevel = LEVELS.includes(level) ? level : 'info';
  store.data.seq = Number(store.data.seq || 0) + 1;
  const entry = {
    id: store.data.seq,
    at: Date.now(),
    level: safeLevel,
    scope: clip(scope || 'app', 32),
    message: clip(message, MAX_MESSAGE),
    detail: detail ? clip(detail, MAX_DETAIL) : '',
  };
  entries().unshift(entry);
  if (entries().length > MAX_ENTRIES) entries().length = MAX_ENTRIES;

  if (safeLevel === 'error') {
    store.flush();
    console.error(`[mycloud] ${entry.scope}: ${entry.message}`);
  } else if (safeLevel === 'warn') {
    store.flush();
    console.warn(`[mycloud] ${entry.scope}: ${entry.message}`);
  } else {
    store.save();
  }
  return entry;
}

export function listLogs({ level = '', scope = '', query = '', limit = 200 } = {}) {
  const term = String(query || '').trim().toLowerCase();
  const max = Math.max(1, Math.min(Number(limit) || 200, MAX_ENTRIES));
  const items = entries().filter((entry) => {
    if (level && entry.level !== level) return false;
    if (scope && entry.scope !== scope) return false;
    if (!term) return true;
    return `${entry.message} ${entry.detail} ${entry.scope}`.toLowerCase().includes(term);
  });
  return items.slice(0, max);
}

export function scopes() {
  return [...new Set(entries().map((entry) => entry.scope))].sort((a, b) => a.localeCompare(b, 'es'));
}

export function logSummary() {
  const list = entries();
  return {
    total: list.length,
    error: list.filter((entry) => entry.level === 'error').length,
    warn: list.filter((entry) => entry.level === 'warn').length,
    info: list.filter((entry) => entry.level === 'info').length,
    lastAt: list[0]?.at || null,
  };
}

export function clearLogs() {
  const removed = entries().length;
  store.data.entries = [];
  store.flush();
  return removed;
}
