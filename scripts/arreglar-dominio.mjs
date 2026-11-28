#!/usr/bin/env node
/**
 * Deja mycloud.profilebio.me apuntando a la web publicada en GitHub Pages
 * (profilebiome.github.io) en lugar de a un túnel de Cloudflare apagado,
 * que es lo que provoca el error 1033.
 *
 *   node scripts/arreglar-dominio.mjs            # diagnóstico + asistente
 *   node scripts/arreglar-dominio.mjs --check    # solo diagnóstico
 *   node scripts/arreglar-dominio.mjs --si       # no pide confirmación
 *
 * El token de Cloudflare se puede pasar por la variable CLOUDFLARE_API_TOKEN.
 * Necesita permiso de edición de DNS en la zona (no se guarda en ningún sitio).
 * Un token sirve solo para este arreglo: créalo en
 * https://dash.cloudflare.com/profile/api-tokens → «Editar zona → DNS».
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const DOMAIN = 'mycloud.profilebio.me';
const ZONE = 'profilebio.me';
const PAGES_HOST = 'profilebiome.github.io';
const API = 'https://api.cloudflare.com/client/v4';
const SITE_URL = `https://${DOMAIN}/`;

const argv = new Set(process.argv.slice(2));
const onlyCheck = argv.has('--check') || argv.has('--diagnostico');
const assumeYes = argv.has('--si') || argv.has('--yes');

const c = {
  dim: (s) => `\u001b[2m${s}\u001b[0m`,
  bold: (s) => `\u001b[1m${s}\u001b[0m`,
  cyan: (s) => `\u001b[36m${s}\u001b[0m`,
  green: (s) => `\u001b[32m${s}\u001b[0m`,
  yellow: (s) => `\u001b[33m${s}\u001b[0m`,
  red: (s) => `\u001b[31m${s}\u001b[0m`,
};

function step(message) {
  console.log(`${c.cyan('==>')} ${message}`);
}

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const write = rl._writeToOutput.bind(rl);
      rl._writeToOutput = (chunk) => write(chunk.includes(question) ? chunk : '');
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

/* ------------------------------- Cloudflare ------------------------------- */

/**
 * Token que `cloudflared tunnel login` dejó en este equipo
 * (`~/.cloudflared/cert.pem`). Permite tocar el DNS de esa zona sin crear un
 * API token a mano; si no existe, se pide uno.
 */
function tokenFromCloudflared() {
  try {
    const pem = fs.readFileSync(path.join(os.homedir(), '.cloudflared', 'cert.pem'), 'utf8');
    const match = pem.match(/BEGIN ARGO TUNNEL TOKEN-----([\s\S]*?)-----END ARGO TUNNEL TOKEN/);
    if (!match) return '';
    const data = JSON.parse(Buffer.from(match[1].replace(/\s+/g, ''), 'base64').toString('utf8'));
    return String(data.apiToken || '');
  } catch {
    return '';
  }
}

async function api(token, path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.success === false) {
    const details = (payload.errors || []).map((error) => `${error.code}: ${error.message}`).join(' · ');
    const hint = response.status === 403 ? ' (el token necesita permiso de edición de DNS en la zona)' : '';
    throw new Error(`Cloudflare respondió ${response.status}${details ? `: ${details}` : ''}${hint}`);
  }
  return payload.result;
}

/* -------------------------------- consultas ------------------------------- */

async function resolveDns(name, type) {
  try {
    const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
    });
    const payload = await response.json();
    return (payload.Answer || []).map((entry) => entry.data.replace(/\.$/, ''));
  } catch {
    return [];
  }
}

async function fetchSite() {
  try {
    const response = await fetch(SITE_URL, { redirect: 'follow' });
    const body = await response.text();
    return { status: response.status, body: body.slice(0, 50_000) };
  } catch (error) {
    return { status: 0, body: '', error: error.message };
  }
}

async function diagnose() {
  const cname = await resolveDns(DOMAIN, 'CNAME');
  const addresses = await resolveDns(DOMAIN, 'A');

  console.log(c.bold(`\n  Dominio: ${DOMAIN}\n`));
  console.log(`  CNAME      ${cname.length ? cname.join(', ') : c.dim('(ninguno)')}`);
  console.log(`  Direcciones ${addresses.length ? addresses.join(', ') : c.dim('(ninguna)')}`);

  const site = await fetchSite();
  const isSite = site.status === 200 && /MyCloud/.test(site.body) && /mycloud-windows\.zip/.test(site.body);
  const errorCode = (site.body.match(/error ?code"?\s*:?\s*(\d{4})/i) || [])[1] || '';
  const tunnelError = /Cloudflare Tunnel error/i.test(site.body);

  console.log(`  HTTPS      ${site.status || 'sin respuesta'}`);
  if (isSite) console.log(`  Estado     ${c.green('correcto: el dominio sirve la web de descargas')}`);
  else if (errorCode) {
    console.log(`  Estado     ${c.red(`Cloudflare devuelve el error ${errorCode}`)} ${c.dim('(el DNS apunta a un túnel que no está conectado)')}`);
  } else if (tunnelError) console.log(`  Estado     ${c.red('Cloudflare devuelve un error de túnel apagado')}`);
  else if (site.status === 200) console.log(`  Estado     ${c.yellow('responde 200 pero no parece la web de MyCloud')}`);
  else if (site.status === 0) console.log(`  Estado     ${c.yellow(`no se pudo conectar${site.error ? `: ${site.error}` : ''}`)}`);
  else console.log(`  Estado     ${c.yellow('todavía no sirve la web de MyCloud')}`);

  console.log(
    `\n  Lo esperado: CNAME ${c.bold(DOMAIN)} → ${c.bold(PAGES_HOST)} (DNS only), ` +
      `que es donde GitHub Pages publica la web.\n`,
  );
  return isSite;
}

/* --------------------------------- arreglo -------------------------------- */

async function fixDomain(token) {
  const zones = await api(token, `/zones?name=${ZONE}`);
  const zone = zones.find((item) => item.name === ZONE);
  if (!zone) throw new Error(`El token no tiene acceso a la zona ${ZONE}`);

  const records = await api(token, `/zones/${zone.id}/dns_records?name=${DOMAIN}&per_page=100`);
  const stale = records.filter((record) => !(record.type === 'CNAME' && record.content.replace(/\.$/, '') === PAGES_HOST));

  console.log('');
  if (records.length === 0) console.log(`  Se creará el CNAME ${DOMAIN} → ${PAGES_HOST}`);
  else {
    for (const record of records) {
      const action = stale.includes(record) ? (record.type === 'CNAME' ? 'se cambiará' : 'se borrará') : 'se deja igual';
      console.log(`  ${record.type} ${DOMAIN} → ${record.content} ${c.dim(`(${record.proxied ? 'proxied' : 'DNS only'}, ${action})`)}`);
    }
  }

  if (!assumeYes) {
    const answer = await ask('\n  ¿Aplicar el cambio ahora? [s/N] ');
    if (!/^s[ií]?$/i.test(answer)) {
      console.log('  Sin cambios.');
      return false;
    }
  }

  step('Aplicando los cambios en Cloudflare...');
  for (const record of stale) {
    if (record.type === 'CNAME') {
      await api(token, `/zones/${zone.id}/dns_records/${record.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: PAGES_HOST, proxied: false, ttl: 1, comment: 'Sitio web de MyCloud (GitHub Pages)' }),
      });
      console.log(`  CNAME actualizado (id ${record.id})`);
    } else {
      await api(token, `/zones/${zone.id}/dns_records/${record.id}`, { method: 'DELETE' });
      console.log(`  ${record.type} borrado (id ${record.id})`);
    }
  }

  if (!records.some((record) => record.type === 'CNAME')) {
    await api(token, `/zones/${zone.id}/dns_records`, {
      method: 'POST',
      body: JSON.stringify({
        type: 'CNAME',
        name: DOMAIN,
        content: PAGES_HOST,
        proxied: false,
        ttl: 1,
        comment: 'Sitio web de MyCloud (GitHub Pages)',
      }),
    });
    console.log('  CNAME creado');
  }
  return true;
}

async function verify() {
  step('Comprobando el resultado (Cloudflare puede tardar un minuto)...');
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const cname = await resolveDns(DOMAIN, 'CNAME');
    if (cname.some((value) => value.replace(/\.$/, '') === PAGES_HOST)) {
      const site = await fetchSite();
      if (site.status === 200 && /mycloud-windows\.zip/.test(site.body)) {
        console.log(c.green(`\n  Listo: ${SITE_URL} sirve la web de descargas.\n`));
        return true;
      }
      console.log(`  DNS correcto; la web responde ${site.status || 'sin respuesta'}. GitHub Pages tarda un momento en renovar el certificado.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  console.log(c.yellow('\n  El DNS todavía no devuelve el CNAME nuevo. Vuelve a ejecutar `--check` en unos minutos.'));
  return false;
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  console.log(c.bold('\n  MyCloud · arreglar el dominio de descargas\n'));
  const ready = await diagnose();
  if (ready) {
    console.log('  No hay nada que arreglar.\n');
    return;
  }
  if (onlyCheck) {
    console.log('  Ejecuta `node scripts/arreglar-dominio.mjs` para corregirlo.\n');
    return;
  }

  let token = process.env.CLOUDFLARE_API_TOKEN?.trim() || '';
  if (!token) {
    const local = tokenFromCloudflared();
    if (local) {
      console.log('  Encontré el token que cloudflared dejó en este equipo (~/.cloudflared/cert.pem).');
      if (assumeYes || /^s?$/i.test(await ask('  ¿Usarlo para arreglar el DNS? [S/n] '))) token = local;
    }
  }
  if (!token) {
    console.log('  Necesito un API token de Cloudflare con permiso «Editar zona → DNS».');
    console.log(c.dim('  Créalo en https://dash.cloudflare.com/profile/api-tokens (plantilla «Editar zona»).'));
    console.log(c.dim('  No se guarda en el proyecto: solo se usa en esta ejecución.'));
    token = await ask('\n  Token: ', { hidden: !process.stdin.isTTY });
  }
  if (!token) {
    console.log(c.red('\n  Sin token no se puede tocar el DNS.\n'));
    process.exitCode = 1;
    return;
  }

  try {
    const changed = await fixDomain(token);
    if (changed) await verify();
  } catch (error) {
    console.log(c.red(`\n  ${error.message}\n`));
    process.exitCode = 1;
  }
}

await main();
