import { installErrorReporter } from './reporter.js';

installErrorReporter();

/* MyCloud — página pública de un enlace compartido */

// Mismo tema que el panel; oscuro si no hay preferencia guardada.
try {
  if (localStorage.getItem('mycloud-theme') === 'light') document.documentElement.dataset.theme = 'light';
} catch {
  /* sin almacenamiento */
}

const card = document.getElementById('share-card');
const token = location.pathname.split('/')[2] || '';
const base = `/api/public/${encodeURIComponent(token)}`;

const KIND_ICON = {
  folder: 'folder',
  image: 'image',
  video: 'video',
  audio: 'audio',
  pdf: 'pdf',
  archive: 'archive',
  document: 'document',
  code: 'code',
  file: 'file',
  drive: 'drive',
};

const SYMBOLS = {
  folder: '<path d="M3 6.8c0-1 .8-1.8 1.8-1.8h4l2 2.2h8.4c1 0 1.8.8 1.8 1.8v9.2c0 1-.8 1.8-1.8 1.8H4.8c-1 0-1.8-.8-1.8-1.8V6.8Z" fill="currentColor"/>',
  file: '<path d="M6 3.6h7.2L18 8.4v12H6v-16.8Z" fill="currentColor" opacity=".28"/><path d="M13.2 3.6 18 8.4h-4.8V3.6Z" fill="currentColor"/>',
  image: '<rect x="3.6" y="5" width="16.8" height="14" rx="2.4" fill="currentColor" opacity=".25"/><circle cx="9" cy="10.2" r="1.8" fill="currentColor"/><path d="m4.8 17.4 4.6-4.4 3.3 3.1 1.7-1.6 4.8 4.1H4.8Z" fill="currentColor"/>',
  video: '<rect x="3.4" y="5.4" width="17.2" height="13.2" rx="2.6" fill="currentColor" opacity=".25"/><path d="M10.2 9.4v5.2l4.4-2.6-4.4-2.6Z" fill="currentColor"/>',
  audio: '<path d="M14.6 4.6v9.9a3 3 0 1 1-2-2.8V6.9l-4.4 1v8a3 3 0 1 1-2-2.8V6.2l8.4-1.6Z" fill="currentColor"/>',
  pdf: '<path d="M6 3.6h7.2L18 8.4v12H6v-16.8Z" fill="currentColor" opacity=".2"/><path d="M13.2 3.6 18 8.4h-4.8V3.6Z" fill="currentColor"/>',
  archive: '<rect x="4.4" y="4.4" width="15.2" height="15.2" rx="2.4" fill="currentColor" opacity=".22"/><path d="M10.6 4.4h2.8v3h-2.8zM12.4 8.4h1.4v2h-1.4zM10.2 10.6h2v2h-2zM12 13h1.6v2H12zM11 16.2h2.2v2H11z" fill="currentColor"/>',
  document: '<path d="M6 3.6h7.2L18 8.4v12H6v-16.8Z" fill="currentColor" opacity=".18"/><path d="M8.4 11.4h7.2v1.3H8.4zM8.4 14.2h7.2v1.3H8.4zM8.4 16.9h4.8v1.3H8.4z" fill="currentColor"/><path d="M13.2 3.6 18 8.4h-4.8V3.6Z" fill="currentColor"/>',
  code: '<path d="M6 3.6h7.2L18 8.4v12H6v-16.8Z" fill="currentColor" opacity=".18"/><path d="m10.6 12-1.9 2 1.9 2-.9.9-2.9-2.9 2.9-2.9.9.9Zm2.8 0 .9-.9 2.9 2.9-2.9 2.9-.9-.9 1.9-2-1.9-2Z" fill="currentColor"/>',
  lock: '<path d="M12 3.4a3.6 3.6 0 0 1 3.6 3.6v2h1.2A1.6 1.6 0 0 1 18.4 10.6v8.2a1.6 1.6 0 0 1-1.6 1.6H7.2a1.6 1.6 0 0 1-1.6-1.6v-8.2A1.6 1.6 0 0 1 7.2 9h1.2V7A3.6 3.6 0 0 1 12 3.4Zm0 1.8A1.8 1.8 0 0 0 10.2 7v2h3.6V7A1.8 1.8 0 0 0 12 5.2Z" fill="currentColor"/>',
};

function glyph(name) {
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${SYMBOLS[name] || SYMBOLS.file}</svg>`;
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

function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  const decimals = value >= 100 || index === 0 ? 0 : 1;
  return `${value.toFixed(decimals)} ${units[index]}`;
}

const dateFormatter = new Intl.DateTimeFormat('es', { day: '2-digit', month: 'long', year: 'numeric' });

function message(title, text, iconName = 'file') {
  card.innerHTML = '';
  card.append(
    el('div', { class: 'boot', style: 'padding:22px 0 8px' }, el('div', { class: 'empty-icon', html: glyph(iconName) })),
    el('h2', { text: title, style: 'text-align:center' }),
    el('p', { text, style: 'text-align:center' }),
  );
}

function fileInfo(share) {
  const wrap = el('div', { class: 'share-file' });
  wrap.append(el('span', { class: `file-icon kind-${share.kind}`, html: glyph(KIND_ICON[share.kind] || 'file') }));
  const info = el('div', {});
  info.append(el('div', { class: 'share-file-name', text: share.name }));
  const details = [];
  details.push(share.isDir ? 'Carpeta compartida' : 'Archivo compartido');
  if (!share.isDir && share.size != null) details.push(formatBytes(share.size));
  if (share.expiresAt) details.push(`Disponible hasta ${dateFormatter.format(new Date(share.expiresAt))}`);
  info.append(el('div', { class: 'share-file-meta', text: details.join(' · ') }));
  wrap.append(info);
  return wrap;
}

async function fetchInfo() {
  const response = await fetch(base, { credentials: 'same-origin' });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

function renderLocked(share, refresh) {
  card.innerHTML = '';
  card.append(el('h2', { text: 'Enlace protegido' }));
  card.append(el('p', { text: 'Introduce la contraseña que te compartieron para ver el contenido.' }));
  card.append(fileInfo(share));

  const password = el('input', {
    type: 'password',
    placeholder: 'Contraseña del enlace',
    autocomplete: 'off',
    required: true,
  });
  const error = el('p', { class: 'auth-error', hidden: true });
  const submit = el('button', { class: 'btn primary', type: 'submit', text: 'Desbloquear' });

  const form = el('form', { class: 'share-lock', style: 'margin-top:16px' }, el('label', {}, 'Contraseña', password), error, submit);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    submit.disabled = true;
    submit.textContent = 'Comprobando…';
    try {
      const response = await fetch(`${base}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ password: password.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'No se pudo desbloquear');
      await refresh();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      submit.disabled = false;
      submit.textContent = 'Desbloquear';
      password.select();
    }
  });

  card.append(form);
  setTimeout(() => password.focus(), 50);
}

function renderFile(share) {
  card.innerHTML = '';
  card.append(el('h2', { text: 'Todo listo para descargar' }));
  card.append(el('p', { text: 'Pulsa el botón para guardar el archivo en tu equipo.' }));
  card.append(fileInfo(share));

  const actions = el('div', { class: 'share-actions-big' });
  actions.append(
    el('a', {
      class: 'btn primary',
      href: share.downloadUrl,
      download: '',
      html: `${glyph('file')} Descargar ${share.size != null ? `(${formatBytes(share.size)})` : ''}`,
    }),
  );
  card.append(actions);
  card.append(el('p', { class: 'file-sub', style: 'margin-top:14px', text: 'Enlace generado con MyCloud.' }));
}

async function renderFolder(share, rel = '') {
  card.innerHTML = '';
  card.append(el('h2', { text: share.name }));
  card.append(el('p', { text: 'Carpeta compartida. Puedes descargar cualquier archivo de la lista.' }));

  const crumbsBox = el('div', { class: 'share-crumbs' });
  const listing = el('div', { class: 'share-listing' });
  card.append(crumbsBox, listing);

  let data;
  try {
    const response = await fetch(`${base}/list?path=${encodeURIComponent(rel)}`, { credentials: 'same-origin' });
    data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo abrir la carpeta');
  } catch (err) {
    listing.append(el('div', { class: 'boot', text: err.message }));
    return;
  }

  crumbsBox.innerHTML = '';
  (data.breadcrumbs || []).forEach((crumb, index) => {
    if (index > 0) crumbsBox.append(el('span', { class: 'file-sub', text: '/' }));
    const btn = el('button', { type: 'button', text: crumb.name });
    btn.addEventListener('click', () => renderFolder(share, crumb.rel));
    crumbsBox.append(btn);
  });

  const table = el('table', {});
  const tbody = el('tbody', {});
  for (const entry of data.entries) {
    const tr = el('tr', {});
    const nameCell = el('td', {});
    const nameWrap = el('div', { class: 'name-cell' });
    nameWrap.append(el('span', { class: `file-icon kind-${entry.kind}`, html: glyph(KIND_ICON[entry.kind] || 'file') }));
    if (entry.isDir) {
      const btn = el('button', { class: 'file-name', type: 'button', text: entry.name });
      btn.addEventListener('click', () => renderFolder(share, entry.rel));
      nameWrap.append(btn);
    } else {
      nameWrap.append(
        el('a', {
          class: 'file-name',
          href: `/api/public/${encodeURIComponent(token)}/download?path=${encodeURIComponent(entry.rel)}`,
          text: entry.name,
        }),
      );
    }
    nameCell.append(nameWrap);
    const sizeCell = el('td', { class: 'size-cell', text: entry.isDir ? '' : formatBytes(entry.size) });
    tr.append(nameCell, sizeCell);
    tbody.append(tr);
  }
  table.append(tbody);
  listing.append(table);

  if (!data.entries.length) {
    listing.append(el('div', { class: 'boot', text: 'Esta carpeta está vacía.' }));
  }
}

async function main() {
  const refresh = async () => {
    let info;
    try {
      info = await fetchInfo();
    } catch {
      message('Sin conexión', 'No se pudo contactar con el servidor de MyCloud. Revisa tu conexión e inténtalo de nuevo.', 'lock');
      return;
    }
    const { ok, data } = info;
    if (!ok) {
      message('Enlace no disponible', data.error || 'Este enlace no existe o fue eliminado.', 'lock');
      return;
    }
    if (data.missing) {
      message('Contenido no disponible', 'El archivo original ya no está en el disco.', 'file');
      return;
    }
    if (data.expired) {
      message('Enlace caducado', 'Este enlace superó su fecha de caducidad.', 'lock');
      return;
    }
    if (data.exhausted) {
      message('Límite alcanzado', 'Este enlace alcanzó el número máximo de descargas.', 'lock');
      return;
    }
    if (data.protected && !data.unlocked) {
      renderLocked(data, refresh);
      return;
    }
    if (data.isDir) {
      await renderFolder(data, '');
      return;
    }
    renderFile(data);
  };
  await refresh();
}

main();
