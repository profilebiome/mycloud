/* MyCloud — acceso y configuración inicial */

const card = document.getElementById('auth-card');
const hostLabel = document.getElementById('auth-host');
if (hostLabel) hostLabel.textContent = location.host;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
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

function showError(box, message) {
  box.textContent = message;
  box.hidden = false;
}

function renderLogin() {
  card.innerHTML = '';
  const title = el('h2', { text: 'Iniciar sesión' });
  const subtitle = el('p', { text: 'Introduce la contraseña de administrador para acceder a tus discos.' });
  // Campo de usuario oculto: ayuda a los gestores de contraseñas a asociar la
  // entrada y silencia el aviso de accesibilidad del navegador.
  const username = el('input', {
    type: 'text',
    name: 'username',
    value: 'admin',
    autocomplete: 'username',
    hidden: true,
    readonly: true,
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

  const form = el('form', { class: 'stack' }, username, el('label', {}, 'Contraseña', password), error, submit);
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
        body: JSON.stringify({ password: password.value }),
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
  setTimeout(() => password.focus(), 40);
}

function renderSetup() {
  card.innerHTML = '';
  const title = el('h2', { text: 'Crea tu contraseña' });
  const subtitle = el('p', {
    text: 'Es la primera vez que abres MyCloud. Esta contraseña protege el acceso a todos los archivos de tu equipo, así que guárdala en un lugar seguro.',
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
  const username = el('input', {
    type: 'text',
    name: 'username',
    value: 'admin',
    autocomplete: 'username',
    hidden: true,
    readonly: true,
  });
  const error = errorBox();
  const submit = el('button', { class: 'btn primary', type: 'submit', text: 'Crear contraseña y entrar' });

  const form = el(
    'form',
    { class: 'stack' },
    username,
    el('label', {}, 'Contraseña', password),
    el('label', {}, 'Repetir contraseña', repeat),
    error,
    submit,
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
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
        body: JSON.stringify({ password: password.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'No se pudo configurar');
      location.replace('/');
    } catch (err) {
      showError(error, err.message);
      submit.disabled = false;
      submit.textContent = 'Crear contraseña y entrar';
    }
  });

  card.append(title, subtitle, form);
  setTimeout(() => password.focus(), 40);
}

async function main() {
  let session;
  try {
    session = await fetch('/api/session', { credentials: 'same-origin' }).then((response) => response.json());
  } catch {
    card.innerHTML = '<p class="auth-error">No se pudo conectar con el servidor de MyCloud.</p>';
    return;
  }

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
