#!/usr/bin/env node
/**
 * Genera los paquetes que se publican en GitHub Releases:
 *
 *   dist/mycloud-windows.zip
 *   dist/mycloud-linux.tar.gz
 *
 * Usa el mismo empaquetado que la app (`server/packaging.js`), así que la
 * descarga del panel y los assets del release son idénticos.
 *
 *   node scripts/package.mjs [carpeta-salida]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DOWNLOADS, buildPackage } from '../server/packaging.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(ROOT, process.argv[2] || 'dist');

fs.mkdirSync(OUT, { recursive: true });

// Primero se construyen todos los paquetes y solo después se escriben: así
// ninguno acaba incluyendo al anterior. No se borra la carpeta entera para no
// llevarse por delante el instalador .exe que se genera aparte.
const built = [];
for (const kind of Object.keys(DOWNLOADS)) {
  const item = await buildPackage(kind);
  if (!item) throw new Error(`Sistema desconocido: ${kind}`);
  built.push(item);
}

for (const item of built) {
  const target = path.join(OUT, item.name);
  fs.rmSync(target, { force: true });
  fs.writeFileSync(target, item.buffer);
  const kb = (item.size / 1024).toFixed(1);
  console.log(`${item.name}  ${kb} KB  ·  ${item.files} archivos  ·  versión ${item.version}`);
}

console.log(`\nPaquetes listos en ${OUT}`);
