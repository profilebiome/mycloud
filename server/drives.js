import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { diskUsage } from './fsutil.js';
import { hiddenDrives } from './state.js';

/**
 * Detección de unidades.
 *
 * - La unidad del sistema (donde vive Windows) no se expone nunca.
 * - El administrador puede ocultar el resto desde el panel.
 * - En Windows se consulta el tipo de unidad con PowerShell (extraíble, interno,
 *   red, óptico) para poder etiquetarlas; si no está disponible, se sigue
 *   funcionando con el nombre de la letra.
 */

const CACHE_MS = 30_000;
const WIN_DRIVE_TYPES = { 2: 'extraible', 3: 'interno', 4: 'red', 5: 'optico', 6: 'ram' };

let cache = { at: 0, drives: [] };
let probing = null;

const normalizeRoot = (value) => String(value || '').toLowerCase().replace(/[\\/]+$/, '');

export function systemRoots() {
  const roots = new Set();
  if (process.platform !== 'win32') return roots;
  for (const candidate of [process.env.SystemDrive, process.env.SystemRoot, process.env.windir]) {
    if (!candidate) continue;
    try {
      roots.add(normalizeRoot(path.parse(path.resolve(candidate)).root));
    } catch {
      /* valor raro: se ignora */
    }
  }
  return roots;
}

export function isSystemRoot(root) {
  return systemRoots().has(normalizeRoot(root));
}

function probeVolumes() {
  if (process.platform !== 'win32') return Promise.resolve(new Map());
  if (probing) return probing;
  const script =
    'Get-CimInstance -ClassName Win32_LogicalDisk | Select-Object DeviceID,DriveType,VolumeName | ConvertTo-Json -Compress';
  probing = new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 5000, windowsHide: true },
      (error, stdout) => {
        probing = null;
        if (error || !stdout) {
          resolve(new Map());
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const map = new Map();
          for (const item of list) {
            if (!item?.DeviceID) continue;
            map.set(String(item.DeviceID).toUpperCase(), {
              type: Number(item.DriveType) || 3,
              volumeName: item.VolumeName ? String(item.VolumeName).trim() : '',
            });
          }
          resolve(map);
        } catch {
          resolve(new Map());
        }
      },
    );
  });
  return probing;
}

function listWindowsLetters() {
  const letters = [];
  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code);
    const root = `${letter}:\\`;
    try {
      if (fs.statSync(root).isDirectory()) letters.push(root);
    } catch {
      /* unidad no disponible */
    }
  }
  return letters;
}

function listPosixRoots() {
  const roots = [path.parse(process.cwd()).root];
  const home = process.env.HOME || os.homedir();
  try {
    if (home && fs.statSync(home).isDirectory() && path.parse(home).root !== roots[0]) roots.push(home);
  } catch {
    /* sin carpeta personal */
  }
  return roots;
}

function describe(root, info, system) {
  const name = root.replace(/[\\/]+$/, '');
  const type = WIN_DRIVE_TYPES[info?.type] || (process.platform === 'win32' ? 'interno' : 'sistema');
  const external = info ? info.type === 2 || info.type === 4 : false;
  const usage = diskUsage(root);
  return {
    root,
    name: name.length === 2 && name.endsWith(':') ? name : root,
    label: info?.volumeName || (external ? 'Unidad extraíble' : system ? 'Unidad del sistema' : 'Disco interno'),
    type,
    external,
    system,
    total: usage.total,
    free: usage.free,
  };
}

/** Todas las unidades detectadas, incluidas las del sistema y las ocultas. */
export async function detectDrives({ fresh = false } = {}) {
  if (!fresh && cache.drives.length && Date.now() - cache.at < CACHE_MS) return cache.drives;
  const volumes = await probeVolumes();
  const roots = process.platform === 'win32' ? listWindowsLetters() : listPosixRoots();
  const system = systemRoots();
  const drives = roots.map((root) => {
    const key = process.platform === 'win32' ? root.slice(0, 2).toUpperCase() : '';
    return describe(root, volumes.get(key), system.has(normalizeRoot(root)));
  });
  drives.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  cache = { at: Date.now(), drives };
  return drives;
}

/** Marca cada unidad con `hidden` y `visible` según la configuración. */
export function decorateDrives(drives) {
  const hidden = new Set(hiddenDrives().map(normalizeRoot));
  return drives.map((drive) => {
    const isHidden = hidden.has(normalizeRoot(drive.root));
    return { ...drive, hidden: isHidden, visible: !drive.system && !isHidden };
  });
}

export async function allDrives({ fresh = false } = {}) {
  return decorateDrives(await detectDrives({ fresh }));
}

export async function visibleDrives(options) {
  return (await allDrives(options)).filter((drive) => drive.visible);
}

/** ¿La ruta vive en una unidad que este usuario puede ver? */
export async function isVisiblePath(target) {
  let root;
  try {
    root = path.parse(path.resolve(String(target))).root;
  } catch {
    return false;
  }
  if (!root) return false;
  const drives = await visibleDrives();
  return drives.some((drive) => normalizeRoot(drive.root) === normalizeRoot(root));
}
