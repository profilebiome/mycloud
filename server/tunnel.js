import { execFile } from 'node:child_process';

import { HOST, PORT } from './config.js';
import { tunnelConfig } from './state.js';

/**
 * Ayuda para publicar MyCloud: detectar cloudflared y generar los comandos
 * exactos que hay que pegar en una terminal (sin inventar rutas ni puertos).
 */

const CACHE_MS = 60_000;
let cache = { at: 0, value: null };

export function localTarget() {
  const host = HOST === '0.0.0.0' ? 'localhost' : HOST;
  return `http://${host}:${PORT}`;
}

export function cloudflaredStatus() {
  if (cache.value && Date.now() - cache.at < CACHE_MS) return Promise.resolve(cache.value);
  return new Promise((resolve) => {
    execFile('cloudflared', ['--version'], { timeout: 5000, windowsHide: true }, (error, stdout) => {
      const version = String(stdout || '')
        .trim()
        .split('\n')[0]
        .trim();
      const value = error
        ? { installed: false, version: '' }
        : { installed: true, version: version || 'cloudflared' };
      cache = { at: Date.now(), value };
      resolve(value);
    });
  });
}

export function installCommand(platform = process.platform) {
  if (platform === 'win32') return 'winget install --id Cloudflare.cloudflared';
  if (platform === 'darwin') return 'brew install cloudflared';
  return 'sudo apt install cloudflared   # o: https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/';
}

export function accessCommands() {
  const target = localTarget();
  const config = tunnelConfig();
  const domain = config.domain || 'cloud.tudominio.com';
  return {
    install: installCommand(),
    quick: `cloudflared tunnel --url ${target}`,
    domain: [
      'cloudflared tunnel login',
      'cloudflared tunnel create mycloud',
      `cloudflared tunnel route dns mycloud ${domain}`,
      `cloudflared tunnel run --url ${target} mycloud`,
    ],
  };
}
