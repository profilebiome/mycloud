#!/usr/bin/env node
/**
 * Arma la carpeta que se publica en GitHub Pages (mycloud.profilebio.me).
 *
 * La página existe una sola vez, en `public/instalar.html`: es la misma que
 * sirve la app en `/instalar`. Aquí solo se copia al formato que espera Pages
 * (index.html + sus recursos) junto a los instaladores de un comando.
 *
 *   node scripts/build-site.mjs [carpeta-salida]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(ROOT, process.argv[2] || 'dist-site');
const DOMAIN = 'mycloud.profilebio.me';

/** [origen relativo, destino relativo] */
const FILES = [
  ['public/instalar.html', 'index.html'],
  ['public/js/instalar.js', 'js/instalar.js'],
  ['public/favicon.svg', 'favicon.svg'],
  ['install.ps1', 'install.ps1'],
  ['install.sh', 'install.sh'],
];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

for (const [from, to] of FILES) {
  const source = path.join(ROOT, from);
  if (!fs.existsSync(source)) throw new Error(`Falta el archivo ${from}`);
  const target = path.join(OUT, to);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

// Pages: dominio propio y sin el procesado de Jekyll.
fs.writeFileSync(path.join(OUT, 'CNAME'), `${DOMAIN}\n`, 'utf8');
fs.writeFileSync(path.join(OUT, '.nojekyll'), '', 'utf8');

const listing = FILES.map(([from, to]) => `${from} → ${to}`).join('\n  ');
console.log(`Sitio armado en ${OUT}\n  ${listing}\n  CNAME → ${DOMAIN}`);
