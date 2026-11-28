/* MyCloud — cliente del panel de archivos */

import { installErrorReporter } from './reporter.js';

installErrorReporter();

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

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

const state = {
  session: null,
  user: null,
  permissions: [],
  view: 'files',
  path: '',
  parent: null,
  entries: [],
  drives: [],
  shares: [],
  hostname: '',
  platform: '',
  platformLabel: '',
  theme: 'dark',
  sort: { key: 'name', dir: 1 },
  filter: '',
  loading: false,
  admin: { tab: 'users', users: [], drives: [], status: null },
};

function can(permission) {
  return state.permissions.includes(permission);
}

const ROLE_LABEL = { admin: 'Administrador', moderador: 'Moderador', invitado: 'Invitado' };
const KIND_LABEL = { fijo: 'Fijo', temporal: 'Temporal' };

function initials(text) {
  const clean = String(text || '?').trim();
  return clean.slice(0, 2).toUpperCase();
}

/* --------------------------------- utils ---------------------------------- */

function icon(name) {
  return `<svg class="ico" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'style') node.style.cssText = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key in node && key !== 'list') node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

function formatBytes(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return '—';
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

const dateFormatter = new Intl.DateTimeFormat('es', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatDate(ms) {
  if (!ms) return '—';
  try {
    return dateFormatter.format(new Date(ms));
  } catch {
    return '—';
  }
}

function toast(message, tone = '') {
  const node = el('div', { class: `toast ${tone}`.trim(), text: message });
  $('#toasts').append(node);
  setTimeout(() => node.remove(), 4200);
}

async function api(pathname, { method = 'GET', body } = {}) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await fetch(pathname, init);
  if (response.status === 401) {
    location.replace('/login.html');
    throw new Error('Sesión caducada');
  }
  let data = {};
  try {
    data = await response.json();
  } catch {
    /* respuesta sin cuerpo JSON */
  }
  if (!response.ok) throw new Error(data.error || `Error ${response.status}`);
  return data;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copiado al portapapeles', 'ok');
  } catch {
    const helper = el('textarea', { value: text });
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.append(helper);
    helper.select();
    document.execCommand('copy');
    helper.remove();
    toast('Copiado al portapapeles', 'ok');
  }
}

/* -------------------------------- modales --------------------------------- */

let escapeHandler = null;

function closeModal() {
  const layer = $('#modal-layer');
  layer.hidden = true;
  layer.innerHTML = '';
  if (escapeHandler) {
    document.removeEventListener('keydown', escapeHandler);
    escapeHandler = null;
  }
  document.body.style.overflow = '';
}

function modal({ title, subtitle, wide = false, body, actions = [] }) {
  const layer = $('#modal-layer');
  layer.innerHTML = '';
  const box = el('div', { class: `modal${wide ? ' wide' : ''}` });

  const head = el('div', { class: 'modal-head' });
  head.append(el('h3', { text: title }));
  const closeBtn = el('button', { class: 'icon-btn', title: 'Cerrar', html: icon('close') });
  closeBtn.addEventListener('click', closeModal);
  head.append(closeBtn);
  box.append(head);

  const bodyNode = el('div', { class: 'modal-body' });
  if (subtitle) bodyNode.append(el('p', { class: 'modal-sub', text: subtitle }));
  for (const child of [].concat(body || [])) if (child) bodyNode.append(child);
  box.append(bodyNode);

  const foot = el('div', { class: 'modal-foot' });
  for (const action of actions) {
    const btn = el('button', {
      class: `btn${action.primary ? ' primary' : ''}${action.danger ? ' danger' : ''}`,
      type: 'button',
      text: action.label,
    });
    btn.addEventListener('click', () => action.onClick?.(btn));
    if (action.id) btn.id = action.id;
    foot.append(btn);
  }
  box.append(foot);

  layer.append(box);
  layer.hidden = false;
  document.body.style.overflow = 'hidden';

  layer.onclick = (event) => {
    if (event.target === layer) closeModal();
  };
  escapeHandler = (event) => {
    if (event.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', escapeHandler);

  return { body: bodyNode, close: closeModal };
}

function field(labelText, input, hint) {
  const wrap = el('label', { class: 'field' });
  wrap.append(el('span', { text: labelText }));
  wrap.append(input);
  if (hint) wrap.append(el('span', { class: 'file-sub', text: hint }));
  return wrap;
}

function iconButton(name, title, onClick, extra = '') {
  const btn = el('button', { class: `icon-btn ${extra}`.trim(), title, html: icon(name), type: 'button' });
  btn.addEventListener('click', onClick);
  return btn;
}

/* ------------------------------- navegación -------------------------------- */

function navigate(target) {
  if (!target) {
    location.hash = '#/files';
  } else {
    location.hash = `#/files/${encodeURIComponent(target)}`;
  }
}

function setView(view) {
  state.view = view;
  $$('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.view === view));
  $('#view-files').hidden = view !== 'files';
  $('#view-shares').hidden = view !== 'shares';
  $('#view-settings').hidden = view !== 'settings';
  $('#view-admin').hidden = view !== 'admin';
  $('#files-actions').hidden = view !== 'files';
  $('#filter').parentElement.hidden = view !== 'files';
  $('#btn-back').hidden = view !== 'files';
  // La barra de navegación de carpetas solo tiene sentido en Archivos.
  document.querySelector('.topbar').hidden = view !== 'files';
}

function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  if (!hash || hash === 'files') {
    setView('files');
    loadFiles('');
    return;
  }
  if (hash === 'shares') {
    if (!can('shares:read')) {
      navigate('');
      return;
    }
    setView('shares');
    loadShares();
    return;
  }
  if (hash === 'admin') {
    if (!can('users:manage')) {
      navigate('');
      return;
    }
    setView('admin');
    loadAdmin();
    return;
  }
  if (hash === 'settings') {
    setView('settings');
    loadSettings();
    return;
  }
  if (hash.startsWith('files/')) {
    setView('files');
    let target = '';
    try {
      target = decodeURIComponent(hash.slice('files/'.length));
    } catch {
      target = '';
    }
    loadFiles(target);
    return;
  }
  setView('files');
  loadFiles('');
}

/* -------------------------------- discos ---------------------------------- */

async function loadDrives() {
  try {
    const data = await api('/api/drives');
    state.drives = data.drives || [];
    state.hostname = data.hostname || '';
    state.platform = data.platform || '';
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  renderSidebarDrives();
}

function renderSidebarDrives() {
  const list = $('#drive-list');
  list.innerHTML = '';
  if (!state.drives.length) {
    list.append(el('div', { class: 'file-sub', text: 'Sin unidades disponibles' }));
    return;
  }
  for (const drive of state.drives) {
    const isActive = state.path && state.path.toLowerCase().startsWith(drive.path.toLowerCase());
    const btn = el('button', { class: `drive-item${isActive ? ' active' : ''}`, type: 'button' });
    btn.append(el('span', { class: 'drive-badge', text: drive.name.replace(/[:\\/]/g, '').slice(0, 2) }));
    const meta = el('span', { class: 'drive-meta' });
    meta.append(el('span', { class: 'drive-name', text: drive.label || drive.name }));
    meta.append(
      el('span', {
        class: 'drive-free',
        text: `${drive.name} · ${drive.free != null ? `${formatBytes(drive.free)} libres` : '—'}`,
      }),
    );
    btn.append(meta);
    if (drive.external) btn.append(el('span', { class: 'drive-ext', text: 'EXT' }));
    btn.addEventListener('click', () => navigate(drive.path));
    list.append(btn);
  }
}

function updateStorage(drive) {
  const box = $('#storage');
  if (!drive || drive.total == null) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const name = state.drives.find((item) => item.path === drive.path);
  $('#storage-name').textContent = name ? name.label || name.name : drive.path;
  $('#storage-text').textContent = `${formatBytes(drive.free)} libres de ${formatBytes(drive.total)}`;
  const usedPercent = Math.max(0, Math.min(100, ((drive.total - drive.free) / drive.total) * 100));
  $('#storage-fill').style.width = `${usedPercent.toFixed(1)}%`;
}

/* -------------------------------- archivos -------------------------------- */

function syncRootActions() {
  // Sin una carpeta abierta no hay dónde crear ni subir nada.
  const hasPath = Boolean(state.path);
  for (const selector of ['#btn-new-folder', '#btn-upload']) {
    const btn = $(selector);
    btn.disabled = !hasPath;
    if (hasPath) btn.removeAttribute('title');
    else btn.title = 'Abre una unidad o carpeta primero';
  }
}

function driveEntries() {
  return state.drives.map((drive) => ({
    name: drive.label || drive.name,
    path: drive.path,
    isDir: true,
    kind: 'drive',
    size: null,
    mtime: null,
    free: drive.free,
    total: drive.total,
  }));
}

function renderRoot() {
  state.path = '';
  state.parent = null;
  state.entries = driveEntries();
  renderCrumbs([{ name: 'Este equipo', path: '' }]);
  updateStorage(null);
  renderRows();
  renderSidebarDrives();
  syncRootActions();
}

async function loadFiles(target) {
  state.path = target || '';
  state.filter = '';
  $('#filter').value = '';
  syncRootActions();

  if (state.view === 'files') {
    $('#btn-back').disabled = !state.path;
  }

  if (!state.path) {
    renderRoot();
    return;
  }

  setLoading(true);
  try {
    const data = await api(`/api/list?path=${encodeURIComponent(state.path)}`);
    state.entries = data.entries;
    state.path = data.path;
    state.parent = data.parent;
    renderCrumbs(data.breadcrumbs);
    updateStorage(data.drive);
    renderRows();
    renderSidebarDrives();
    syncRootActions();
  } catch (err) {
    toast(err.message, 'error');
    // La carpeta ya no existe o no se puede leer: volvemos al inicio en vez de
    // dejar una tabla vacía apuntando a una ruta inválida.
    renderRoot();
    if (location.hash.replace(/^#\/?/, '') !== 'files') navigate('');
  } finally {
    setLoading(false);
  }
}

function setLoading(value) {
  state.loading = value;
  $('#loading').hidden = !value;
}

function renderCrumbs(crumbs) {
  const nav = $('#crumbs');
  nav.innerHTML = '';
  crumbs.forEach((crumb, index) => {
    if (index > 0) nav.append(el('span', { class: 'crumb-sep', text: '/' }));
    const btn = el('button', {
      class: `crumb${index === 0 ? ' is-root' : ''}`,
      type: 'button',
      text: crumb.name,
      title: crumb.path || 'Este equipo',
    });
    btn.addEventListener('click', () => navigate(crumb.path));
    nav.append(btn);
  });
}

function sortedEntries() {
  const items = state.entries.slice();
  const { key, dir } = state.sort;
  const collator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });
  items.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if (key === 'size') return ((a.size || 0) - (b.size || 0)) * dir;
    if (key === 'mtime') return ((a.mtime || 0) - (b.mtime || 0)) * dir;
    return collator.compare(a.name, b.name) * dir;
  });
  return items;
}

function renderRows() {
  const tbody = $('#file-list');
  tbody.innerHTML = '';

  const term = state.filter.trim().toLowerCase();
  const entries = sortedEntries().filter((entry) => !term || entry.name.toLowerCase().includes(term));

  for (const entry of entries) {
    tbody.append(buildRow(entry));
  }

  const empty = $('#empty-state');
  if (!entries.length && !state.loading) {
    empty.hidden = false;
    if (term) {
      $('#empty-title').textContent = 'Sin resultados';
      $('#empty-text').textContent = `Ningún elemento coincide con “${state.filter}”.`;
    } else if (!state.path) {
      $('#empty-title').textContent = 'No se detectaron discos';
      $('#empty-text').textContent = 'Comprueba que el servidor se ejecuta en tu equipo.';
    } else {
      $('#empty-title').textContent = 'Esta carpeta está vacía';
      $('#empty-text').textContent = 'Arrastra archivos aquí o usa el botón "Subir archivos".';
    }
  } else {
    empty.hidden = true;
  }

  $$('.file-table thead th[data-sort]').forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.sort.key);
    th.classList.toggle('asc', state.sort.dir === 1);
  });
}

function buildRow(entry) {
  const row = el('tr', { class: 'file-row' });

  const nameCell = el('td');
  const nameWrap = el('div', { class: 'name-cell' });
  const iconWrap = el('span', { class: `file-icon kind-${entry.kind}`, html: icon(KIND_ICON[entry.kind] || 'file') });
  const nameBtn = el('button', { class: 'file-name', type: 'button', text: entry.name, title: entry.name });

  const texts = el('span', {});
  texts.append(nameBtn);
  if (entry.kind === 'drive' && entry.total) {
    texts.append(
      el('span', {
        class: 'file-sub',
        text: `${formatBytes(entry.total - (entry.free || 0))} usados de ${formatBytes(entry.total)}`,
      }),
    );
  }

  nameBtn.addEventListener('click', () => {
    if (entry.isDir) {
      navigate(entry.path);
    } else {
      window.open(`/api/raw?path=${encodeURIComponent(entry.path)}`, '_blank', 'noopener');
    }
  });

  nameWrap.append(iconWrap, texts);
  nameCell.append(nameWrap);

  const sizeCell = el('td', {
    class: 'size-cell',
    text: entry.isDir ? (entry.kind === 'drive' ? `${formatBytes(entry.free)} libres` : 'Carpeta') : formatBytes(entry.size),
  });
  const dateCell = el('td', { class: 'date-cell', text: formatDate(entry.mtime) });

  const actionsCell = el('td');
  const actions = el('div', { class: 'row-actions' });

  // Las unidades no se comparten, renombran ni eliminan desde aquí: se entra en ellas.
  if (entry.kind !== 'drive') {
    if (!entry.isDir) {
      const downloadUrl = `/api/download?path=${encodeURIComponent(entry.path)}`;
      const link = el('a', {
        class: 'icon-btn',
        href: downloadUrl,
        title: 'Descargar',
        html: icon('download'),
      });
      actions.append(link);
    }

    if (can('shares:write')) actions.append(iconButton('share', 'Compartir', () => openShareModal(entry)));
    if (can('files:write')) {
      actions.append(iconButton('edit', 'Renombrar', () => openRenameModal(entry)));
      actions.append(iconButton('trash', 'Eliminar', () => openDeleteModal(entry), 'danger'));
    }
  }

  actionsCell.append(actions);
  row.append(nameCell, sizeCell, dateCell, actionsCell);
  return row;
}

/* ------------------------------- acciones --------------------------------- */

function openNewFolderModal() {
  if (!state.path) {
    toast('Abre una unidad o carpeta para crear una carpeta dentro', 'error');
    return;
  }
  const input = el('input', { type: 'text', placeholder: 'Nombre de la carpeta', maxLength: 120 });
  const dialog = modal({
    title: 'Nueva carpeta',
    subtitle: `Se creará dentro de ${state.path}`,
    body: [field('Nombre', input)],
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: 'Crear carpeta',
        primary: true,
        onClick: async (btn) => {
          if (!input.value.trim()) {
            input.focus();
            return;
          }
          btn.disabled = true;
          try {
            await api('/api/mkdir', { method: 'POST', body: { path: state.path, name: input.value.trim() } });
            closeModal();
            toast('Carpeta creada', 'ok');
            loadFiles(state.path);
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
  setTimeout(() => input.focus(), 30);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') dialog.body.parentElement.querySelector('.modal-foot .primary')?.click();
  });
}

function openRenameModal(entry) {
  const input = el('input', { type: 'text', value: entry.name, maxLength: 120 });
  const dialog = modal({
    title: 'Renombrar',
    subtitle: entry.path,
    body: [field('Nuevo nombre', input)],
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: 'Guardar',
        primary: true,
        onClick: async (btn) => {
          if (!input.value.trim()) {
            input.focus();
            return;
          }
          btn.disabled = true;
          try {
            await api('/api/rename', { method: 'POST', body: { path: entry.path, name: input.value.trim() } });
            closeModal();
            toast('Nombre actualizado', 'ok');
            loadFiles(state.path);
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
  setTimeout(() => {
    input.focus();
    input.select();
  }, 30);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') dialog.body.parentElement.querySelector('.modal-foot .primary')?.click();
  });
}

function openDeleteModal(entry) {
  modal({
    title: `Eliminar “${entry.name}”`,
    subtitle: entry.isDir
      ? 'Se eliminará la carpeta con todo su contenido, directamente de tu disco. Esta acción no se puede deshacer.'
      : 'Se eliminará el archivo directamente de tu disco. Esta acción no se puede deshacer.',
    body: [el('div', { class: 'file-sub', text: entry.path })],
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: 'Eliminar',
        danger: true,
        onClick: async (btn) => {
          btn.disabled = true;
          try {
            await api('/api/delete', { method: 'POST', body: { paths: [entry.path] } });
            closeModal();
            toast('Elemento eliminado', 'ok');
            loadFiles(state.path);
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
}

/* -------------------------------- compartir ------------------------------- */

function shareField(labelText, input) {
  const wrap = el('div', { class: 'field' });
  wrap.append(el('span', { class: 'file-sub', text: labelText }));
  const row = el('div', { class: 'link-box' });
  row.append(input);
  const copyBtn = el('button', { class: 'btn sm', type: 'button', html: `${icon('copy')} Copiar` });
  copyBtn.addEventListener('click', () => copyText(input.value));
  row.append(copyBtn);
  wrap.append(row);
  return wrap;
}

function openShareModal(entry) {
  const password = el('input', {
    type: 'password',
    placeholder: 'Sin contraseña (opcional)',
    autocomplete: 'new-password',
  });
  const expiry = el('select', {});
  [
    ['', 'Sin caducidad'],
    ['24', '24 horas'],
    ['168', '7 días'],
    ['720', '30 días'],
  ].forEach(([value, label]) => expiry.append(el('option', { value, text: label })));
  const limit = el('input', { type: 'number', min: '1', placeholder: 'Ilimitadas' });

  const hint = el('p', {
    class: 'file-sub',
    text: 'Cualquiera con el enlace podrá ver el contenido. Si añades contraseña, se pedirá antes de descargar.',
  });

  const resultBox = el('div', {});

  const dialog = modal({
    title: `Compartir “${entry.name}”`,
    subtitle: entry.isDir ? 'Carpeta compartida con navegación de su contenido' : 'Archivo compartido',
    wide: true,
    body: [
      shareEntryInfo(entry),
      hint,
      field('Contraseña del enlace', password),
      el('div', { class: 'field-row' }, field('Caducidad', expiry), field('Límite de descargas', limit)),
      resultBox,
    ],
    actions: [
      { label: 'Cerrar', onClick: closeModal },
      {
        label: 'Crear enlace',
        primary: true,
        id: 'create-share',
        onClick: async (btn) => {
          btn.disabled = true;
          try {
            const data = await api('/api/shares', {
              method: 'POST',
              body: {
                path: entry.path,
                password: password.value || null,
                expiresInHours: expiry.value ? Number(expiry.value) : null,
                maxDownloads: limit.value ? Number(limit.value) : null,
              },
            });
            renderCreatedShare(resultBox, data.share);
            btn.textContent = 'Crear otro enlace';
            btn.disabled = false;
            state.shares = [];
            toast('Enlace creado', 'ok');
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });

  function shareEntryInfo(item) {
    return el(
      'div',
      { class: 'share-file' },
      el('span', { class: `file-icon kind-${item.kind}`, html: icon(KIND_ICON[item.kind] || 'file') }),
      el(
        'div',
        {},
        el('div', { class: 'share-file-name', text: item.name }),
        el('div', {
          class: 'share-file-meta',
          text: `${item.isDir ? 'Carpeta' : 'Archivo'} · ${item.isDir ? item.path : formatBytes(item.size)}`,
        }),
      ),
    );
  }

  password.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') dialog.body.parentElement.querySelector('#create-share')?.click();
  });
  setTimeout(() => password.focus(), 40);
}

function renderCreatedShare(container, share) {
  container.innerHTML = '';
  const box = el('div', { class: 'share-created' });

  const head = el('div', { class: 'label', html: `${icon('check')} Enlace listo` });
  box.append(head);

  box.append(shareField('Enlace para compartir', el('input', { type: 'text', value: share.url, readOnly: true })));
  box.append(
    shareField(
      'URL de descarga directa',
      el('input', { type: 'text', value: share.downloadUrl, readOnly: true }),
    ),
  );

  const notes = [];
  notes.push(share.protected ? 'Protegido con contraseña' : 'Sin contraseña');
  if (share.expiresAt) notes.push(`Caduca el ${formatDate(share.expiresAt)}`);
  if (share.maxDownloads) notes.push(`Máximo ${share.maxDownloads} descargas`);
  box.append(el('div', { class: 'file-sub', text: notes.join(' · ') }));

  const actions = el('div', { class: 'link-box' });
  const open = el('a', { class: 'btn sm', href: share.url, target: '_blank', rel: 'noopener', html: `${icon('link')} Abrir enlace` });
  const direct = el('a', {
    class: 'btn sm',
    href: share.downloadUrl,
    target: '_blank',
    rel: 'noopener',
    html: `${icon('download')} Probar descarga`,
  });
  actions.append(open, direct);
  box.append(actions);

  container.append(box);
}

/* ------------------------------ vista enlaces ----------------------------- */

async function loadShares() {
  const list = $('#shares-list');
  list.innerHTML = '';
  list.append(el('div', { class: 'boot', html: '<span class="spinner"></span>' }));
  try {
    const data = await api('/api/shares');
    state.shares = data.shares || [];
  } catch (err) {
    toast(err.message, 'error');
    state.shares = [];
  }
  renderShares();
}

function renderShares() {
  const list = $('#shares-list');
  list.innerHTML = '';

  if (!state.shares.length) {
    list.append(
      el(
        'div',
        { class: 'empty' },
        el('div', { class: 'empty-icon', html: icon('share') }),
        el('h3', { text: 'Todavía no has compartido nada' }),
        el('p', { text: 'Abre un archivo o carpeta en Archivos y pulsa el icono de compartir.' }),
      ),
    );
    return;
  }

  for (const share of state.shares) {
    const row = el('div', { class: 'share-row' });

    const main = el('div', { class: 'share-main' });
    main.append(
      el('span', {
        class: `file-icon kind-${share.kind}`,
        html: icon(KIND_ICON[share.kind] || 'file'),
      }),
    );

    const info = el('div', { class: 'share-info' });
    info.append(el('div', { class: 'share-name', text: share.name, title: share.path }));

    const meta = el('div', { class: 'share-meta' });
    meta.append(el('span', { text: share.isDir ? 'Carpeta' : 'Archivo' }));
    if (!share.isDir && share.size != null) meta.append(el('span', { text: `· ${formatBytes(share.size)}` }));
    meta.append(
      el('span', {
        class: `badge ${share.protected ? '' : 'off'}`,
        html: `${icon('lock')} ${share.protected ? 'Con contraseña' : 'Abierto'}`,
      }),
    );
    if (share.expiresAt) {
      meta.append(
        el('span', {
          class: `badge ${share.expired ? 'off' : 'warn'}`,
          text: share.expired ? 'Caducado' : `Caduca ${formatDate(share.expiresAt)}`,
        }),
      );
    }
    if (share.maxDownloads) {
      meta.append(el('span', { class: 'badge', text: `${share.downloads}/${share.maxDownloads} ${shareDownloadsWord(share.downloads)}` }));
    } else {
      meta.append(el('span', { class: 'badge off', text: `${share.downloads} ${shareDownloadsWord(share.downloads)}` }));
    }
    info.append(meta);
    main.append(info);

    const actions = el('div', { class: 'share-actions' });
    const copyBtn = el('button', { class: 'btn sm', type: 'button', html: `${icon('copy')} Enlace` });
    copyBtn.addEventListener('click', () => copyText(share.url));
    const copyDownload = el('button', { class: 'btn sm', type: 'button', html: `${icon('download')} Descarga` });
    copyDownload.addEventListener('click', () => copyText(share.downloadUrl));
    const open = el('a', {
      class: 'btn sm',
      href: share.url,
      target: '_blank',
      rel: 'noopener',
      html: `${icon('link')} Abrir`,
    });
    const remove = el('button', { class: 'btn sm danger', type: 'button', html: `${icon('trash')} Quitar` });
    remove.addEventListener('click', () => confirmRemoveShare(share));

    actions.append(copyBtn, copyDownload, open, remove);
    row.append(main, actions);
    list.append(row);
  }
}

function shareDownloadsWord(count) {
  return Number(count) === 1 ? 'descarga' : 'descargas';
}

function confirmRemoveShare(share) {
  modal({
    title: 'Quitar enlace compartido',
    subtitle: 'El enlace dejará de funcionar inmediatamente. El archivo original no se modifica.',
    body: [el('div', { class: 'file-sub', text: share.url })],
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: 'Quitar enlace',
        danger: true,
        onClick: async (btn) => {
          btn.disabled = true;
          try {
            await api(`/api/shares/${share.id}`, { method: 'DELETE' });
            closeModal();
            toast('Enlace eliminado', 'ok');
            loadShares();
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
}

/* ------------------------------ administración ---------------------------- */

const PERMISSION_LABEL = {
  'files:read': 'Leer archivos',
  'files:write': 'Modificar archivos',
  'shares:read': 'Ver enlaces',
  'shares:write': 'Gestionar enlaces',
  'users:manage': 'Gestionar usuarios',
  'drives:manage': 'Configurar unidades',
  'system:manage': 'Diagnóstico y mantenimiento',
};

function toDatetimeLocal(ms) {
  if (!ms) return '';
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromDatetimeLocal(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function switchAdminTab(tab) {
  state.admin.tab = tab;
  $$('#admin-tabs .tab').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
  $('#admin-panel-users').hidden = tab !== 'users';
  $('#admin-panel-drives').hidden = tab !== 'drives';
  $('#admin-panel-access').hidden = tab !== 'access';
  $('#admin-panel-system').hidden = tab !== 'system';
  $('#admin-panel-logs').hidden = tab !== 'logs';
}

async function loadAdmin() {
  switchAdminTab(state.admin.tab);
  await Promise.all([loadAdminUsers(), loadAdminDrives(), loadAdminAccess(), loadAdminStatus(), loadAdminLogs()]);
}

function userRow(user) {
  const row = el('tr', {});
  const isSelf = state.user && user.id === state.user.id;

  const whoCell = el('td');
  const who = el('div', { class: 'user-cell' });
  who.append(el('span', { class: 'mini-avatar', text: initials(user.name || user.username) }));
  const text = el('div', { class: 'user-cell-text' });
  text.append(el('strong', { text: user.username }));
  text.append(el('span', { text: isSelf ? 'Tú · esta sesión' : user.name || user.username }));
  who.append(text);
  whoCell.append(who);

  const roleCell = el('td');
  roleCell.append(el('span', { class: `role-badge ${user.role}`, text: ROLE_LABEL[user.role] || user.role }));

  const kindCell = el('td');
  const dotClass = user.expired ? 'dot off' : user.active === false ? 'dot off' : user.kind === 'temporal' ? 'dot warn' : 'dot';
  const kindText = user.expired
    ? `${KIND_LABEL[user.kind] || user.kind} · caducado`
    : user.active === false
      ? 'Desactivado'
      : KIND_LABEL[user.kind] || user.kind;
  const kind = el('span', { class: 'kind-chip' }, el('i', { class: dotClass }), kindText);
  kindCell.append(kind);

  const expiresCell = el('td');
  expiresCell.textContent = user.kind === 'temporal' && user.expiresAt ? formatDate(user.expiresAt) : 'No caduca';

  const accessCell = el('td');
  accessCell.textContent = user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Nunca';

  const actionsCell = el('td');
  const actions = el('div', { class: 'row-actions' });
  actions.append(iconButton('edit', 'Editar usuario', () => openUserModal(user)));
  if (!isSelf) actions.append(iconButton('trash', 'Eliminar usuario', () => confirmDeleteUser(user), 'danger'));
  actionsCell.append(actions);

  row.append(whoCell, roleCell, kindCell, expiresCell, accessCell, actionsCell);
  return row;
}

async function loadAdminUsers() {
  const tbody = $('#admin-user-list');
  tbody.innerHTML = '';
  try {
    const data = await api('/api/admin/users');
    state.admin.users = data.users || [];
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  if (!state.admin.users.length) {
    tbody.append(el('tr', {}, el('td', { colspan: '6', class: 'file-sub', text: 'No hay usuarios.' })));
    return;
  }
  for (const user of state.admin.users) tbody.append(userRow(user));
}

function openUserModal(existing = null) {
  const creating = !existing;
  const username = el('input', { type: 'text', value: existing?.username || '', placeholder: 'usuario', autocomplete: 'off' });
  const name = el('input', { type: 'text', value: existing?.name && existing.name !== existing.username ? existing.name : '', placeholder: 'Nombre visible (opcional)' });
  const password = el('input', {
    type: 'password',
    placeholder: creating ? 'Contraseña (mínimo 8)' : 'Nueva contraseña (vacío = no cambiar)',
    autocomplete: 'new-password',
  });
  const role = el('select', {});
  for (const [value, label] of Object.entries(ROLE_LABEL)) {
    role.append(el('option', { value, text: label }));
  }
  role.value = existing?.role || 'invitado';

  const kind = el('select', {});
  for (const [value, label] of Object.entries(KIND_LABEL)) {
    kind.append(el('option', { value, text: label }));
  }
  kind.value = existing?.kind || 'fijo';

  const expiry = el('input', { type: 'datetime-local', value: existing?.expiresAt ? toDatetimeLocal(existing.expiresAt) : '' });
  const expiryField = field('Caduca el', expiry, 'Solo para usuarios temporales');
  const active = el('input', { type: 'checkbox' });
  active.checked = existing ? existing.active !== false : true;
  const activeRow = el('label', { class: 'check-row' }, active, 'Cuenta activa');

  const syncExpiry = () => {
    const temporal = kind.value === 'temporal';
    expiryField.hidden = !temporal;
    if (temporal && !expiry.value) {
      expiry.value = toDatetimeLocal(Date.now() + 7 * 24 * 3600 * 1000);
    }
  };
  kind.addEventListener('change', syncExpiry);
  syncExpiry();

  const body = [
    el('div', { class: 'form-grid' },
      el('div', { class: 'full' }, field('Usuario', username, 'Letras, números, punto, guion y guion bajo')),
      el('div', { class: 'full' }, field('Nombre visible', name)),
      el('div', { class: 'full' }, field(creating ? 'Contraseña' : 'Contraseña nueva', password)),
      field('Rol', role),
      field('Tipo', kind),
      el('div', { class: 'full' }, expiryField),
      el('div', { class: 'full' }, activeRow),
    ),
  ];

  modal({
    title: creating ? 'Nuevo usuario' : `Editar “${existing.username}”`,
    subtitle: creating ? 'Define el acceso y si la cuenta caduca.' : 'Los cambios de rol o contraseña cierran sus sesiones.',
    wide: true,
    body,
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: creating ? 'Crear usuario' : 'Guardar cambios',
        primary: true,
        onClick: async (btn) => {
          btn.disabled = true;
          const payload = {
            username: username.value.trim(),
            name: name.value.trim() || null,
            role: role.value,
            kind: kind.value,
            expiresAt: kind.value === 'temporal' ? fromDatetimeLocal(expiry.value) : null,
          };
          if (password.value) payload.password = password.value;
          if (!creating) payload.active = active.checked;
          try {
            if (creating) await api('/api/admin/users', { method: 'POST', body: payload });
            else await api(`/api/admin/users/${existing.id}`, { method: 'PATCH', body: payload });
            closeModal();
            toast(creating ? 'Usuario creado' : 'Usuario actualizado', 'ok');
            loadAdminUsers();
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
  setTimeout(() => username.focus(), 40);
}

function confirmDeleteUser(user) {
  modal({
    title: `Eliminar “${user.username}”`,
    subtitle: 'El usuario perderá el acceso inmediatamente. Los archivos y enlaces no se modifican.',
    body: [el('div', { class: 'file-sub', text: `${ROLE_LABEL[user.role] || user.role} · ${user.kind === 'temporal' ? 'temporal' : 'fijo'}` })],
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: 'Eliminar usuario',
        danger: true,
        onClick: async (btn) => {
          btn.disabled = true;
          try {
            await api(`/api/admin/users/${user.id}`, { method: 'DELETE' });
            closeModal();
            toast('Usuario eliminado', 'ok');
            loadAdminUsers();
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
}

async function loadAdminDrives(fresh = false) {
  const list = $('#admin-drive-list');
  list.innerHTML = '';
  list.append(el('div', { class: 'boot', html: '<span class="spinner"></span>' }));
  try {
    const data = await api(`/api/admin/drives${fresh ? '?fresh=1' : ''}`);
    state.admin.drives = data.drives || [];
  } catch (err) {
    toast(err.message, 'error');
    list.innerHTML = '';
    list.append(el('div', { class: 'file-sub', text: err.message }));
    return;
  }
  list.innerHTML = '';
  if (!state.admin.drives.length) {
    list.append(el('div', { class: 'file-sub', text: 'No se detectaron unidades.' }));
    return;
  }
  for (const drive of state.admin.drives) {
    const line = el('div', { class: 'drive-line' });
    line.append(el('span', { class: 'drive-badge lg', text: drive.name.replace(/[:\\/]/g, '').slice(0, 2) }));
    const text = el('span', { class: 'drive-line-text' });
    const title = el('b', { text: drive.label || drive.name });
    const detail = el('span');
    const parts = [drive.name, drive.type];
    if (drive.total != null) parts.push(`${formatBytes(drive.free)} libres de ${formatBytes(drive.total)}`);
    if (drive.system) parts.push('unidad del sistema');
    detail.textContent = parts.join(' · ');
    text.append(title, detail);
    line.append(text);

    if (drive.system) {
      line.append(el('span', { class: 'badge off', text: 'Bloqueada' }));
      const toggle = el('button', { class: 'switch', type: 'button', disabled: true, title: 'La unidad del sistema no se puede mostrar' });
      line.append(toggle);
    } else {
      const toggle = el('button', {
        class: `switch${drive.visible ? ' on' : ''}`,
        type: 'button',
        title: drive.visible ? 'Ocultar esta unidad' : 'Mostrar esta unidad',
        'aria-pressed': String(Boolean(drive.visible)),
      });
      toggle.addEventListener('click', async () => {
        toggle.disabled = true;
        const hidden = state.admin.drives
          .filter((item) => (item.root === drive.root ? drive.visible : !item.visible))
          .map((item) => item.root);
        try {
          const data = await api('/api/admin/drives', { method: 'PUT', body: { hidden } });
          state.admin.drives = data.drives || [];
          renderDriveToggles();
          toast(drive.visible ? 'Unidad oculta' : 'Unidad visible', 'ok');
          loadDrives();
        } catch (err) {
          toast(err.message, 'error');
          toggle.disabled = false;
        }
      });
      line.append(el('span', { class: `badge ${drive.visible ? '' : 'off'}`, text: drive.visible ? 'Visible' : 'Oculta' }));
      line.append(toggle);
    }
    list.append(line);
  }
}

function renderDriveToggles() {
  loadAdminDrives();
}

async function loadAdminStatus() {
  let status;
  try {
    status = await api('/api/admin/status');
  } catch (err) {
    toast(err.message, 'error');
    return;
  }
  state.admin.status = status;

  const checks = $('#admin-checks');
  checks.innerHTML = '';
  for (const check of status.checks) {
    const item = el('div', { class: 'diag-item' });
    item.append(el('i', { class: `dot${check.level === 'warn' ? ' warn' : check.level === 'error' ? ' off' : ''}` }));
    const text = el('div', { class: 'diag-text' });
    text.append(el('span', { text: check.label }));
    if (check.detail) text.append(el('span', { text: check.detail }));
    item.append(text);
    checks.append(item);
  }

  const stats = $('#admin-stats');
  stats.innerHTML = '';
  const entries = [
    [status.counts.users, 'usuarios'],
    [status.counts.shares, 'enlaces'],
    [status.counts.tmpFiles, 'temporales'],
    [status.counts.expiredUsers, 'caducados'],
  ];
  for (const [value, label] of entries) {
    stats.append(el('div', { class: 'stat' }, el('b', { text: String(value) }), el('span', { text: label })));
  }

  const info = $('#admin-info');
  info.innerHTML = '';
  const rows = [
    ['Servidor', `${status.app.hostname} · ${status.app.platform}`],
    ['Versión', status.app.version],
    ['Node', status.app.node],
    ['Activo desde', `${Math.floor(status.app.uptimeSeconds / 60)} min`],
    ['URL base', status.app.baseUrl],
    ['Datos', status.app.dataDir],
    ['Disco', status.storage?.total ? `${formatBytes(status.storage.free)} libres de ${formatBytes(status.storage.total)}` : '—'],
  ];
  for (const [key, value] of rows) {
    info.append(el('dt', { text: key }));
    info.append(el('dd', { text: value }));
  }

  if (status.update) renderUpdate(status.update);
  if (status.logs) renderLogSummary(status.logs);
}

/* --------------------------------- registro -------------------------------- */

const LEVEL_LABEL = { error: 'Error', warn: 'Aviso', info: 'Actividad' };

function logTime(ms) {
  if (!ms) return '—';
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function renderLogSummary(summary) {
  const box = $('#admin-log-summary');
  if (!box || !summary) return;
  box.innerHTML = '';
  box.append(
    el('span', { text: `${summary.total} entrada${summary.total === 1 ? '' : 's'}` }),
    el('span', { class: `badge${summary.error ? ' danger' : ' off'}`, text: `${summary.error} error${summary.error === 1 ? '' : 'es'}` }),
    el('span', { class: 'badge warn', text: `${summary.warn} aviso${summary.warn === 1 ? '' : 's'}` }),
    el('span', { class: 'badge', text: `${summary.info} de actividad` }),
    el('span', { class: 'muted', text: summary.lastAt ? `último: ${formatDate(summary.lastAt)}` : 'sin actividad' }),
  );
}

function renderLogEntries(entries) {
  const list = $('#admin-log-list');
  if (!list) return;
  list.innerHTML = '';
  if (!entries.length) {
    list.append(el('div', { class: 'empty', style: 'padding: 26px 10px' }, el('p', { text: 'No hay entradas con este filtro.' })));
    return;
  }
  for (const entry of entries) {
    const row = el('div', { class: `log-row level-${entry.level}` });
    row.append(el('span', { class: `log-level level-${entry.level}`, text: LEVEL_LABEL[entry.level] || entry.level }));
    const main = el('div', { class: 'log-main' });
    const head = el('div', { class: 'log-head' });
    head.append(el('span', { class: 'log-scope', text: entry.scope }));
    head.append(el('span', { class: 'log-time', text: logTime(entry.at) }));
    main.append(head);
    main.append(el('div', { class: 'log-message', text: entry.message }));
    if (entry.detail) main.append(el('pre', { class: 'log-detail', text: entry.detail }));
    row.append(main);
    list.append(row);
  }
}

async function loadAdminLogs() {
  const params = new URLSearchParams();
  const level = $('#log-level')?.value;
  const query = $('#log-search')?.value.trim();
  if (level) params.set('level', level);
  if (query) params.set('q', query);
  params.set('limit', '200');
  try {
    const data = await api(`/api/admin/logs?${params.toString()}`);
    state.admin.logs = data.entries || [];
    renderLogSummary(data.summary);
    renderLogEntries(state.admin.logs);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function confirmClearLogs() {
  modal({
    title: 'Vaciar el registro',
    subtitle: 'Se borrarán todas las entradas guardadas. La actividad futura se seguirá registrando.',
    body: [el('div', { class: 'file-sub', text: state.admin.logs?.length ? `${state.admin.logs.length} entrada(s) cargadas` : '' })],
    actions: [
      { label: 'Cancelar', onClick: closeModal },
      {
        label: 'Vaciar registro',
        danger: true,
        onClick: async (btn) => {
          btn.disabled = true;
          try {
            await api('/api/admin/logs', { method: 'DELETE' });
            closeModal();
            toast('Registro vaciado', 'ok');
            loadAdminLogs();
            loadAdminStatus();
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
          }
        },
      },
    ],
  });
}

/* ------------------------------ actualizaciones ---------------------------- */

function renderUpdate(update) {
  state.admin.update = update;
  const info = $('#admin-update-info');
  if (info) {
    info.innerHTML = '';
    const rows = [
      ['Versión instalada', update.currentVersion],
      ['Última versión', update.manifest?.version || '—'],
      ['Última comprobación', update.checkedAt ? formatDate(update.checkedAt) : 'Nunca'],
      [
        'Estado',
        update.configured
          ? update.error || update.message || 'Sin comprobar'
          : 'Configura MYCLOUD_UPDATE_URL para recibir actualizaciones',
      ],
    ];
    for (const [key, value] of rows) {
      info.append(el('dt', { text: key }));
      info.append(el('dd', { text: value }));
    }
  }
  const install = $('#btn-install-update');
  if (install) {
    install.hidden = !update.available;
    install.disabled = Boolean(update.busy);
    install.textContent = update.available ? `Instalar ${update.manifest?.version || ''}` : 'Instalar y reiniciar';
  }
  const progress = $('#update-progress');
  if (progress) {
    const active = ['downloading', 'verifying', 'installing', 'restarting'].includes(update.status);
    progress.hidden = !active;
    progress.firstElementChild.style.width = `${Math.round((update.progress || 0) * 100)}%`;
  }
}

async function waitForServer(timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch('/healthz', { cache: 'no-store' });
      if (response.ok) return true;
    } catch {
      /* el servidor está reiniciando */
    }
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  return false;
}

async function pollUpdateInstall(onProgress) {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    let snapshot = null;
    try {
      snapshot = await api('/api/admin/update');
    } catch {
      snapshot = null;
    }
    if (snapshot) {
      onProgress?.(snapshot);
      renderUpdate(snapshot);
      if (snapshot.status === 'error') return snapshot;
      if (snapshot.status === 'restarting') break;
    } else if (attempt > 3) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
  }
  onProgress?.({ status: 'restarting', progress: 1 });
  await waitForServer();
  return { status: 'done', progress: 1 };
}

async function installUpdateFlow(onProgress) {
  try {
    const snapshot = await api('/api/admin/update/install', { method: 'POST' });
    onProgress?.(snapshot);
    renderUpdate(snapshot);
  } catch (err) {
    toast(err.message, 'error');
    return false;
  }
  const result = await pollUpdateInstall(onProgress);
  if (result.status === 'error') {
    toast(result.error || 'La actualización falló', 'error');
    return false;
  }
  location.reload();
  return true;
}

function showUpdateModal(update) {
  const version = update.manifest?.version || '';
  const notes = el('div', { class: 'update-notes', text: update.manifest?.notes || 'Sin notas de esta versión.' });
  const status = el('p', { class: 'file-sub', text: `Instalada: ${update.currentVersion} · Nueva: ${version}` });
  const bar = el('div', { class: 'meter', hidden: true }, el('i', { style: 'width: 0' }));
  const phase = el('p', { class: 'file-sub', text: '' });

  const dialog = modal({
    title: `Nueva versión ${version}`,
    subtitle: 'Se descargará e instalará desde MyCloud, sin salir de la aplicación. La página se recargará al terminar.',
    wide: true,
    body: [status, notes, bar, phase],
    actions: [
      {
        label: 'Ahora no',
        onClick: () => {
          try {
            localStorage.setItem('mycloud-update-dismissed', version);
          } catch {
            /* sin almacenamiento */
          }
          dialog.close();
        },
      },
      {
        label: 'Instalar y reiniciar',
        primary: true,
        onClick: async (btn) => {
          btn.disabled = true;
          btn.textContent = 'Instalando…';
          bar.hidden = false;
          const onProgress = (snapshot) => {
            bar.firstElementChild.style.width = `${Math.round((snapshot.progress || 0) * 100)}%`;
            phase.textContent = snapshot.message || {
              downloading: 'Descargando la actualización…',
              verifying: 'Comprobando el paquete…',
              installing: 'Instalando archivos…',
              restarting: 'Reiniciando MyCloud…',
              done: 'Listo. Recargando…',
            }[snapshot.status] || '';
          };
          await installUpdateFlow(onProgress);
        },
      },
    ],
  });
}

async function checkUpdateNow(notify = false) {
  try {
    let snapshot = await api('/api/admin/update');
    renderUpdate(snapshot);

    // Al entrar, si hace tiempo que no se comprueba, se comprueba ahora para
    // poder avisar de una versión nueva sin esperar al ciclo del servidor.
    if (notify && snapshot.configured && !snapshot.busy && snapshot.status !== 'checking') {
      let last = 0;
      try {
        last = Number(localStorage.getItem('mycloud-update-lastcheck') || 0);
      } catch {
        last = 0;
      }
      if (Date.now() - last > 10 * 60 * 1000) {
        try {
          localStorage.setItem('mycloud-update-lastcheck', String(Date.now()));
        } catch {
          /* sin almacenamiento */
        }
        snapshot = await api('/api/admin/update/check', { method: 'POST' });
        renderUpdate(snapshot);
      }
    }

    if (notify && snapshot.available) showUpdateModal(snapshot);
    return snapshot;
  } catch {
    return null;
  }
}

async function requestUpdateCheck() {
  try {
    const snapshot = await api('/api/admin/update/check', { method: 'POST' });
    renderUpdate(snapshot);
    if (snapshot.error) toast(snapshot.error, 'error');
    else if (snapshot.available) toast(`Nueva versión ${snapshot.manifest?.version} disponible`, 'ok');
    else toast('La plataforma está al día', 'ok');
    if (snapshot.available) showUpdateModal(snapshot);
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function runMaintenance(action) {
  try {
    const data = await api('/api/admin/maintenance', { method: 'POST', body: { action } });
    toast(data.removed ? `${data.removed} elemento(s) limpiados` : 'Nada que limpiar', 'ok');
    await Promise.all([loadAdminStatus(), loadShares(), loadFiles(state.path || '')]);
  } catch (err) {
    toast(err.message, 'error');
  }
}

/* -------------------------------- acceso ---------------------------------- */

const ACCESS_MODE_LABEL = {
  local: 'Solo en este equipo o red local',
  quick: 'Túnel rápido de Cloudflare',
  domain: 'Mi dominio con Cloudflare',
};

function commandBlock(label, command) {
  const row = el('div', { class: 'cmd-row' });
  row.append(el('code', { class: 'cmd', text: command }));
  const copy = el('button', { class: 'btn sm', type: 'button', html: `${icon('copy')} Copiar` });
  copy.addEventListener('click', () => copyText(command));
  row.append(copy);
  return el('div', { class: 'cmd-item' }, el('span', { class: 'cmd-label', text: label }), row);
}

async function loadAdminAccess() {
  const box = $('#access-panel');
  box.innerHTML = '';
  box.append(el('div', { class: 'boot', html: '<span class="spinner"></span>' }));
  try {
    const data = await api('/api/admin/access');
    state.admin.access = data;
    renderAccessPanel(data);
  } catch (err) {
    box.innerHTML = '';
    box.append(el('div', { class: 'file-sub', text: err.message }));
  }
}

async function runAutoTunnel(button, statusNode, urlInput) {
  button.disabled = true;
  statusNode.className = 'file-sub';
  statusNode.textContent = 'Comprobando cloudflared…';
  try {
    let cloudflared = await api('/api/admin/cloudflared');
    if (!cloudflared.installed) {
      await api('/api/admin/cloudflared/install', { method: 'POST' });
      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        cloudflared = await api('/api/admin/cloudflared');
        if (cloudflared.installed) break;
        const state = cloudflared.install || {};
        if (state.status === 'error') throw new Error(state.error || 'No se pudo instalar cloudflared');
        const pct = Math.round((state.progress || 0) * 100);
        statusNode.textContent =
          state.status === 'downloading' ? `Descargando cloudflared… ${pct}%` : 'Instalando cloudflared…';
      }
    }
    if (!cloudflared.installed) throw new Error('cloudflared no ha quedado instalado');

    statusNode.textContent = 'Arrancando el túnel… (unos segundos)';
    const started = await api('/api/admin/tunnel/start', { method: 'POST' });
    const url = started.publicUrl || started.url || '';
    if (url && urlInput) urlInput.value = url;
    statusNode.textContent = url ? `Túnel activo: ${url}` : 'Túnel arrancado';

    // Se comprueba con paciencia: Cloudflare tarda unos segundos en publicar el dominio.
    if (url) {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const outcome = await api('/api/admin/access/test', { method: 'POST', body: { publicUrl: url } });
        if (outcome.ok) {
          statusNode.className = 'file-sub access-ok';
          statusNode.textContent = `Túnel activo: ${url} · ${outcome.hint || 'responde correctamente'}`;
          break;
        }
        statusNode.textContent = `Túnel activo: ${url} · esperando a que responda (${attempt + 1}/10)`;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
    toast('Túnel rápido activo', 'ok');
    loadAdminAccess();
  } catch (err) {
    statusNode.textContent = err.message;
    statusNode.className = 'file-sub access-error';
    toast(err.message, 'error');
  } finally {
    button.disabled = false;
  }
}

function renderAccessPanel(data) {
  const box = $('#access-panel');
  box.innerHTML = '';

  let mode = data.tunnel?.mode || 'local';

  /* ------------------------------- resumen ------------------------------- */
  const cloudflared = data.cloudflared || {};
  const tunnelActive = Boolean(data.runtime?.running);
  const pills = el('div', { class: 'access-pills' });
  pills.append(
    el('span', { class: 'pill ' + (data.publicUrl ? 'on' : 'off'), text: data.publicUrl ? 'publicado' : 'sin publicar' }),
    el('span', { class: 'pill ' + (tunnelActive ? 'on' : 'off'), text: tunnelActive ? 'túnel activo' : 'túnel parado' }),
    el('span', {
      class: 'pill ' + (cloudflared.installed ? 'on' : 'off'),
      text: cloudflared.installed ? `cloudflared ${cloudflared.version || ''}`.trim() : 'cloudflared no disponible',
    }),
  );

  box.append(
    el(
      'div',
      { class: 'access-summary' },
      pills,
      el(
        'div',
        { class: 'access-summary-url' },
        el('span', { class: 'muted', text: 'URL en uso' }),
        el('code', { text: data.effectiveBaseUrl || '' }),
      ),
    ),
  );
  if (data.envManaged) {
    box.append(
      el('p', { class: 'hint', text: 'La URL viene de MYCLOUD_BASE_URL: esa variable tiene prioridad sobre lo que guardes aquí.' }),
    );
  }
  if (cloudflared.installed && cloudflared.source) {
    box.append(
      el('p', {
        class: 'access-note',
        text: `cloudflared ${cloudflared.version || ''} · ${cloudflared.source}`.replace(/\s+/g, ' ').trim(),
      }),
    );
  }

  /* ------------------------------- modos -------------------------------- */
  const MODES = [
    { value: 'local', title: 'Solo aquí', text: 'Este equipo y tu red local. Sin depender de internet.' },
    { value: 'quick', title: 'Túnel rápido', text: 'Sin cuenta: Cloudflare da una URL temporal para probar.' },
    { value: 'domain', title: 'Mi dominio', text: 'Tu subdominio con HTTPS fijo, con tu cuenta de Cloudflare.' },
  ];
  const modeGrid = el('div', { class: 'mode-grid' });
  const modeButtons = new Map();
  for (const item of MODES) {
    const card = el(
      'button',
      { class: 'mode-card', type: 'button', 'aria-pressed': 'false' },
      el('strong', { text: item.title }),
      el('span', { text: item.text }),
    );
    card.addEventListener('click', () => {
      mode = item.value;
      paint();
    });
    modeButtons.set(item.value, card);
    modeGrid.append(card);
  }

  /* --------------------------- cuerpo por modo --------------------------- */
  const body = el('div', { class: 'access-body' });
  const publicInput = el('input', { type: 'url', placeholder: 'https://cloud.tudominio.com', value: data.publicUrl || '' });
  const domainInput = el('input', { type: 'text', placeholder: 'cloud.tudominio.com', value: data.tunnel?.domain || '' });

  const saveBtn = el('button', { class: 'btn primary', type: 'button', text: 'Guardar' });
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      const saved = await api('/api/admin/access', {
        method: 'PUT',
        body: { mode, publicUrl: mode === 'local' ? '' : publicInput.value.trim(), domain: mode === 'domain' ? domainInput.value.trim() : '' },
      });
      state.admin.access = saved;
      if (state.session) state.session.baseUrl = saved.effectiveBaseUrl;
      toast('Acceso actualizado', 'ok');
      renderAccessPanel(saved);
      loadSettings();
    } catch (err) {
      toast(err.message, 'error');
      saveBtn.disabled = false;
    }
  });

  const testResult = el('p', { class: 'file-sub', id: 'access-test-result', text: '' });
  const testBtn = el('button', { class: 'btn', type: 'button', html: `${icon('check')} Probar la URL` });
  testBtn.addEventListener('click', async () => {
    testBtn.disabled = true;
    testResult.textContent = 'Comprobando…';
    try {
      const outcome = await api('/api/admin/access/test', {
        method: 'POST',
        body: { publicUrl: publicInput.value.trim() || data.publicUrl || '' },
      });
      testResult.textContent = outcome.ok
        ? `Responde correctamente (${outcome.status} · ${outcome.ms} ms): ${outcome.url}`
        : outcome.hint || `No responde todavía: ${outcome.error || `HTTP ${outcome.status}`}`;
      testResult.className = outcome.ok ? 'file-sub access-ok' : 'file-sub access-error';
    } catch (err) {
      testResult.textContent = err.message;
      testResult.className = 'file-sub access-error';
    } finally {
      testBtn.disabled = false;
    }
  });

  /* --- túnel rápido --- */
  const quickStatus = el('p', {
    class: 'file-sub',
    text: data.runtime?.running && data.runtime?.url ? `Túnel activo: ${data.runtime.url}` : '',
  });
  const quickBtn = el('button', {
    class: 'btn primary',
    type: 'button',
    text: tunnelActive ? 'Volver a conectar' : 'Arrancar túnel rápido',
  });
  quickBtn.addEventListener('click', () => runAutoTunnel(quickBtn, quickStatus, publicInput));
  const quickStop = el('button', { class: 'btn', type: 'button', text: 'Detener túnel' });
  quickStop.hidden = !tunnelActive;
  quickStop.addEventListener('click', async () => {
    quickStop.disabled = true;
    try {
      await api('/api/admin/tunnel/stop', { method: 'POST' });
      toast('Túnel detenido', 'ok');
      loadAdminAccess();
    } catch (err) {
      toast(err.message, 'error');
      quickStop.disabled = false;
    }
  });

  const quickBlock = el(
    'div',
    { class: 'access-block' },
    el('p', { class: 'access-note', text: 'No hace falta cuenta ni configurar nada. La dirección cambia cada vez que se reinicia.' }),
    el('div', { class: 'access-actions' }, quickBtn, quickStop),
    quickStatus,
  );

  /* --- dominio propio --- */
  const namedSelect = el('select', { class: 'select-sm' });
  namedSelect.append(el('option', { value: '', text: 'Túnel automático (crear o reutilizar el de este equipo)' }));
  (data.named?.tunnels || []).forEach((item) => {
    namedSelect.append(el('option', { value: item.name, text: `${item.name} · ${item.connections || 0} conexión(es)` }));
  });
  if (data.tunnel?.tunnelName) namedSelect.value = data.tunnel.tunnelName;

  const namedStatus = el('p', {
    class: 'file-sub' + (data.named?.running ? ' access-ok' : ''),
    text: data.named?.running
      ? `Conectado: ${data.named.url}`
      : data.named?.loggedIn
        ? 'Cuenta de Cloudflare autorizada. Escribe tu dominio y pulsa «Conectar».'
        : 'Primero autoriza tu cuenta de Cloudflare (solo la primera vez).',
  });

  const loginBtn = el('button', {
    class: data.named?.loggedIn ? 'btn' : 'btn primary',
    type: 'button',
    text: data.named?.loggedIn ? 'Volver a autorizar' : 'Autorizar con Cloudflare',
  });
  loginBtn.addEventListener('click', async () => {
    loginBtn.disabled = true;
    namedStatus.className = 'file-sub';
    namedStatus.textContent = 'Abriendo la autorización de Cloudflare en el navegador…';
    try {
      const started = await api('/api/admin/tunnel/login', { method: 'POST' });
      if (started.login?.url) window.open(started.login.url, '_blank', 'noopener');
      namedStatus.textContent = 'Autoriza MyCloud en Cloudflare y vuelve aquí. Esperando la confirmación…';
      for (let attempt = 0; attempt < 90; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const fresh = await api('/api/admin/access');
        if (fresh.named?.loggedIn) {
          toast('Cuenta de Cloudflare autorizada', 'ok');
          loadAdminAccess();
          return;
        }
      }
      namedStatus.textContent = 'No se completó la autorización. Vuelve a intentarlo.';
      namedStatus.className = 'file-sub access-error';
    } catch (err) {
      namedStatus.textContent = err.message;
      namedStatus.className = 'file-sub access-error';
    } finally {
      loginBtn.disabled = false;
    }
  });

  const connectBtn = el('button', { class: 'btn primary', type: 'button', text: 'Conectar mi dominio' });
  connectBtn.addEventListener('click', async () => {
    connectBtn.disabled = true;
    namedStatus.className = 'file-sub';
    namedStatus.textContent = 'Creando el túnel y apuntando el DNS… (un minuto la primera vez)';
    try {
      const hostname = domainInput.value.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      if (!hostname) throw new Error('Escribe tu dominio, por ejemplo cloud.tudominio.com');
      const result = await api('/api/admin/tunnel/connect', {
        method: 'POST',
        body: { hostname, tunnelName: namedSelect.value },
      });
      if (result.warning) {
        namedStatus.className = 'file-sub access-error';
        namedStatus.textContent = result.warning;
      } else {
        namedStatus.className = 'file-sub access-ok';
        namedStatus.textContent = `Conectado: ${result.url}`;
      }
      toast('Dominio conectado', 'ok');
      loadAdminAccess();
      loadSettings();
    } catch (err) {
      namedStatus.className = 'file-sub access-error';
      namedStatus.textContent = err.message;
      toast(err.message, 'error');
      connectBtn.disabled = false;
    }
  });

  const stopNamed = el('button', { class: 'btn', type: 'button', text: 'Detener túnel' });
  stopNamed.hidden = !data.named?.running;
  stopNamed.addEventListener('click', async () => {
    stopNamed.disabled = true;
    try {
      await api('/api/admin/tunnel/stop', { method: 'POST' });
      toast('Túnel detenido', 'ok');
      loadAdminAccess();
    } catch (err) {
      toast(err.message, 'error');
      stopNamed.disabled = false;
    }
  });

  const advanced = el('details', { class: 'manual' }, el('summary', { text: 'Comandos manuales (solo si no usas la app)' }));
  if (!cloudflared.installed) advanced.append(commandBlock('Instalar cloudflared', data.commands.install));
  (data.commands.domain || []).forEach((command, index) => {
    const labels = ['Iniciar sesión en Cloudflare', 'Crear el túnel', 'Apuntar tu dominio', 'Arrancar el túnel'];
    advanced.append(commandBlock(labels[index] || `Paso ${index + 1}`, command));
  });

  const domainBlock = el(
    'div',
    { class: 'access-block' },
    el(
      'div',
      { class: 'access-step' },
      el('span', { class: 'step-num', text: '1' }),
      el(
        'div',
        { class: 'access-step-body' },
        el('strong', { text: 'Autoriza tu cuenta de Cloudflare' }),
        el('p', { class: 'access-note', text: 'Se abre Cloudflare en el navegador y vuelves aquí. Solo la primera vez.' }),
        el('div', { class: 'access-actions' }, loginBtn),
      ),
    ),
    el(
      'div',
      { class: 'access-step' },
      el('span', { class: 'step-num', text: '2' }),
      el(
        'div',
        { class: 'access-step-body' },
        el('strong', { text: 'Tu dominio' }),
        el('p', { class: 'access-note', text: 'El subdominio que quieras usar: el túnel y el DNS se crean solos.' }),
        el('div', { class: 'access-actions' }, domainInput, connectBtn, stopNamed),
        el('div', { class: 'access-substep' }, el('span', { class: 'muted', text: 'Túnel' }), namedSelect),
      ),
    ),
    namedStatus,
    advanced,
  );

  const localBlock = el(
    'div',
    { class: 'access-block' },
    el('p', {
      class: 'access-note',
      text: 'Los enlaces compartidos usarán la dirección desde la que se abra el panel. Para el móvil, abre el acceso a tu red desde «Mi cuenta».',
    }),
  );

  box.append(modeGrid, body);

  function paint() {
    for (const [value, card] of modeButtons) {
      const on = value === mode;
      card.classList.toggle('on', on);
      card.setAttribute('aria-pressed', String(on));
    }
    body.innerHTML = '';
    if (mode === 'local') {
      body.append(localBlock);
      body.append(el('div', { class: 'access-actions' }, testBtn, testResult));
      body.append(el('div', { class: 'access-save' }, saveBtn));
      return;
    }
    if (mode === 'quick') {
      body.append(quickBlock);
      return;
    }
    body.append(domainBlock);
    body.append(el('div', { class: 'access-actions' }, testBtn, testResult));
  }

  paint();
}

/* -------------------------------- ajustes --------------------------------- */

function loadSettings() {
  const user = state.user;
  if (!user) return;
  const session = state.session || {};
  const platform = state.platformLabel || (state.platform === 'win32' ? 'Windows' : state.platform) || 'Desconocido';

  $('#account-user').textContent = user.username;
  $('#account-role').textContent = ROLE_LABEL[user.role] || user.role;
  $('#account-kind').textContent = `${KIND_LABEL[user.kind] || user.kind}${user.expired ? ' · caducado' : user.active === false ? ' · desactivado' : ''}`;
  $('#account-expires').textContent = user.kind === 'temporal' && user.expiresAt ? formatDate(user.expiresAt) : 'No caduca';
  const lastLogin = $('#account-last-login');
  if (lastLogin) lastLogin.textContent = user.lastLoginAt ? formatDate(user.lastLoginAt) : 'Primera vez';
  $('#account-perms').textContent = (user.permissions || []).map((item) => PERMISSION_LABEL[item] || item).join(' · ');
  const userField = $('#password-form input[name="username"]');
  if (userField) userField.value = user.username;

  const version = $('#account-version');
  if (version) version.textContent = session.version ? `MyCloud ${session.version}` : '—';
  const host = $('#account-host');
  if (host) host.textContent = session.hostname ? `${session.hostname} · ${platform}` : platform;

  renderAccessPoints();
}

/** Direcciones de entrada y estado del túnel en «Mi cuenta». */
function renderAccessPoints() {
  const session = state.session;
  if (!session) return;
  const local = $('#url-local');
  if (local) local.textContent = session.localUrl || location.origin;

  const lan = $('#url-lan');
  const lanActions = $('#lan-actions');
  if (lan) {
    lan.innerHTML = '';
    if (session.lanEnabled && (session.lanUrls || []).length) {
      for (const item of session.lanUrls) {
        const row = el('div', { class: 'endpoint-row', style: 'padding:0;border:0;background:transparent' });
        row.append(el('code', { text: item.url }));
        const copy = el('button', { class: 'btn sm', type: 'button', html: `${icon('copy')} Copiar` });
        copy.addEventListener('click', () => copyText(item.url));
        row.append(copy);
        lan.append(row);
      }
    } else if (session.lanEnabled) {
      lan.append(el('span', { class: 'endpoint-off', text: 'Abierto a la red, pero ahora mismo no hay una dirección IPv4 disponible.' }));
    } else {
      lan.append(el('span', { class: 'endpoint-off', text: 'Solo este equipo. Actívalo para abrir MyCloud desde el móvil o el televisor.' }));
    }
  }
  if (lanActions) {
    lanActions.innerHTML = '';
    if (can('system:manage')) {
      const toggle = el('button', {
        class: session.lanEnabled ? 'btn sm' : 'btn sm primary',
        type: 'button',
        text: session.lanEnabled ? 'Cerrar a mi red' : 'Permitir en mi red',
      });
      toggle.addEventListener('click', async () => {
        toggle.disabled = true;
        toggle.textContent = 'Cambiando…';
        try {
          const result = await api('/api/admin/network', { method: 'POST', body: { lan: !session.lanEnabled } });
          toast(result.lan ? 'MyCloud visible en tu red local' : 'MyCloud solo en este equipo', 'ok');
          // El servidor reabre la interfaz unos milisegundos después: se espera.
          await new Promise((resolve) => setTimeout(resolve, 1200));
          await refreshSession();
        } catch (err) {
          toast(err.message, 'error');
          toggle.disabled = false;
          toggle.textContent = session.lanEnabled ? 'Cerrar a mi red' : 'Permitir en mi red';
        }
      });
      lanActions.append(toggle);
    }
  }

  const publicBox = $('#url-public');
  const publicActions = $('#public-actions');
  if (publicBox) {
    publicBox.innerHTML = '';
    if (session.publicUrl) publicBox.append(el('code', { text: session.publicUrl }));
    else publicBox.append(el('span', { class: 'endpoint-off', text: 'Sin publicar: ahora solo se entra desde este equipo o tu red.' }));
  }
  if (publicActions) {
    publicActions.innerHTML = '';
    if (session.publicUrl) {
      const copy = el('button', { class: 'btn sm', type: 'button', html: `${icon('copy')} Copiar` });
      copy.addEventListener('click', () => copyText(session.publicUrl));
      publicActions.append(copy);
    }
    if (can('system:manage')) {
      const go = el('button', { class: 'btn sm', type: 'button', text: session.publicUrl ? 'Cambiar' : 'Publicar con Cloudflare' });
      go.addEventListener('click', () => {
        const adminNav = document.querySelector('.nav-item[data-view="admin"]');
        if (adminNav) adminNav.click();
        const accessTab = document.querySelector('#admin-tabs .tab[data-tab="access"]');
        if (accessTab) accessTab.click();
      });
      publicActions.append(go);
    }
  }

  const explainer = $('#access-explainer');
  if (explainer) {
    explainer.textContent = session.lanEnabled
      ? 'En tu red: abre la dirección 192.168.x.x desde el móvil, la tele o el portátil, conectados al mismo Wi-Fi. Fuera de casa hace falta un túnel o tu dominio.'
      : 'En este equipo: la dirección 127.0.0.1 solo funciona en esta computadora. Para el móvil activa «Permitir en mi red»; para internet, publica con Cloudflare desde Administración → Acceso.';
  }

  const summary = $('#tunnel-summary');
  if (summary) {
    summary.innerHTML = '';
    const MODES = {
      local: ['Sin túnel', false],
      quick: ['Túnel rápido de Cloudflare', true],
      domain: ['Mi dominio con Cloudflare', true],
    };
    const [label, tunnelled] = MODES[session.accessMode] || MODES.local;
    const line = el('div', { class: 'tunnel-line' });
    line.append(el('span', { class: tunnelled ? 'pill on' : 'pill off', text: label }));
    if (tunnelled) line.append(el('span', { class: 'pill ' + (session.tunnelRunning ? 'on' : 'off'), text: session.tunnelRunning ? 'túnel activo' : 'túnel parado' }));
    summary.append(line);
    summary.append(
      el('div', {
        class: 'tunnel-line',
        html:
          '<span><b>¿Hay que instalar algo?</b> No: MyCloud descarga <code>cloudflared</code> solo cuando eliges un túnel, sin permisos de administrador.</span>',
      }),
      el('div', {
        class: 'tunnel-line',
        html:
          '<span><b>Túnel rápido:</b> sin cuenta y sin configurar nada; Cloudflare te da una dirección temporal <code>…trycloudflare.com</code> que cambia al reiniciar.</span>',
      }),
      el('div', {
        class: 'tunnel-line',
        html:
          '<span><b>Tu dominio:</b> se conecta con tu cuenta de Cloudflare (autorizas una vez en el navegador) y MyCloud crea el túnel y apunta el DNS; al reiniciar se reconecta solo.</span>',
      }),
    );
  }
}

function wirePasswordForm() {
  const form = $('#password-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const current = String(data.get('current') || '');
    const next = String(data.get('next') || '');
    const repeat = String(data.get('repeat') || '');
    if (next !== repeat) {
      toast('Las contraseñas nuevas no coinciden', 'error');
      return;
    }
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await api('/api/password', { method: 'POST', body: { current, next } });
      form.reset();
      toast('Contraseña actualizada', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

/* -------------------------------- subidas --------------------------------- */

function ensurePathForUpload() {
  if (!state.path) {
    toast('Abre una unidad o carpeta antes de subir archivos', 'error');
    return false;
  }
  return true;
}

function uploadRow(file) {
  const item = el('div', { class: 'upload-item' });
  const head = el('div', { class: 'upload-name' });
  const name = el('span', { text: file.name, title: file.name });
  const pct = el('span', { text: '0%' });
  head.append(name, pct);
  const bar = el('div', { class: 'upload-bar' }, el('span'));
  item.append(head, bar);
  return {
    node: item,
    setProgress(ratio) {
      const value = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
      bar.firstElementChild.style.width = `${value}%`;
      pct.textContent = `${value}%`;
    },
    done() {
      bar.firstElementChild.style.width = '100%';
      pct.textContent = 'Listo';
    },
    fail(message) {
      item.classList.add('error');
      pct.textContent = message || 'Error';
    },
  };
}

function uploadFileInChunks(file, folder, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?path=${encodeURIComponent(folder)}&name=${encodeURIComponent(file.name)}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let message = `Error ${xhr.status}`;
      try {
        message = JSON.parse(xhr.responseText).error || message;
      } catch {
        /* sin JSON */
      }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error('Error de red'));
    xhr.onabort = () => reject(new Error('Cancelado'));
    xhr.send(file);
  });
}

function setUploadsVisible(visible) {
  $('#uploads').hidden = !visible;
  document.body.classList.toggle('uploading', visible);
}

async function uploadFiles(fileList) {
  if (!ensurePathForUpload()) return;
  const files = Array.from(fileList || []).filter(Boolean);
  if (!files.length) return;

  const target = state.path;
  const panel = $('#uploads');
  panel.innerHTML = '';
  setUploadsVisible(true);
  const head = el('div', { class: 'uploads-head' });
  head.append(el('span', { text: `Subiendo ${files.length} archivo${files.length === 1 ? '' : 's'}` }));
  const closeUploads = el('button', { class: 'icon-btn', type: 'button', title: 'Ocultar', html: icon('close') });
  closeUploads.addEventListener('click', () => {
    setUploadsVisible(false);
  });
  head.append(closeUploads);
  panel.append(head);

  let failed = 0;
  for (const file of files) {
    const row = uploadRow(file);
    panel.append(row.node);
    try {
      await uploadFileInChunks(file, target, (ratio) => row.setProgress(ratio));
      row.done();
    } catch (err) {
      failed += 1;
      row.fail(err.message);
    }
  }

  if (failed === 0) {
    toast(`${files.length} archivo${files.length === 1 ? '' : 's'} subido${files.length === 1 ? '' : 's'}`, 'ok');
  } else {
    toast(`${failed} archivo(s) no se pudieron subir`, 'error');
  }
  if (state.path === target) loadFiles(target);
  setTimeout(() => setUploadsVisible(false), 5000);
}

/* --------------------------------- eventos -------------------------------- */

function wireEvents() {
  window.addEventListener('hashchange', route);

  $$('.nav-item').forEach((item) => {
    item.addEventListener('click', () => {
      if (item.dataset.view === 'files') navigate(state.path);
      else location.hash = `#/${item.dataset.view}`;
    });
  });

  $('#btn-back').addEventListener('click', () => {
    if (state.path) navigate(state.parent || '');
  });

  $('#btn-upload').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (event) => {
    uploadFiles(event.target.files);
    event.target.value = '';
  });

  $('#btn-new-folder').addEventListener('click', openNewFolderModal);

  $('#filter').addEventListener('input', (event) => {
    state.filter = event.target.value;
    renderRows();
  });

  $$('.file-table thead th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort.key === key) state.sort.dir *= -1;
      else state.sort = { key, dir: 1 };
      renderRows();
    });
  });

  $('#logout').addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
    } catch {
      /* ignorado */
    }
    location.replace('/login.html');
  });

  $('#theme-toggle').addEventListener('click', () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark', true);
  });

  $$('#admin-tabs .tab').forEach((tab) => {
    tab.addEventListener('click', () => switchAdminTab(tab.dataset.tab));
  });
  $('#btn-new-user').addEventListener('click', () => openUserModal(null));
  $('#btn-refresh-drives').addEventListener('click', () => loadAdminDrives(true));
  $('#btn-clean-tmp').addEventListener('click', () => runMaintenance('clean-tmp'));
  $('#btn-prune-shares').addEventListener('click', () => runMaintenance('prune-shares'));

  $('#log-level').addEventListener('change', () => loadAdminLogs());
  let logSearchTimer = null;
  $('#log-search').addEventListener('input', () => {
    clearTimeout(logSearchTimer);
    logSearchTimer = setTimeout(() => loadAdminLogs(), 260);
  });
  $('#btn-refresh-logs').addEventListener('click', () => loadAdminLogs());
  $('#btn-clear-logs').addEventListener('click', () => confirmClearLogs());

  $('#btn-check-update').addEventListener('click', () => requestUpdateCheck());
  $('#btn-install-update').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    await installUpdateFlow((snapshot) => renderUpdate(snapshot));
  });

  wirePasswordForm();

  let dragDepth = 0;
  const dragsFiles = (event) => Boolean(event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files'));

  window.addEventListener('dragenter', (event) => {
    if (state.view !== 'files' || !state.path || !dragsFiles(event)) return;
    dragDepth += 1;
    $('#drop-hint').hidden = false;
  });
  // Evitamos siempre que el navegador abra el archivo soltado: fuera de una
  // carpeta válida simplemente no hacemos nada.
  window.addEventListener('dragover', (event) => {
    if (dragsFiles(event)) event.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $('#drop-hint').hidden = true;
  });
  window.addEventListener('drop', (event) => {
    if (!dragsFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    const active = !$('#drop-hint').hidden;
    $('#drop-hint').hidden = true;
    if (!active) return;
    uploadFiles(event.dataTransfer.files);
  });
}

/* --------------------------------- arranque -------------------------------- */

function applyTheme(theme, persist = false) {
  const value = theme === 'light' ? 'light' : 'dark';
  state.theme = value;
  document.documentElement.dataset.theme = value;
  const toggle = $('#theme-toggle');
  if (toggle) {
    toggle.innerHTML = icon(value === 'dark' ? 'sun' : 'moon');
    toggle.title = value === 'dark' ? 'Pasar al tema claro' : 'Pasar al tema oscuro';
  }
  if (persist) {
    try {
      localStorage.setItem('mycloud-theme', value);
    } catch {
      /* navegación privada */
    }
  }
}

function preferredTheme(session) {
  try {
    const stored = localStorage.getItem('mycloud-theme');
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* sin almacenamiento */
  }
  return session?.theme === 'light' ? 'light' : 'dark';
}

function applySession(session) {
  state.session = session;
  state.user = session.user || null;
  state.permissions = session.user?.permissions || [];
  state.platform = session.platform || '';
  state.platformLabel = session.platformLabel || '';
  state.hostname = session.hostname || '';

  const name = state.user?.name || state.user?.username || 'Invitado';
  $('#user-name').textContent = name;
  $('#user-avatar').textContent = initials(name);
  $('#user-sub').textContent = state.user
    ? `${ROLE_LABEL[state.user.role] || state.user.role} · ${KIND_LABEL[state.user.kind] || state.user.kind}`
    : '';

  // Elementos que dependen del permiso
  $$('[data-permission]').forEach((node) => {
    node.hidden = !can(node.dataset.permission);
  });
  for (const selector of ['#btn-new-folder', '#btn-upload']) {
    const node = $(selector);
    if (node) node.hidden = !can('files:write');
  }
  applyTheme(preferredTheme(session));
}

function start(session) {
  applySession(session);
  $('#boot').hidden = true;
  $('#shell').hidden = false;
  wireEvents();
  loadDrives().then(() => route());
  if (can('system:manage')) {
    // Si hay una versión nueva, se ofrece instalarla desde la propia app.
    setTimeout(() => checkUpdateNow(true), 1200);
  }
}

/** Vuelve a leer la sesión (por ejemplo tras abrir o cerrar el acceso a la red). */
async function refreshSession() {
  try {
    const session = await fetch('/api/session', { credentials: 'same-origin' }).then((response) => response.json());
    applySession(session);
    loadSettings();
  } catch (error) {
    toast(`No se pudo recargar la sesión: ${error.message}`, 'error');
  }
}

async function main() {
  let session;
  try {
    session = await fetch('/api/session', { credentials: 'same-origin' }).then((response) => response.json());
  } catch {
    $('#boot').innerHTML = '<p>No se pudo conectar con el servidor.</p>';
    return;
  }
  if (!session.configured) {
    location.replace('/login.html?setup=1');
    return;
  }
  if (!session.authenticated) {
    location.replace('/login.html');
    return;
  }
  start(session);
}

main();
