import { installErrorReporter } from './reporter.js';

installErrorReporter();

/* MyCloud — acceso y configuración inicial */

const card = document.getElementById('auth-card');
const hostLabel = document.getElementById('auth-host');
if (hostLabel) hostLabel.textContent = location.host;

function applyTheme(value) {
  document.documentElement.dataset.theme = value === 'light' ? 'light' : 'dark';
}

function preferredTheme(sessionTheme) {
  try {
    const stored = localStorage.getItem('mycloud-theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* sin almacenamiento */
  }
  return sessionTheme === 'light' ? 'light' : 'dark';
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function errorBox() {
  return el('p', { class: 'auth-error', hidden: true });
}

function icon(name) {
  return `<svg class="ico" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}


async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const helper = el('textarea', { value: text });
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.append(helper);
    helper.select();
    try {
      document.execCommand('copy');
    } catch {
      /* sin portapapeles */
    }
    helper.remove();
  }
}

function showError(box, message) {
  box.textContent = message;
  box.hidden = false;
}

function renderLogin() {
  card.innerHTML = '';
  const title = el('h2', { text: 'Iniciar sesión' });
  const subtitle = el('p', { text: 'Entra con el usuario y la contraseña que te hayan dado.' });
  const username = el('input', {
    type: 'text',
    name: 'username',
    autocomplete: 'username',
    placeholder: 'usuario',
    autocapitalize: 'none',
    spellcheck: false,
    required: true,
  });
  const password = el('input', {
    type: 'password',
    name: 'password',
    autocomplete: 'current-password',
    placeholder: 'Contraseña',
    required: true,
  });
  const error = errorBox();
  const submit = el('button', { class: 'btn primary', type: 'submit', text: 'Entrar' });

  const form = el(
    'form',
    { class: 'stack' },
    el('label', {}, 'Usuario', username),
    el('label', {}, 'Contraseña', password),
    error,
    submit,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    submit.disabled = true;
    submit.textContent = 'Entrando…';
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: username.value.trim(), password: password.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'No se pudo iniciar sesión');
      location.replace('/');
    } catch (err) {
      showError(error, err.message);
      password.select();
      submit.disabled = false;
      submit.textContent = 'Entrar';
    }
  });

  card.append(title, subtitle, form);
  setTimeout(() => username.focus(), 40);
}

function renderSetup() {
  card.innerHTML = '';
  const title = el('h2', { text: 'Crea tu administrador' });
  const subtitle = el('p', {
    text: 'Es la primera vez que abres MyCloud. Este usuario administrador protege el acceso a todas las unidades.',
  });

  const username = el('input', {
    type: 'text',
    name: 'username',
    autocomplete: 'username',
    value: 'admin',
    placeholder: 'usuario',
    autocapitalize: 'none',
    spellcheck: false,
    minLength: 3,
    required: true,
  });
  const password = el('input', {
    type: 'password',
    autocomplete: 'new-password',
    placeholder: 'Mínimo 8 caracteres',
    minLength: 8,
    required: true,
  });
  const repeat = el('input', {
    type: 'password',
    autocomplete: 'new-password',
    placeholder: 'Repite la contraseña',
    minLength: 8,
    required: true,
  });
  const error = errorBox();
  const submit = el('button', { class: 'btn primary', type: 'submit', text: 'Crear administrador y entrar' });

  const form = el(
    'form',
    { class: 'stack' },
    el('label', {}, 'Usuario', username),
    el('label', {}, 'Contraseña', password),
    el('label', {}, 'Repetir contraseña', repeat),
    error,
    submit,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    if (username.value.trim().length < 3) {
      showError(error, 'El usuario debe tener al menos 3 caracteres');
      return;
    }
    if (password.value.length < 8) {
      showError(error, 'La contraseña debe tener al menos 8 caracteres');
      return;
    }
    if (password.value !== repeat.value) {
      showError(error, 'Las contraseñas no coinciden');
      return;
    }
    submit.disabled = true;
    submit.textContent = 'Creando…';
    try {
      const response = await fetch('/api/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: username.value.trim(), password: password.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'No se pudo configurar');
      // El usuario ya existe y la sesión está abierta: segundo paso, el acceso.
      renderAccessStep({ ...(data.setup || {}), access: data.access || null });
    } catch (err) {
      showError(error, err.message);
      submit.disabled = false;
      submit.textContent = 'Crear administrador y entrar';
    }
  });

  card.append(title, subtitle, form);
  setTimeout(() => {
    username.focus();
    username.select();
  }, 40);
}

function renderAccessStep(context) {
  card.innerHTML = '';
  const title = el('h2', { text: '¿Cómo vas a entrar?' });
  const subtitle = el('p', {
    text: 'Último paso: elige si MyCloud se queda solo en tu equipo o lo publicas en internet con Cloudflare.',
  });

  const mode = el('select', { class: 'select-sm' });
  mode.append(el('option', { value: 'local', text: 'Solo en este equipo o red local' }));
  mode.append(el('option', { value: 'quick', text: 'Túnel rápido de Cloudflare (URL temporal)' }));
  mode.append(el('option', { value: 'domain', text: 'Mi dominio con Cloudflare' }));

  const publicInput = el('input', { type: 'url', placeholder: 'https://cloud.tudominio.com' });
  const domainInput = el('input', { type: 'text', placeholder: 'cloud.tudominio.com' });
  const publicField = el('label', { class: 'field' }, el('span', { text: 'URL pública' }), publicInput);
  const domainField = el('label', { class: 'field' }, el('span', { text: 'Tu dominio' }), domainInput);

  const commandRow = (label, command) => {
    const code = el('code', { class: 'cmd', text: command });
    const copy = el('button', { class: 'btn sm', type: 'button', text: 'Copiar' });
    copy.addEventListener('click', () => copyText(command));
    return el('div', { class: 'cmd-item' }, el('span', { class: 'cmd-label', text: label }), el('div', { class: 'cmd-row' }, code, copy));
  };

  // Túnel rápido automático: la app instala cloudflared y arranca el túnel.
  const tunnelStatus = el('p', { class: 'file-sub', text: '' });
  const autoBtn = el('button', { class: 'btn primary', type: 'button', text: 'Instalar y arrancar túnel' });
  const manual = el('details', { class: 'manual' });
  manual.append(el('summary', { text: 'Prefiero hacerlo a mano' }));
  manual.append(
    context.cloudflared?.installed ? el('div') : commandRow('Instalar cloudflared', context.commands.install),
    commandRow('Levantar el túnel', context.commands.quick),
  );

  autoBtn.addEventListener('click', async () => {
    autoBtn.disabled = true;
    tunnelStatus.textContent = 'Comprobando cloudflared…';
    try {
      let cloudflared = await getJson('/api/admin/cloudflared');
      if (!cloudflared.installed) {
        await postJson('/api/admin/cloudflared/install', {});
        for (let attempt = 0; attempt < 240; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          cloudflared = await getJson('/api/admin/cloudflared');
          const pct = Math.round((cloudflared.install?.progress || 0) * 100);
          if (cloudflared.installed) break;
          if (cloudflared.install?.status === 'error') throw new Error(cloudflared.install.error);
          tunnelStatus.textContent =
            cloudflared.install?.status === 'downloading'
              ? `Descargando cloudflared… ${pct}%`
              : 'Instalando cloudflared…';
        }
      }
      if (!cloudflared.installed) throw new Error('cloudflared no ha quedado instalado');
      tunnelStatus.textContent = 'Arrancando el túnel… (unos segundos)';
      const started = await postJson('/api/admin/tunnel/start', {});
      const url = started.publicUrl || started.url || '';
      if (url) publicInput.value = url;
      tunnelStatus.textContent = url ? `Túnel activo: ${url}` : 'Túnel arrancado';
      if (url) test.click();
    } catch (err) {
      tunnelStatus.textContent = err.message;
      tunnelStatus.className = 'file-sub access-error';
    } finally {
      autoBtn.disabled = false;
    }
  });

  // Dominio propio: la app crea el túnel y lo deja conectado.
  const namedInfo = context.access?.named || context.named || {};
  const namedStatus = el('p', {
    class: 'file-sub',
    text: namedInfo.running
      ? `Túnel conectado: ${namedInfo.url}`
      : namedInfo.loggedIn
        ? 'Cuenta de Cloudflare autorizada · túnel detenido'
        : 'Falta autorizar tu cuenta de Cloudflare (solo la primera vez)',
  });
  const loginBtn = el('button', { class: 'btn', type: 'button', text: 'Iniciar sesión en Cloudflare' });
  loginBtn.hidden = Boolean(namedInfo.loggedIn);
  const connectBtn = el('button', { class: 'btn primary', type: 'button', text: 'Conectar mi dominio' });
  connectBtn.hidden = !namedInfo.loggedIn;

  loginBtn.addEventListener('click', async () => {
    loginBtn.disabled = true;
    namedStatus.className = 'file-sub';
    namedStatus.textContent = 'Abriendo la autorización de Cloudflare…';
    try {
      const started = await postJson('/api/admin/tunnel/login', {});
      if (started.login?.url) window.open(started.login.url, '_blank', 'noopener');
      namedStatus.textContent = 'Autoriza MyCloud en Cloudflare en el navegador. Esperando…';
      for (let attempt = 0; attempt < 60; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const access = await getJson('/api/admin/access');
        if (access.named?.loggedIn) {
          namedStatus.textContent = 'Cuenta autorizada. Ya puedes conectar el dominio.';
          loginBtn.hidden = true;
          connectBtn.hidden = false;
          loginBtn.disabled = false;
          return;
        }
      }
      namedStatus.textContent = 'No se completó la autorización. Vuelve a intentarlo.';
    } catch (err) {
      namedStatus.textContent = err.message;
      namedStatus.className = 'file-sub access-error';
    } finally {
      loginBtn.disabled = false;
    }
  });

  connectBtn.addEventListener('click', async () => {
    connectBtn.disabled = true;
    namedStatus.className = 'file-sub';
    namedStatus.textContent = 'Conectando el túnel con tu dominio…';
    try {
      const hostname = (domainInput.value.trim() || publicInput.value.trim())
        .replace(/^https?:\/\//i, '')
        .replace(/\/.*$/, '');
      if (!hostname) throw new Error('Escribe tu dominio primero');
      const state = await postJson('/api/admin/tunnel/connect', { hostname });
      const url = state.url || `https://${hostname}`;
      publicInput.value = url;
      namedStatus.textContent = `Túnel conectado: ${url}`;
      test.click();
    } catch (err) {
      namedStatus.textContent = err.message;
      namedStatus.className = 'file-sub access-error';
    } finally {
      connectBtn.disabled = false;
    }
  });

  const namedHelp = el(
    'div',
    { class: 'access-help' },
    el('p', {
      class: 'muted',
      text: 'MyCloud crea el túnel en tu cuenta, apunta el dominio y lo deja conectado. Si ves el error 1033 de Cloudflare es que el túnel no está conectado: se arregla con estos botones.',
    }),
    el('div', { class: 'access-actions' }, loginBtn, connectBtn, namedStatus),
  );

  const domainHelp = el('div', { class: 'access-help' });
  if (!context.cloudflared?.installed) domainHelp.append(commandRow('Instalar cloudflared', context.commands.install));
  ['Iniciar sesión en Cloudflare', 'Crear el túnel', 'Apuntar tu dominio', 'Arrancar el túnel'].forEach((label, index) => {
    const command = context.commands.domain[index];
    if (command) domainHelp.append(commandRow(label, command));
  });

  const result = el('p', { class: 'file-sub', text: '' });
  const error = el('p', { class: 'auth-error', hidden: true });
  const test = el('button', { class: 'btn sm', type: 'button', text: 'Probar URL' });
  test.addEventListener('click', async () => {
    test.disabled = true;
    result.textContent = 'Comprobando…';
    result.className = 'file-sub';
    try {
      // Los dominios .trycloudflare.com tardan unos segundos en resolver.
      let outcome = null;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        outcome = await postJson('/api/admin/access/test', { publicUrl: publicInput.value.trim() });
        if (outcome.ok) break;
        result.textContent = `Esperando al túnel… (${attempt + 1}/10)`;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      result.textContent = outcome?.ok
        ? `Responde correctamente (${outcome.ms} ms)`
        : outcome?.hint || `Todavía no responde: ${outcome?.error || `HTTP ${outcome?.status ?? 0}`}`;
      result.className = outcome?.ok ? 'file-sub access-ok' : 'file-sub access-error';
    } catch (err) {
      result.textContent = err.message;
      result.className = 'file-sub access-error';
    } finally {
      test.disabled = false;
    }
  });

  const box = el('div', { class: 'stack' }, el('label', { class: 'field' }, el('span', { text: 'Tipo de acceso' }), mode));
  const sync = () => {
    box.querySelectorAll('.access-mode-block').forEach((node) => node.remove());
    const block = el('div', { class: 'access-mode-block stack' });
    if (mode.value === 'quick') {
      block.append(
        el('p', { class: 'muted', text: 'MyCloud descarga cloudflared y arranca el túnel: solo tienes que pulsar el botón.' }),
        el('div', { class: 'access-actions' }, autoBtn, tunnelStatus),
        manual,
        publicField,
        el('div', { class: 'access-actions' }, test, result),
      );
    } else if (mode.value === 'domain') {
      block.append(domainField, publicField, namedHelp, domainHelp, el('div', { class: 'access-actions' }, test, result));
    } else {
      block.append(
        el('p', { class: 'muted', text: 'Podrás cambiarlo cuando quieras en Administración → Acceso. Los enlaces usarán la dirección desde la que entres.' }),
      );
    }
    box.append(block);
  };
  mode.addEventListener('change', sync);
  sync();

  domainInput.addEventListener('blur', () => {
    const domain = domainInput.value.trim().replace(/^https?:\/\//, '');
    if (domain && !publicInput.value.trim()) publicInput.value = `https://${domain}`;
  });

  const finish = el('button', { class: 'btn primary', type: 'button', text: 'Terminar y entrar' });
  finish.addEventListener('click', async () => {
    finish.disabled = true;
    error.hidden = true;
    try {
      await postJson('/api/admin/access', {
        mode: mode.value,
        publicUrl: publicInput.value.trim(),
        domain: domainInput.value.trim(),
      });
      location.replace('/');
    } catch (err) {
      showError(error, err.message);
      finish.disabled = false;
    }
  });
  const skip = el('button', { class: 'btn', type: 'button', text: 'Saltar por ahora' });
  skip.addEventListener('click', () => location.replace('/'));

  card.append(title, subtitle, box, error, el('div', { class: 'auth-actions' }, skip, finish));
}

async function postJson(pathname, body) {
  const method = pathname.endsWith('/access') ? 'PUT' : 'POST';
  const response = await fetch(pathname, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(body || {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
  return data;
}

async function getJson(pathname) {
  const response = await fetch(pathname, { credentials: 'same-origin', headers: { accept: 'application/json' } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
  return data;
}

async function main() {
  let session;
  try {
    session = await fetch('/api/session', { credentials: 'same-origin' }).then((response) => response.json());
  } catch {
    card.innerHTML = '<p class="auth-error">No se pudo conectar con el servidor de MyCloud.</p>';
    return;
  }

  applyTheme(preferredTheme(session.theme));

  if (session.authenticated) {
    location.replace('/');
    return;
  }
  if (!session.configured) {
    renderSetup();
    return;
  }
  renderLogin();
}

main();
