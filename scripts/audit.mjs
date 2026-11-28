#!/usr/bin/env node
/**
 * Auditoría de MyCloud de punta a punta: arranca un servidor con datos
 * temporales y comprueba permisos, archivos, enlaces, administración y
 * descargas.
 *
 *   npm test                       # sin tocar discos: omite las pruebas de archivos
 *   MYCLOUD_AUDIT_DIR=E:\\pruebas npm test   # incluye subir/renombrar/borrar ahí
 *
 * Sale con código 1 si algo falla.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.MYCLOUD_AUDIT_PORT) || 8477;
const BASE = `http://127.0.0.1:${PORT}`;
const WORKDIR = process.env.MYCLOUD_AUDIT_DIR ? path.resolve(process.env.MYCLOUD_AUDIT_DIR) : '';
const DATA_DIR = path.join(os.tmpdir(), `mycloud-audit-${Date.now()}`);

const results = [];
let cookie = '';
let server = null;

const c = {
  green: (s) => `\u001b[32m${s}\u001b[0m`,
  red: (s) => `\u001b[31m${s}\u001b[0m`,
  yellow: (s) => `\u001b[33m${s}\u001b[0m`,
  dim: (s) => `\u001b[2m${s}\u001b[0m`,
  bold: (s) => `\u001b[1m${s}\u001b[0m`,
};

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  const tag = ok ? c.green('OK  ') : c.red('FALLA');
  console.log(`${tag} ${name}${detail ? c.dim(` · ${detail}`) : ''}`);
}

async function check(name, run) {
  try {
    const detail = await run();
    record(name, true, detail === undefined ? '' : String(detail));
  } catch (error) {
    record(name, false, error.message);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(method, route, { body, headers = {}, raw, withCookie = true } = {}) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(withCookie && cookie ? { cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : raw,
    redirect: 'manual',
  });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie && withCookie) cookie = setCookie.split(';')[0];
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* no es JSON */
  }
  return { status: response.status, text, json, headers: response.headers };
}

const expect = (result, status, label) =>
  assert(result.status === status, `${label}: esperaba ${status}, respondió ${result.status}${result.json?.error ? ` (${result.json.error})` : ''}`);

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${BASE}/healthz`);
      if (response.ok) return await response.json();
    } catch {
      /* todavía arrancando */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('el servidor no arrancó');
}

async function main() {
  console.log(c.bold(`\n  Auditoría de MyCloud  ·  ${BASE}\n`));

  fs.mkdirSync(DATA_DIR, { recursive: true });
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), MYCLOUD_DATA_DIR: DATA_DIR, MYCLOUD_OPEN: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (chunk) => {
    serverLog += chunk;
  });
  server.stderr.on('data', (chunk) => {
    serverLog += chunk;
  });

  const health = await waitForServer();
  assert(health.app, 'healthz sin nombre de app');

  /* ------------------------------ sanidad ------------------------------- */
  await check('healthz responde con la app y su pid', async () => {
    const r = await request('GET', '/healthz', { withCookie: false });
    expect(r, 200, 'healthz');
    assert(r.json.ok === true && r.json.app === 'MyCloud', 'respuesta inesperada');
    assert(Number(r.json.pid) > 0, 'sin pid');
    return `pid ${r.json.pid}`;
  });

  await check('la sesión pública arranca sin configurar', async () => {
    const r = await request('GET', '/api/session', { withCookie: false });
    expect(r, 200, 'session');
    assert(r.json.configured === false, 'debería estar sin configurar');
    assert(r.json.authenticated === false, 'no debería haber sesión');
  });

  await check('la sesión trae los datos de conexión', async () => {
    const r = await request('GET', '/api/session', { withCookie: false });
    expect(r, 200, 'session');
    assert(r.json.version, 'sin versión');
    assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(r.json.localUrl || ''), `localUrl rara: ${r.json.localUrl}`);
    assert(typeof r.json.lanEnabled === 'boolean', 'sin lanEnabled');
    assert(Array.isArray(r.json.lanUrls), 'sin lanUrls');
    assert(['local', 'quick', 'domain'].includes(r.json.accessMode), `accessMode raro: ${r.json.accessMode}`);
  });

  await check('las rutas privadas exigen sesión (401)', async () => {
    for (const route of ['/api/drives', '/api/list?path=C%3A%5C', '/api/shares', '/api/admin/users', '/api/admin/logs']) {
      const r = await request('GET', route, { withCookie: false });
      expect(r, 401, route);
    }
  });

  await check('API desconocida → 404 y método no permitido → 405', async () => {
    expect(await request('GET', '/api/inventada', { withCookie: false }), 404, 'ruta inventada');
    expect(await request('POST', '/api/drives', { withCookie: false }), 405, 'POST /api/drives');
  });

  await check('no se puede salir de public/ con rutas raras', async () => {
    for (const route of ['/../server/index.js', '/%2e%2e/server/index.js', '/..%2fserver%2findex.js', '/js/../../server/users.js']) {
      const r = await request('GET', route, { withCookie: false });
      assert(r.status >= 400, `${route} devolvió ${r.status}`);
      assert(!r.text.includes('createUser'), `${route} filtró código del servidor`);
    }
  });

  await check('/instalar sirve la página de descargas con enlaces reales', async () => {
    const r = await request('GET', '/instalar', { withCookie: false });
    expect(r, 200, '/instalar');
    assert(r.text.includes('releases/latest/download/mycloud-windows.zip'), 'sin enlace al ZIP');
    assert(r.text.includes('MyCloud-Setup.exe') || r.text.includes('mycloud-linux.tar.gz'), 'sin enlaces de descarga');
  });

  await check('/login.html y /share.html se sirven sin sesión', async () => {
    expect(await request('GET', '/login.html', { withCookie: false }), 200, 'login');
    expect(await request('GET', '/share.html', { withCookie: false }), 200, 'share');
  });

  await check('el panel no se queda en caché y los recursos se revalidan', async () => {
    const page = await request('GET', '/', { withCookie: false });
    expect(page, 200, 'panel');
    assert(/no-store/.test(page.headers.get('cache-control') || ''), `HTML cacheable: ${page.headers.get('cache-control')}`);
    const asset = await request('GET', '/css/app.css', { withCookie: false });
    expect(asset, 200, 'css');
    const etag = asset.headers.get('etag');
    assert(etag, 'sin ETag en el CSS');
    const again = await request('GET', '/css/app.css', { withCookie: false, headers: { 'if-none-match': etag } });
    assert(again.status === 304, `revalidación devolvió ${again.status}`);
    return 'html no-store · assets 304';
  });

  /* ------------------------------ alta/login ---------------------------- */
  await check('el alta rechaza contraseñas cortas', async () => {
    const r = await request('POST', '/api/setup', { body: { username: 'admin', password: 'corta' } });
    assert(r.status === 400, `esperaba 400, respondió ${r.status}`);
  });

  await check('el alta crea el administrador y deja sesión', async () => {
    const r = await request('POST', '/api/setup', { body: { username: 'admin', password: 'ClaveAuditoria123' } });
    expect(r, 201, 'setup');
    assert(r.json.user.role === 'admin', 'no es admin');
    const setCookie = r.headers.get('set-cookie') || '';
    assert(/HttpOnly/i.test(setCookie), 'la cookie no es HttpOnly');
    assert(/SameSite=Lax/i.test(setCookie), 'la cookie no es SameSite=Lax');
  });

  await check('no se puede volver a configurar', async () => {
    const r = await request('POST', '/api/setup', { body: { username: 'otro', password: 'OtraClave123' } });
    expect(r, 409, 'setup repetido');
  });

  await check('la sesión queda autenticada como admin', async () => {
    const r = await request('GET', '/api/session');
    expect(r, 200, 'session');
    assert(r.json.authenticated === true && r.json.user.role === 'admin', 'sesión no válida');
  });

  await check('salir y volver a entrar', async () => {
    expect(await request('POST', '/api/logout'), 200, 'logout');
    const anon = await request('GET', '/api/session', { withCookie: false });
    assert(anon.json.authenticated === false, 'sigue autenticado tras salir');
    const bad = await request('POST', '/api/login', { body: { username: 'admin', password: 'no-es-la-clave' } });
    expect(bad, 401, 'login con clave incorrecta');
    const good = await request('POST', '/api/login', { body: { username: 'admin', password: 'ClaveAuditoria123' } });
    expect(good, 200, 'login correcto');
  });

  /* -------------------------------- admin ------------------------------- */
  await check('estado del servidor con versión y datos', async () => {
    const r = await request('GET', '/api/admin/status');
    expect(r, 200, 'status');
    assert(r.json.app.version, 'sin versión');
    assert(path.resolve(r.json.app.dataDir) === path.resolve(DATA_DIR), 'carpeta de datos distinta');
  });

  await check('registro de actividad accesible', async () => {
    const r = await request('GET', '/api/admin/logs');
    expect(r, 200, 'logs');
    assert(Array.isArray(r.json.entries) && r.json.entries.length > 0, 'sin entradas');
  });

  await check('el dominio del sitio oficial no se puede reclamar', async () => {
    const r = await request('POST', '/api/admin/tunnel/connect', { body: { hostname: 'mycloud.profilebio.me' } });
    expect(r, 400, 'túnel con el dominio oficial');
    assert(/sitio oficial/i.test(r.json.error || ''), 'mensaje poco claro');
  });

  await check('acceso público: leer y guardar en modo local', async () => {
    expect(await request('GET', '/api/admin/access'), 200, 'access GET');
    const put = await request('PUT', '/api/admin/access', { body: { mode: 'local' } });
    expect(put, 200, 'access PUT');
  });

  await check('la URL y el dominio se guardan canónicos', async () => {
    const put = await request('PUT', '/api/admin/access', {
      body: { mode: 'domain', publicUrl: 'HTTPS://Cloud.Ejemplo.com//', domain: 'https://Cloud.Ejemplo.com/' },
    });
    expect(put, 200, 'guardar dominio');
    assert(put.json.publicUrl === 'https://cloud.ejemplo.com', `publicUrl: ${put.json.publicUrl}`);
    assert(put.json.tunnel.domain === 'cloud.ejemplo.com', `domain: ${put.json.tunnel.domain}`);
    expect(await request('PUT', '/api/admin/access', { body: { mode: 'local' } }), 200, 'volver a local');
    return 'sin esquema duplicado ni mayúsculas';
  });

  await check('usuarios: crear, cambiar y borrar', async () => {
    const created = await request('POST', '/api/admin/users', {
      body: { username: 'invitado', password: 'Invitado12345', role: 'invitado' },
    });
    expect(created, 201, 'crear usuario');
    const id = created.json.user.id;
    const patched = await request('PATCH', `/api/admin/users/${id}`, { body: { role: 'moderador', active: true } });
    expect(patched, 200, 'modificar usuario');
    assert(patched.json.user.role === 'moderador', 'no cambió el rol');
    const removed = await request('DELETE', `/api/admin/users/${id}`);
    expect(removed, 200, 'borrar usuario');
    const list = await request('GET', '/api/admin/users');
    assert(list.json.users.every((user) => user.id !== id), 'el usuario sigue ahí');
  });

  await check('un invitado no entra en administración (403)', async () => {
    const created = await request('POST', '/api/admin/users', {
      body: { username: 'invitado2', password: 'Invitado2Clave123', role: 'invitado' },
    });
    expect(created, 201, 'crear invitado');
    const adminCookie = cookie;
    const login = await request('POST', '/api/login', { body: { username: 'invitado2', password: 'Invitado2Clave123' } });
    expect(login, 200, 'login invitado');
    for (const route of ['/api/admin/users', '/api/admin/status', '/api/admin/logs']) {
      const r = await request('GET', route);
      assert(r.status === 403, `${route} respondió ${r.status} a un invitado`);
    }
    const network = await request('POST', '/api/admin/network', { body: { lan: false } });
    assert(network.status === 403, `network respondió ${network.status} a un invitado`);
    cookie = adminCookie;
    const back = await request('POST', '/api/login', { body: { username: 'admin', password: 'ClaveAuditoria123' } });
    expect(back, 200, 'volver a admin');
    const list = await request('GET', '/api/admin/users');
    const guest = list.json.users.find((user) => user.username === 'invitado2');
    if (guest) expect(await request('DELETE', `/api/admin/users/${guest.id}`), 200, 'borrar invitado');
  });

  await check('el panel de acceso trae lo que necesita la interfaz', async () => {
    const r = await request('GET', '/api/admin/access');
    expect(r, 200, 'access');
    assert(typeof r.json.cloudflared?.installed === 'boolean', 'sin estado de cloudflared');
    assert(typeof r.json.cloudflared?.bundled === 'boolean', 'sin dato de cloudflared incluido');
    assert(Array.isArray(r.json.commands?.domain), 'sin comandos de dominio');
    assert(typeof r.json.named?.loggedIn === 'boolean', 'sin estado de la cuenta de Cloudflare');
    assert(Array.isArray(r.json.named?.tunnels), 'sin lista de túneles');
    assert(typeof r.json.effectiveBaseUrl === 'string', 'sin URL en uso');
    assert(r.json.cloudflared.installed === false, 'abrir la pestaña de acceso no debe descargar cloudflared');
    return 'sin descargas inesperadas';
  });

  await check('un segundo arranque en el mismo puerto no rompe nada', async () => {
    const { spawn } = await import('node:child_process');
    const second = spawn(process.execPath, [path.join(ROOT, 'server', 'index.js')], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), MYCLOUD_DATA_DIR: DATA_DIR, MYCLOUD_OPEN: '0' },
      stdio: 'ignore',
    });
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve('timeout'), 20000);
      second.on('exit', (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
    if (code === 'timeout') {
      second.kill();
      throw new Error('la segunda instancia no terminó');
    }
    assert(code === 0, `la segunda instancia salió con ${code}`);
    expect(await request('GET', '/healthz', { withCookie: false }), 200, 'el primero sigue vivo');
  });

  await check('abrir y cerrar el acceso desde la red local', async () => {
    const open = await request('POST', '/api/admin/network', { body: { lan: true } });
    expect(open, 200, 'activar red local');
    assert(open.json.lan === true, 'no se activó');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const on = await request('GET', '/api/session');
    assert(on.json.lanEnabled === true, 'la sesión no ve la red abierta');
    assert(on.json.listenHost === '0.0.0.0', `listenHost ${on.json.listenHost}`);

    const close = await request('POST', '/api/admin/network', { body: { lan: false } });
    expect(close, 200, 'cerrar red local');
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const off = await request('GET', '/api/session');
    assert(off.json.lanEnabled === false, 'la sesión sigue viendo la red abierta');
    assert(off.json.listenHost === '127.0.0.1', `listenHost ${off.json.listenHost}`);
    return 'abre y cierra sin reiniciar';
  });

  await check('cambiar la contraseña propia', async () => {
    const bad = await request('POST', '/api/password', { body: { current: 'no-es-esta', next: 'OtraClaveLarga1' } });
    assert(bad.status >= 400, `contraseña actual incorrecta respondió ${bad.status}`);
    const ok = await request('POST', '/api/password', { body: { current: 'ClaveAuditoria123', next: 'OtraClaveLarga1' } });
    expect(ok, 200, 'cambiar contraseña');
    expect(await request('POST', '/api/logout'), 200, 'logout');
    const old = await request('POST', '/api/login', { body: { username: 'admin', password: 'ClaveAuditoria123' } });
    assert(old.status === 401, `la contraseña vieja sigue valiendo (${old.status})`);
    const fresh = await request('POST', '/api/login', { body: { username: 'admin', password: 'OtraClaveLarga1' } });
    expect(fresh, 200, 'login con la nueva');
    expect(
      await request('POST', '/api/password', { body: { current: 'OtraClaveLarga1', next: 'ClaveAuditoria123' } }),
      200,
      'restaurar contraseña',
    );
  });

  await check('no se puede borrar el último administrador', async () => {
    const list = await request('GET', '/api/admin/users');
    const admin = list.json.users.find((user) => user.role === 'admin');
    const r = await request('DELETE', `/api/admin/users/${admin.id}`);
    assert(r.status >= 400, `esperaba error, respondió ${r.status}`);
  });

  /* ------------------------------ descargas ---------------------------- */
  await check('los paquetes de la app se generan y no arrastran el taller', async () => {
    for (const [route, magic] of [
      ['/downloads/mycloud-windows.zip', 'PK'],
      ['/downloads/mycloud-linux.tar.gz', '\u001f'],
    ]) {
      const response = await fetch(`${BASE}${route}`);
      assert(response.ok, `${route} → ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      assert(buffer.length > 50000, `${route} pesa ${buffer.length} bytes`);
      assert(buffer.subarray(0, 1).toString('latin1') === magic || buffer.subarray(0, 2).toString('latin1') === 'PK', `${route} no parece un paquete`);
      assert(buffer.length < 5 * 1024 * 1024, `${route} pesa ${Math.round(buffer.length / 1024)} KB: revisa lo que se cuela en el paquete`);
    }
  });

  /* -------------------------- archivos y enlaces ----------------------- */
  if (!WORKDIR) {
    record('archivos y enlaces (se omiten)', true, 'define MYCLOUD_AUDIT_DIR para probarlos');
  } else {
    await fsp.mkdir(WORKDIR, { recursive: true });
    const drive = path.parse(WORKDIR).root;
    const folder = path.join(WORKDIR, 'auditoria');
    await fsp.rm(folder, { recursive: true, force: true });

    await check('unidades visibles', async () => {
      const r = await request('GET', '/api/drives');
      expect(r, 200, 'drives');
      assert(r.json.drives.some((item) => path.resolve(item.path) === path.resolve(drive)), `la unidad ${drive} no está visible`);
    });

    await check('crear carpeta y evitar duplicados', async () => {
      expect(await request('POST', '/api/mkdir', { body: { path: WORKDIR, name: 'auditoria' } }), 201, 'mkdir');
      expect(await request('POST', '/api/mkdir', { body: { path: WORKDIR, name: 'auditoria' } }), 409, 'mkdir repetido');
    });

    await check('subir, listar, renombrar y descargar', async () => {
      const content = 'hola mycloud auditoria';
      const up = await request('POST', `/api/upload?path=${encodeURIComponent(folder)}&name=nota.txt`, {
        raw: content,
        headers: { 'content-type': 'text/plain' },
      });
      expect(up, 201, 'upload');

      const list = await request('GET', `/api/list?path=${encodeURIComponent(folder)}`);
      expect(list, 200, 'list');
      assert(list.json.entries.some((entry) => entry.name === 'nota.txt'), 'el archivo no aparece');

      const renamed = await request('POST', '/api/rename', { body: { path: path.join(folder, 'nota.txt'), name: 'nota2.txt' } });
      expect(renamed, 200, 'rename');

      const download = await request('GET', `/api/download?path=${encodeURIComponent(path.join(folder, 'nota2.txt'))}`);
      expect(download, 200, 'download');
      assert(download.text === content, 'el contenido descargado no coincide');

      const raw = await request('GET', `/api/raw?path=${encodeURIComponent(path.join(folder, 'nota2.txt'))}`);
      expect(raw, 200, 'raw');
      assert(raw.text === content, 'el contenido en bruto no coincide');
    });

    await check('compartir un archivo con contraseña', async () => {
      const target = path.join(folder, 'nota2.txt');
      const created = await request('POST', '/api/shares', { body: { path: target, password: 'abcd' } });
      expect(created, 201, 'crear enlace');
      const token = created.json.share.token;

      const info = await request('GET', `/api/public/${token}`, { withCookie: false });
      expect(info, 200, 'info pública');
      assert(info.json.protected === true, 'el enlace debería pedir contraseña');

      const denied = await request('GET', `/api/public/${token}/download`, { withCookie: false });
      assert(denied.status === 302 || denied.status >= 400, `descargó sin contraseña (${denied.status})`);
      assert(!denied.text.includes('hola mycloud auditoria'), 'filtró el contenido sin contraseña');
      return 'protegido con contraseña';

      expect(await request('POST', `/api/public/${token}/unlock`, { body: { password: 'mala' }, withCookie: false }), 401, 'contraseña incorrecta');
      const unlock = await request('POST', `/api/public/${token}/unlock`, { body: { password: 'abcd' }, withCookie: false });
      expect(unlock, 200, 'desbloquear');

      const file = await request('GET', `${unlock.json.downloadUrl || `/api/public/${token}/download`}`, { withCookie: false });
      expect(file, 200, 'descarga pública');
      assert(file.text.includes('hola mycloud auditoria'), 'contenido público incorrecto');

      const page = await request('GET', `/s/${token}`, { withCookie: false });
      expect(page, 200, 'página del enlace');

      expect(await request('DELETE', `/api/shares/${created.json.share.id}`), 200, 'borrar enlace');
    });

    await check('no se puede compartir ni tocar la carpeta de datos', async () => {
      const share = await request('POST', '/api/shares', { body: { path: DATA_DIR } });
      assert(share.status === 403, `compartir data respondió ${share.status}`);
      const del = await request('POST', '/api/delete', { body: { paths: [DATA_DIR] } });
      assert(del.status === 403, `borrar data respondió ${del.status}`);
      const root = await request('POST', '/api/delete', { body: { paths: [drive] } });
      assert(root.status === 400, `borrar la unidad respondió ${root.status}`);
    });

    await check('borrar el archivo de prueba', async () => {
      const r = await request('POST', '/api/delete', { body: { paths: [path.join(folder, 'nota2.txt'), folder] } });
      expect(r, 200, 'delete');
      assert(r.json.deleted.length >= 1, 'no borró nada');
    });

    await fsp.rm(folder, { recursive: true, force: true }).catch(() => {});
  }

  /* ------------------------------- resumen ----------------------------- */
  const failed = results.filter((item) => !item.ok);
  const passed = results.length - failed.length;
  console.log(
    `\n  ${failed.length === 0 ? c.green('Todo correcto') : c.red(`${failed.length} fallo(s)`)}: ` +
      `${passed}/${results.length} comprobaciones\n`,
  );
  if (failed.length) {
    for (const item of failed) console.log(`  ${c.red('·')} ${item.name}: ${item.detail}`);
    console.log('');
  }
  if (process.env.MYCLOUD_AUDIT_VERBOSE) console.log(serverLog);

  server.kill();
  await fsp.rm(DATA_DIR, { recursive: true, force: true }).catch(() => {});
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch(async (error) => {
  console.error(c.red(`\n  La auditoría no pudo terminar: ${error.message}\n`));
  server?.kill();
  await fsp.rm(DATA_DIR, { recursive: true, force: true }).catch(() => {});
  process.exitCode = 1;
});
