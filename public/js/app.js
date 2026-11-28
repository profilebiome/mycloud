/* MyCloud — cliente del panel de archivos */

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
  view: 'files',
  path: '',
  parent: null,
  entries: [],
  drives: [],
  shares: [],
  hostname: '',
  platform: '',
  sort: { key: 'name', dir: 1 },
  filter: '',
  loading: false,
};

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
    setView('shares');
    loadShares();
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
    list.append(el('div', { class: 'file-sub', text: 'No se detectaron discos' }));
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
        text: drive.free != null ? `${formatBytes(drive.free)} libres` : '—',
      }),
    );
    btn.append(meta);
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

    actions.append(
      iconButton('share', 'Compartir', () => openShareModal(entry)),
      iconButton('edit', 'Renombrar', () => openRenameModal(entry)),
      iconButton('trash', 'Eliminar', () => openDeleteModal(entry), 'danger'),
    );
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

/* -------------------------------- ajustes --------------------------------- */

function loadSettings() {
  $('#settings-base').textContent = state.session?.baseUrl || location.origin;
  const platformNames = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
  const platform = platformNames[state.platform || state.session?.platform] || state.platform || state.session?.platform || 'Desconocido';
  $('#settings-host').textContent = state.hostname ? `${state.hostname} · ${platform}` : platform;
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

function start(session) {
  state.session = session;
  $('#boot').hidden = true;
  $('#shell').hidden = false;
  $('#user-name').textContent = session.user?.name || 'Administrador';
  wireEvents();
  loadDrives().then(() => route());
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
