'use strict';

const KEY = 'agenda-data';
const DEFAULT_GROUPS = () => [
  { id: 'g-casa', name: '🏠 Casa', color: '#19d3da' },
  { id: 'g-escuela', name: '🎓 Escuela', color: '#d9b25f' },
  { id: 'g-trabajo', name: '💼 Trabajo', color: '#ff2d95' },
];
const EMPTY = () => ({ items: [], notes: [], groups: DEFAULT_GROUPS(), notified: {} });

const ITEM_DEFAULTS = () => ({
  kind: 'task', title: '', date: '', time: '', repeat: 'none', every: 1,
  days: [], remind: '', notes: '', done: false, doneDates: {}, group: '',
});

// Convierte datos de la versión anterior (events/tasks) al modelo unificado "items"
function normalize(raw) {
  const s = Object.assign(EMPTY(), raw);
  if (Array.isArray(raw.events) || Array.isArray(raw.tasks)) {
    for (const e of raw.events || []) s.items.push({ ...e, kind: 'event' });
    for (const t of raw.tasks || []) s.items.push({ ...t, kind: 'task', remind: t.time ? '0' : '' });
    delete s.events;
    delete s.tasks;
  }
  s.items = s.items.map((i) => ({ ...ITEM_DEFAULTS(), ...i, remind: i.remind ?? '' }));
  return s;
}

function load() {
  try {
    return normalize(JSON.parse(localStorage.getItem(KEY)) || {});
  } catch {
    return normalize({});
  }
}
const state = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(state));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const REMIND_OPTS = [
  ['', 'Sin recordatorio'], ['0', 'A la hora'], ['10', '10 minutos antes'],
  ['30', '30 minutos antes'], ['60', '1 hora antes'], ['1440', '1 día antes'],
];
const KIND_OPTS = [['task', '✅ Tarea'], ['event', '📅 Evento']];
const REPEAT_OPTS = [
  ['none', 'No se repite'], ['daily', 'Cada cierto número de días'],
  ['weekly', 'Días de la semana'], ['monthly', 'Cada mes'],
];
const WEEK = [[1, 'L'], [2, 'M'], [3, 'X'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']];
const WEEK_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const TITLES = { today: 'Hoy', calendar: 'Calendario', pending: 'Pendientes', notes: 'Notas' };

let view = 'today';
let editing = null;
let filter = ''; // id de grupo activo; '' = todos

const groupById = (id) => state.groups.find((g) => g.id === id);
const visibleItems = () => (filter ? state.items.filter((i) => i.group === filter) : state.items);
let calMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);

const $ = (s) => document.querySelector(s);

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node[k] = v;
  }
  node.append(...children.filter((c) => c != null));
  return node;
}

/* ---------- Fechas ---------- */
const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toDate = (key, time) => new Date(`${key}T${time || '00:00'}`);
const addDays = (key, n) => { const d = toDate(key); d.setDate(d.getDate() + n); return dateKey(d); };
const diffDays = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
const todayKey = () => dateKey(new Date());
const shortDate = (key) => toDate(key).toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
let calSel = todayKey();

function dayLabel(key) {
  const base = toDate(key).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  if (key === todayKey()) return `Hoy · ${base}`;
  if (key === addDays(todayKey(), 1)) return `Mañana · ${base}`;
  return base;
}

/* ---------- Recurrencia ---------- */
function occursOn(it, key) {
  if (!it.date) return false;
  if (it.repeat === 'none') return it.date === key;
  if (key < it.date) return false;
  const d = toDate(key);
  switch (it.repeat) {
    case 'daily':
      return diffDays(it.date, key) % Math.max(1, it.every) === 0;
    case 'weekly':
      return (it.days.length ? it.days : [toDate(it.date).getDay()]).includes(d.getDay());
    case 'monthly': {
      const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      return d.getDate() === Math.min(toDate(it.date).getDate(), dim);
    }
  }
  return false;
}

function describeRepeat(it) {
  if (it.repeat === 'daily') return it.every <= 1 ? 'Todos los días' : `Cada ${it.every} días`;
  if (it.repeat === 'weekly') {
    const days = it.days.length ? it.days : [toDate(it.date).getDay()];
    const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d));
    return 'Cada ' + order.map((d) => WEEK_NAMES[d]).join(', ');
  }
  if (it.repeat === 'monthly') return `Cada mes el día ${toDate(it.date).getDate()}`;
  return '';
}

const occurrencesOn = (key) =>
  visibleItems().filter((i) => occursOn(i, key)).sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));

const isDone = (it, key) => (it.repeat === 'none' ? it.done : !!it.doneDates[key]);
function setDone(it, key, value) {
  if (it.repeat === 'none') it.done = value;
  else if (value) it.doneDates[key] = true;
  else delete it.doneDates[key];
}

/* ---------- Render ---------- */
const emptyMsg = (text) => el('p', { class: 'empty' }, text);
const section = (text, cls = '') => el('h3', { class: 'day ' + cls }, text);

function card(it, key, opts = {}) {
  const isTask = it.kind === 'task';
  const hasCheck = isTask && key !== null;
  const done = hasCheck && isDone(it, key);
  const late = isTask && it.repeat === 'none' && it.date && !it.done && it.date < todayKey();

  const meta = [];
  if (opts.showDate && key) meta.push('📅 ' + shortDate(key));
  if (it.time) meta.push('🕒 ' + it.time);
  if (it.repeat !== 'none') meta.push('🔁 ' + describeRepeat(it));
  if (isTask && it.repeat === 'none' && it.date && !opts.showDate) {
    meta.push((late ? '⚠️ Venció el ' : '⏳ Límite: ') + shortDate(it.date));
  }

  let check = null;
  if (hasCheck) {
    check = el('input', {
      type: 'checkbox', checked: done,
      onclick: (e) => e.stopPropagation(),
      onchange: (e) => { setDone(it, key, e.target.checked); save(); render(); },
    });
  }
  const group = groupById(it.group);
  const tag = group ? el('span', { class: 'tag', style: `--c:${group.color}` }, group.name) : null;
  const node = el('div', { class: `card ${it.kind}${done ? ' done' : ''}${late ? ' late' : ''}`, onclick: () => openItemForm(it) },
    check,
    el('div', { class: 'body' },
      el('div', { class: 'name' }, (isTask ? '' : '📅 ') + it.title),
      tag,
      meta.length ? el('div', { class: 'meta' }, meta.join('  ·  ')) : null,
      it.notes ? el('div', { class: 'meta' }, it.notes) : null));
  if (group && !late) node.style.borderLeftColor = group.color;
  return node;
}

function renderToday() {
  const box = $('#view-today');
  box.replaceChildren();
  const today = todayKey();
  const list = occurrencesOn(today);
  const tasks = list.filter((i) => i.kind === 'task');
  const doneCount = tasks.filter((i) => isDone(i, today)).length;

  const hero = el('div', { class: 'hero' },
    el('div', { class: 'date' }, toDate(today).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })),
    el('div', { class: 'summary' }, tasks.length ? `${doneCount} de ${tasks.length} tareas hechas` : 'Sin tareas para hoy'));
  if (tasks.length) hero.append(el('progress', { max: tasks.length, value: doneCount }));
  box.append(hero);

  const overdue = visibleItems()
    .filter((i) => i.kind === 'task' && i.repeat === 'none' && i.date && i.date < today && !i.done)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (overdue.length) {
    box.append(section('⚠️ Atrasadas', 'late'));
    overdue.forEach((i) => box.append(card(i, i.date)));
  }

  box.append(section('Para hoy'));
  if (!list.length) box.append(emptyMsg('Nada programado para hoy 🎉'));
  const pending = list.filter((i) => !(i.kind === 'task' && isDone(i, today)));
  const finished = list.filter((i) => i.kind === 'task' && isDone(i, today));
  [...pending, ...finished].forEach((i) => box.append(card(i, today)));

  const upcoming = [];
  for (let n = 1; n <= 7; n++) {
    const k = addDays(today, n);
    visibleItems().filter((i) => i.repeat === 'none' && occursOn(i, k) && !i.done)
      .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'))
      .forEach((i) => upcoming.push([k, i]));
  }
  if (upcoming.length) {
    box.append(section('Próximos 7 días'));
    upcoming.forEach(([k, i]) => box.append(card(i, k, { showDate: true })));
  }

  const noDate = visibleItems().filter((i) => i.kind === 'task' && i.repeat === 'none' && !i.date && !i.done).length;
  if (noDate) {
    box.append(el('button', { class: 'link', onclick: () => go('pending') }, `📋 ${noDate} pendiente${noDate > 1 ? 's' : ''} sin fecha`));
  }
}

function renderCalendar() {
  const box = $('#view-calendar');
  box.replaceChildren();
  const y = calMonth.getFullYear();
  const m = calMonth.getMonth();
  const shift = (n) => { calMonth = new Date(y, m + n, 1); renderCalendar(); };

  box.append(el('div', { class: 'cal-head' },
    el('button', { class: 'icon dark', onclick: () => shift(-1), ariaLabel: 'Mes anterior' }, '‹'),
    el('strong', {}, calMonth.toLocaleDateString('es', { month: 'long', year: 'numeric' })),
    el('button', { class: 'icon dark', onclick: () => shift(1), ariaLabel: 'Mes siguiente' }, '›')));

  const grid = el('div', { class: 'cal-grid' });
  ['L', 'M', 'M', 'J', 'V', 'S', 'D'].forEach((d) => grid.append(el('div', { class: 'dow' }, d)));
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  for (let i = 0; i < lead; i++) grid.append(el('div'));
  const dim = new Date(y, m + 1, 0).getDate();
  const today = todayKey();
  for (let d = 1; d <= dim; d++) {
    const key = `${y}-${pad(m + 1)}-${pad(d)}`;
    const occ = occurrencesOn(key);
    const dots = el('div', { class: 'dots' },
      ...occ.slice(0, 3).map((i) => el('i', { class: i.kind })));
    grid.append(el('button', {
      class: 'day-cell' + (key === today ? ' today' : '') + (key === calSel ? ' selected' : ''),
      onclick: () => { calSel = key; renderCalendar(); },
    }, String(d), dots));
  }
  box.append(grid);

  box.append(section(dayLabel(calSel)));
  const list = occurrencesOn(calSel);
  if (!list.length) box.append(emptyMsg('Nada este día. Toca + para agregar.'));
  list.forEach((i) => box.append(card(i, calSel)));
}

function renderPending() {
  const box = $('#view-pending');
  box.replaceChildren();
  const tasks = visibleItems().filter((i) => i.kind === 'task' && i.repeat === 'none');
  const dated = tasks.filter((i) => i.date && !i.done).sort((a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')));
  const undated = tasks.filter((i) => !i.date && !i.done);
  const recurring = visibleItems().filter((i) => i.repeat !== 'none');
  const finished = tasks.filter((i) => i.done);

  if (!dated.length && !undated.length && !recurring.length && !finished.length) {
    return box.append(emptyMsg('No hay pendientes. Toca + para agregar uno.'));
  }
  const block = (title, items, keyOf) => {
    if (!items.length) return;
    box.append(section(title));
    items.forEach((i) => box.append(card(i, keyOf(i))));
  };
  block('⏳ Con fecha límite', dated, (i) => i.date);
  block('📋 Sin fecha', undated, () => '');
  block('🔁 Repetitivas', recurring, () => null);
  block('✔️ Completadas', finished, (i) => i.date || '');
  if (finished.length) {
    box.append(el('button', {
      class: 'link',
      onclick: () => {
        if (!confirm('¿Borrar todas las tareas completadas?')) return;
        state.items = state.items.filter((i) => !(i.kind === 'task' && i.repeat === 'none' && i.done));
        save();
        render();
      },
    }, 'Borrar completadas'));
  }
}

function renderNotes() {
  const box = $('#view-notes');
  box.replaceChildren();
  if (!state.notes.length) return box.append(emptyMsg('No hay notas. Toca + para agregar una.'));
  for (const n of [...state.notes].sort((a, b) => b.updated - a.updated)) {
    box.append(
      el('div', { class: 'card', onclick: () => openNoteForm(n) },
        el('div', { class: 'body' },
          el('div', { class: 'name' }, n.title),
          n.body ? el('div', { class: 'meta' }, n.body.length > 140 ? n.body.slice(0, 140) + '…' : n.body) : null))
    );
  }
}

function renderFilters() {
  const bar = $('#filters');
  bar.hidden = view === 'notes' || !state.groups.length;
  const chip = (id, label, color) => el('button', {
    class: 'fchip' + (filter === id ? ' active' : '') + (color ? ' grp' : ''),
    style: color ? `--c:${color}` : '',
    onclick: () => { filter = id; render(); },
  }, label);
  bar.replaceChildren(chip('', 'Todos'), ...state.groups.map((g) => chip(g.id, g.name, g.color)));
}

function render() {
  if (filter && !groupById(filter)) filter = '';
  renderFilters();
  $('#title').textContent = TITLES[view];
  for (const v of Object.keys(TITLES)) $(`#view-${v}`).hidden = v !== view;
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  renderToday();
  renderCalendar();
  renderPending();
  renderNotes();
}

function go(v) {
  view = v;
  render();
  window.scrollTo(0, 0);
}

/* ---------- Formularios ---------- */
function select(name, opts, value) {
  const s = el('select', { name }, ...opts.map(([v, l]) => el('option', { value: v }, l)));
  s.value = value;
  return s;
}
function field(text, input) {
  return el('label', { class: 'field' }, el('span', {}, text), input);
}

// En pantallas táctiles no enfoca el primer campo: evita que el teclado se abra solo y tape el formulario
function showDialog() {
  $('#dialog').showModal();
  if (matchMedia('(pointer: coarse)').matches) document.activeElement?.blur();
}

function openItemForm(item, defaults = {}) {
  editing = { type: 'item', item };
  const v = { ...ITEM_DEFAULTS(), ...defaults, ...(item || {}) };
  $('#dialog-title').textContent = item ? 'Editar actividad' : 'Nueva actividad';
  $('#btn-delete').hidden = !item;

  const title = el('input', { name: 'title', type: 'text', required: true, value: v.title, autocomplete: 'off' });
  const kind = select('kind', KIND_OPTS, v.kind);
  const repeat = select('repeat', REPEAT_OPTS, v.repeat);
  const date = el('input', { name: 'date', type: 'date', value: v.date });
  const every = el('input', { name: 'every', type: 'number', min: 1, value: v.every });
  const days = el('div', { class: 'chips' }, ...WEEK.map(([n, l]) =>
    el('label', { class: 'chip' },
      el('input', { type: 'checkbox', name: 'wd', value: n, checked: v.days.includes(n) }),
      el('span', {}, l))));
  const time = el('input', { name: 'time', type: 'time', value: v.time });
  const remind = select('remind', REMIND_OPTS, v.remind);
  const notes = el('textarea', { name: 'notes', value: v.notes });
  const group = select('group', [['', 'Sin grupo'], ...state.groups.map((g) => [g.id, g.name])], v.group);
  if (!item && !defaults.group && filter) group.value = filter;

  const dateF = field('', date);
  const everyF = field('Repetir cada cuántos días', every);
  const daysF = field('Días de la semana (si no eliges, se usa el de la fecha de inicio)', days);
  const remindF = field('Recordatorio', remind);

  const sync = () => {
    const rep = repeat.value;
    everyF.hidden = rep !== 'daily';
    daysF.hidden = rep !== 'weekly';
    dateF.firstChild.textContent = rep !== 'none' ? 'Empieza el' : kind.value === 'event' ? 'Fecha' : 'Fecha límite (opcional)';
    date.required = rep !== 'none' || kind.value === 'event';
    remindF.hidden = !time.value;
  };
  [kind, repeat, time].forEach((x) => x.addEventListener('input', sync));
  sync();

  $('#fields').replaceChildren(
    field('Título', title), field('Grupo', group), field('Tipo', kind), field('Repetición', repeat),
    dateF, everyF, daysF, field('Hora (opcional)', time), remindF, field('Notas', notes));
  showDialog();
}

function openNoteForm(note = null) {
  editing = { type: 'note', item: note };
  $('#dialog-title').textContent = note ? 'Editar nota' : 'Nueva nota';
  $('#btn-delete').hidden = !note;
  $('#fields').replaceChildren(
    field('Título', el('input', { name: 'title', type: 'text', required: true, value: note?.title ?? '', autocomplete: 'off' })),
    field('Contenido', el('textarea', { name: 'body', value: note?.body ?? '' })));
  showDialog();
}

function openGroupForm(group = null) {
  editing = { type: 'group', item: group };
  $('#dialog-title').textContent = group ? 'Editar grupo' : 'Nuevo grupo';
  $('#btn-delete').hidden = !group;
  $('#fields').replaceChildren(
    field('Nombre (puedes usar un emoji)', el('input', { name: 'title', type: 'text', required: true, value: group?.name ?? '', autocomplete: 'off' })),
    field('Color', el('input', { name: 'color', type: 'color', value: group?.color ?? '#8b5cf6' })));
  showDialog();
}

function openGroups() {
  const list = $('#groups-list');
  list.replaceChildren();
  if (!state.groups.length) list.append(emptyMsg('Aún no tienes grupos.'));
  for (const g of state.groups) {
    const n = state.items.filter((i) => i.group === g.id).length;
    list.append(el('div', { class: 'group-row', onclick: () => { $('#groups-dialog').close(); openGroupForm(g); } },
      el('span', { class: 'swatch', style: `background:${g.color};color:${g.color}` }),
      el('span', { class: 'gname' }, g.name),
      el('span', { class: 'meta' }, `${n} actividad${n === 1 ? '' : 'es'}`)));
  }
  if (!$('#groups-dialog').open) $('#groups-dialog').showModal();
}
$('#btn-groups').addEventListener('click', openGroups);
$('#btn-groups-close').addEventListener('click', () => $('#groups-dialog').close());
$('#btn-group-new').addEventListener('click', () => { $('#groups-dialog').close(); openGroupForm(); });

$('#form').addEventListener('submit', (e) => {
  e.preventDefault();
  const { type, item } = editing;
  const f = new FormData(e.target);
  if (type === 'group') {
    const g = item || { id: uid() };
    Object.assign(g, { name: f.get('title').trim(), color: f.get('color') });
    if (!item) state.groups.push(g);
    save();
    $('#dialog').close();
    render();
    openGroups();
    return;
  }
  let target;
  if (type === 'note') {
    target = item || { id: uid() };
    Object.assign(target, { title: f.get('title').trim(), body: f.get('body'), updated: Date.now() });
    if (!item) state.notes.push(target);
  } else {
    const data = {
      kind: f.get('kind'), title: f.get('title').trim(), date: f.get('date'), time: f.get('time'),
      repeat: f.get('repeat'), every: Math.max(1, parseInt(f.get('every'), 10) || 1),
      days: f.getAll('wd').map(Number), remind: f.get('remind'), notes: f.get('notes'), group: f.get('group'),
    };
    if (data.repeat === 'weekly' && !data.days.length) data.days = [toDate(data.date).getDay()];
    if (data.repeat !== 'weekly') data.days = [];
    if (!data.time) data.remind = '';
    target = item || { ...ITEM_DEFAULTS(), id: uid() };
    if (item && item.repeat !== data.repeat) { target.done = false; target.doneDates = {}; }
    Object.assign(target, data);
    if (!item) state.items.push(target);
  }
  // Si cambió fecha/hora/recordatorio debe poder volver a notificar
  for (const k of Object.keys(state.notified)) if (k.startsWith(target.id + ':')) delete state.notified[k];
  save();
  $('#dialog').close();
  render();
  checkReminders();
});

$('#btn-cancel').addEventListener('click', () => {
  $('#dialog').close();
  if (editing.type === 'group') openGroups();
});
$('#btn-delete').addEventListener('click', () => {
  const { type, item } = editing;
  if (type === 'group') {
    if (!confirm('¿Eliminar este grupo? Sus actividades se conservan sin grupo.')) return;
    state.groups = state.groups.filter((g) => g.id !== item.id);
    state.items.forEach((i) => { if (i.group === item.id) i.group = ''; });
    save();
    $('#dialog').close();
    render();
    openGroups();
    return;
  }
  const recurring = type === 'item' && item.repeat !== 'none';
  if (!confirm(recurring ? 'Se eliminarán todas las repeticiones. ¿Continuar?' : '¿Eliminar este elemento?')) return;
  const list = type === 'note' ? 'notes' : 'items';
  state[list] = state[list].filter((x) => x.id !== item.id);
  save();
  $('#dialog').close();
  render();
});

$('#fab').addEventListener('click', () => {
  if (view === 'notes') openNoteForm();
  else if (view === 'today') openItemForm(null, { date: todayKey() });
  else if (view === 'calendar') openItemForm(null, { date: calSel });
  else openItemForm(null);
});
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));

/* ---------- Respaldo ---------- */
$('#btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `agenda-${todayKey()}.json` });
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#file-import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const hasItems = Array.isArray(data.items) || Array.isArray(data.events) || Array.isArray(data.tasks);
    if (!hasItems || !Array.isArray(data.notes)) throw new Error();
    if (!confirm('Esto reemplazará tus datos actuales. ¿Continuar?')) return;
    Object.assign(state, normalize(data));
    save();
    render();
  } catch {
    alert('El archivo no es un respaldo válido.');
  }
});

/* ---------- Notificaciones ---------- */
const notifBtn = $('#btn-notif');
function updateNotifBtn() {
  notifBtn.hidden = !('Notification' in window) || Notification.permission !== 'default';
}
notifBtn.addEventListener('click', async () => {
  await Notification.requestPermission();
  updateNotifBtn();
  checkReminders();
});

async function notify(title, body, tag) {
  const opts = { body, tag, icon: 'icon-192.png', badge: 'icon-192.png' };
  const reg = await navigator.serviceWorker?.ready;
  if (reg) reg.showNotification(title, opts);
  else new Notification(title, opts);
}

function checkReminders() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const now = Date.now();
  const today = todayKey();
  let changed = false;
  // Hoy ±: cubre recordatorios "1 día antes" y avisos que vencieron con la app cerrada
  for (const k of [addDays(today, -1), today, addDays(today, 1), addDays(today, 2)]) {
    for (const it of state.items) {
      if (!it.time || it.remind === '' || !occursOn(it, k)) continue;
      if (it.kind === 'task' && isDone(it, k)) continue;
      const at = toDate(k, it.time).getTime() - Number(it.remind) * 60000;
      const nk = `${it.id}:${k}:${it.remind}`;
      if (at <= now && now - at < 86400000 && !state.notified[nk]) {
        state.notified[nk] = now;
        changed = true;
        notify((it.kind === 'task' ? '✅ ' : '📅 ') + it.title, `${shortDate(k)} ${it.time}`, nk);
      }
    }
  }
  for (const [k, v] of Object.entries(state.notified)) {
    if (typeof v !== 'number' || v < now - 3 * 86400000) { delete state.notified[k]; changed = true; }
  }
  if (changed) save();
}

setInterval(checkReminders, 30000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (!$('#dialog').open) { calSel = calSel || todayKey(); render(); }
  checkReminders();
});

/* ---------- Inicio ---------- */
if ('serviceWorker' in navigator) {
  // Si ya había una versión instalada, recarga una vez cuando llegue la nueva para no quedar con archivos mezclados
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloaded) { reloaded = true; location.reload(); }
  });
  navigator.serviceWorker.register('sw.js').then((reg) => reg.update());
}
updateNotifBtn();
render();
checkReminders();
