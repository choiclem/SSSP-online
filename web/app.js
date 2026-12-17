// SSSP Generator (browser version): keeps the form, lays the document out as
// A4 pages in the preview frame, and prints them to PDF with the browser.
// Data and logins are on Supabase (db.js). Every visit starts a new SSSP.
import * as db from './db.js';
import { SCHEDULER_URL } from './config.js';
import { buildContext, buildSections, fillContents, rescueText } from './render/context.js';
import { layoutDocument } from './pages.js';
import { initManage } from './manage.js';
import { TRADES, techTrade, jsaTrade, techFitsJsa } from './render/trade.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const STORE_KEY = 'sssp-generator-state-v1';

let data = null; // settings, managers, technicians, jsas, defaults
let state = null;
// ---------- helpers ----------
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, path, v) {
  const ks = path.split('.');
  let o = obj;
  for (const k of ks.slice(0, -1)) o = o[k] && typeof o[k] === 'object' ? o[k] : (o[k] = {});
  o[ks[ks.length - 1]] = v;
}
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmtDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
};
// "2026-12-14T23:30:00Z" → "15/12/2026" (the day here, not in UTC)
const dayOf = (iso) => {
  const d = new Date(iso || '');
  if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return fmtDate(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
};
const addDays = (iso, n) => {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};
// The form isn't kept between visits: opening the app always starts a new SSSP.
// "dirty" = changed since it was started or last downloaded, so leaving the
// page (or pressing New) asks first instead of losing work silently.
let dirty = false;
const save = () => (dirty = true);
window.addEventListener('beforeunload', (e) => {
  if (!dirty) return;
  e.preventDefault();
  e.returnValue = '';
});
// Coming back with the browser's Back button can show the old page as it was
// (back/forward cache): load it again so it starts a new SSSP too.
// (Leaving was already agreed to, so don't ask again.)
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  dirty = false;
  location.reload();
});
// PM box: free text, "Clem Choi / Jane Smith". Same split as the server.
const splitNames = (text) =>
  String(text || '')
    .split(/\s*(?:\/|&|,|;|\n|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
const sameName = (a, b) => a.toLowerCase().replace(/\s+/g, ' ') === b.toLowerCase().replace(/\s+/g, ' ');
// Typed PM names, each with the saved PM it matches (or null).
const pmPeople = () => splitNames(state.pm.names).map((name) => ({ name, saved: data.managers.find((m) => sameName(m.name, name)) || null }));
const sigUrl = (s) => s || ''; // signatures are stored as images (data: URLs)

// Bumped whenever the lists are reloaded (a JSA, technician or signature
// changed), so the preview is rebuilt even if the form is the same.
let dataVersion = 0;
async function loadData() {
  data = await db.loadData();
  dataVersion++;
  document.dispatchEvent(new Event('sssp:data')); // the Manage windows pick up new items
}
// ---------- form binding ----------
function readInput(el) {
  if (el.type === 'checkbox') return el.checked;
  if (el.dataset.kind === 'lines') return el.value.split('\n');
  return el.value;
}
function writeInput(el, v) {
  if (el.type === 'checkbox') el.checked = !!v;
  else if (el.dataset.kind === 'lines') el.value = (v || []).join('\n');
  else el.value = v == null ? '' : v;
}

// JSA sign date: blank in the saved form means "same as the SSSP date", so it
// follows the SSSP date until a different date is picked. The box always
// shows the date that will print.
function normalizeJsaDate() {
  if (state.jsaSignDate === state.project.date) state.jsaSignDate = '';
}
function showJsaDate(force) {
  const own = !!state.jsaSignDate;
  const input = fieldInput('jsaSignDate');
  // don't change the box under someone typing in it
  if (input && (force || document.activeElement !== input)) input.value = state.jsaSignDate || state.project.date || '';
  $('#jsa-date-hint').textContent = own ? 'its own date' : 'same as the SSSP date';
  $('#jsa-date-reset').hidden = !own;
}
$('#jsa-date-reset').addEventListener('click', () => setField('jsaSignDate', ''));
// cleared by hand: show the SSSP date again once the box is left
$('.side [data-path="jsaSignDate"]').addEventListener('blur', () => showJsaDate(true));

function bindInputs() {
  for (const el of $$('[data-path]')) {
    const handler = () => {
      setPath(state, el.dataset.path, readInput(el));
      if (el.dataset.path === 'jsaSignDate') normalizeJsaDate();
      if (el.dataset.path === 'jsaSignDate' || el.dataset.path === 'project.date') showJsaDate();
      save();
      if (el.dataset.path.startsWith('pm.')) renderPm();
      if (el.dataset.path === 'project.date') renderTechs();
      updateMessages();
      schedulePreview();
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  }
}
function fillInputs() {
  for (const el of $$('[data-path]')) writeInput(el, getPath(state, el.dataset.path));
  syncPmRows();
  showJsaDate();
}

// ---------- project manager(s) ----------
function renderPm() {
  const people = pmPeople();
  // saved PMs not in the box yet: one click adds them
  const typed = new Set(people.filter((p) => p.saved).map((p) => p.saved.id));
  const others = data.managers.filter((m) => !typed.has(m.id));
  $('#pm-chips').innerHTML = others.map((m) => `<button type="button" class="chip" data-add-pm="${esc(m.name)}">+ ${esc(m.name)}</button>`).join('');
  // one signature card per PM; signing saves the name and signature for next time
  const upload = (name) => `<button class="btn small" data-upload-pm="${esc(name)}" title="Upload a signature image (PNG or JPG)">Upload</button>`;
  const card = ({ name, saved: m }) => {
      if (m && m.signature)
        return `<div class="sig-card"><img src="${sigUrl(m.signature)}" alt="signature"><div class="grow"><b>${esc(m.name)}</b><div class="hint">Saved signature</div></div>
          <span class="sig-btns"><button class="btn small" data-sign-pm="${esc(name)}">Sign again</button>${upload(name)}</span></div>`;
      if (m)
        return `<div class="sig-card"><div class="grow"><b>${esc(m.name)}</b><div class="hint">No signature yet. Sign or upload one and it is reused.</div></div>
          <span class="sig-btns"><button class="btn small primary" data-sign-pm="${esc(name)}">Sign</button>${upload(name)}</span></div>`;
      return `<div class="sig-card"><div class="grow"><b>${esc(name)}</b><div class="hint">New PM. Sign or upload once to save them for next time.</div></div>
        <span class="sig-btns"><button class="btn small primary" data-sign-pm="${esc(name)}">Sign</button>${upload(name)}</span></div>`;
  };
  const many = pmRows.length > 1;
  $('#pm-sigs').innerHTML = pmRows
    .map((row, i) => {
      const names = splitNames(row);
      if (names.length) return names.map((name) => card({ name, saved: data.managers.find((m) => sameName(m.name, name)) || null })).join('');
      // an added box with no name yet
      if (!many) return '';
      return `<div class="sig-card"><div class="grow"><b>PM ${i + 1}</b><div class="hint">Type the name above, or click Sign and enter it there.</div></div>
        <button class="btn small primary" data-sign-pm-row="${i}">Sign</button></div>`;
    })
    .join('');
  const first = people[0];
  const savedPhones = people.map((p) => p.saved && p.saved.phone).filter(Boolean);
  $('#pm-phone').placeholder = savedPhones.join(' / ') || 'Phone number';
  for (const el of $$('.pm-ph')) el.placeholder = first ? first.name : '';
  const firstPhone = (first && first.saved && first.saved.phone) || (people.length === 1 ? state.pm.phone : '');
  for (const el of $$('.pm-ph-phone')) el.placeholder = firstPhone || '';
  $('#rescue').placeholder = rescueText(data.settings, people.map((p) => p.name).join(' / '));
}

// One box per PM: "+ Add" puts another box below, "Delete" takes one away.
// pmRows is the boxes as shown (a blank added box included); state.pm.names
// keeps the filled-in names as "A / B", which is what the document prints.
let pmRows = [''];
const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// after state.pm.names was changed some other way
function syncPmRows() {
  pmRows = splitNames(state.pm.names);
  if (!pmRows.length) pmRows = [''];
  renderPmRows();
}
function renderPmRows() {
  const many = pmRows.length > 1;
  $('#pm-rows').classList.toggle('many', many);
  $('#pm-rows').innerHTML = pmRows
    .map(
      (n, i) => `<div class="pm-row"><input class="pm-name" data-i="${i}" value="${esc(n)}" placeholder="${i ? 'Another PM' : 'Name'}" autocomplete="off" aria-label="Project Manager ${i + 1}">${
        i === 0 ? '<button type="button" class="btn small" data-pm-add title="Add another PM">+ Add</button>' : '<span></span>'
      }${many ? `<button type="button" class="btn small danger" data-pm-del="${i}" title="Take this PM off">Delete</button>` : ''}</div>`
    )
    .join('');
}
function pmChanged() {
  save();
  renderPm();
  updateMessages();
  schedulePreview();
}
function pmRowsChanged() {
  state.pm.names = pmRows.map(cleanName).filter(Boolean).join(' / ');
  pmChanged();
}
$('#pm-rows').addEventListener('input', (e) => {
  if (!e.target.matches('.pm-name')) return;
  pmRows[+e.target.dataset.i] = e.target.value;
  pmRowsChanged();
});
$('#pm-rows').addEventListener('click', (e) => {
  if (e.target.closest('[data-pm-add]')) {
    // an empty box is already there: just go to it
    const empty = pmRows.findIndex((r) => !cleanName(r));
    if (empty < 0) {
      pmRows.push('');
      renderPmRows();
      renderPm(); // its signature card
    }
    $$('#pm-rows .pm-name')[empty < 0 ? pmRows.length - 1 : empty].focus();
    return;
  }
  const del = e.target.closest('[data-pm-del]');
  if (!del) return;
  pmRows.splice(+del.dataset.pmDel, 1);
  if (!pmRows.length) pmRows = [''];
  renderPmRows();
  pmRowsChanged();
});
// Clicking a PM name in the document goes to the PM boxes.
function focusPmBox() {
  const box = $('#pm-rows').closest('details');
  box.open = true;
  const inputs = $$('#pm-rows .pm-name');
  const target = inputs.find((el) => !el.value.trim()) || inputs[0];
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  target.focus({ preventScroll: true });
}

$('#pm-chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-add-pm]');
  if (!b) return;
  const empty = pmRows.findIndex((r) => !cleanName(r));
  if (empty < 0) pmRows.push(b.dataset.addPm);
  else pmRows[empty] = b.dataset.addPm;
  renderPmRows();
  pmRowsChanged();
});

// ---------- technicians ----------
function expiryBadge(label, iso) {
  if (!iso) return `<span class="badge bad">${label}: no expiry date</span>`;
  const date = state.project.date;
  let cls = '';
  if (date && iso < date) cls = 'bad';
  else if (date && iso < addDays(date, 30)) cls = 'warn';
  return `<span class="badge ${cls}">${label} exp ${fmtDate(iso)}</span>`;
}

const tradeTag = (trade) => `<span class="badge trade ${trade}">${TRADES[trade]}</span>`;

function renderTechs() {
  const list = $('#tech-list');
  state.technicianIds = state.technicianIds.filter((id) => data.technicians.some((t) => t.id === id));
  list.innerHTML =
    data.technicians
      .map((t) => {
        const on = state.technicianIds.includes(t.id);
        const ss = t.siteSafe && t.siteSafe.held ? expiryBadge('Site Safe', t.siteSafe.expiry) : '<span class="badge bad">No Site Safe</span>';
        const mewp = t.mewp && t.mewp.held ? expiryBadge('MEWP', t.mewp.expiry) : '';
        const sig = t.signature
          ? `<img class="sig-thumb" src="${sigUrl(t.signature)}" alt="" title="Click to sign again or upload a new image" data-sign-tech="${esc(t.id)}">`
          : `<span class="sig-btns"><button class="btn small" data-sign-tech="${esc(t.id)}">Sign</button><button class="btn small" data-upload="technicians:${esc(t.id)}" title="Upload a signature image">Upload</button></span>`;
        return `<label class="pick ${on ? 'on' : ''}">
          <input type="checkbox" data-tech="${esc(t.id)}" ${on ? 'checked' : ''}>
          <div><div class="t">${esc(t.name)}</div><div class="badges">${tradeTag(techTrade(t))}${ss}${mewp}</div></div>
          <div>${sig}</div></label>`;
      })
      .join('') || '<div class="pick"><span></span><span class="hint">No technicians yet. Add one below.</span></div>';
  $('#tech-count').textContent = state.technicianIds.length ? `${state.technicianIds.length} selected` : '';
  for (const cb of $$('[data-tech]', list)) {
    cb.addEventListener('change', () => {
      const id = cb.dataset.tech;
      state.technicianIds = cb.checked ? [...state.technicianIds.filter((x) => x !== id), id] : state.technicianIds.filter((x) => x !== id);
      save();
      renderTechs();
      updateMessages();
      schedulePreview();
    });
  }
}

// ---------- JSAs ----------
function renderJsas() {
  const list = $('#jsa-list');
  state.jsaIds = state.jsaIds.filter((id) => data.jsas.some((j) => j.id === id));
  const q = $('#jsa-filter').value.trim().toLowerCase();
  const rows = data.jsas.filter((j) => !q || `${j.title} ${j.heading} ${j.task}`.toLowerCase().includes(q));
  list.innerHTML =
    rows
      .map((j) => {
        const idx = state.jsaIds.indexOf(j.id);
        return `<label class="pick ${idx >= 0 ? 'on' : ''}">
          <input type="checkbox" data-jsa="${esc(j.id)}" ${idx >= 0 ? 'checked' : ''}>
          <div><div class="t">${esc(j.title)} ${tradeTag(jsaTrade(j))}</div><div class="s">${esc(j.heading)} · ${(j.steps || []).length} steps${j.uploadedAt ? ` · <span class="up">uploaded ${dayOf(j.uploadedAt)}</span>` : ''}</div></div>
          <div class="jsa-end">${idx >= 0 ? `<span class="order">${idx + 1}</span>` : ''}<button type="button" class="del" data-del-jsa="${esc(j.id)}" title="Remove this JSA">×</button></div></label>`;
      })
      .join('') || '<div class="pick"><span></span><span class="hint">No JSA matches.</span></div>';
  $('#jsa-count').textContent = state.jsaIds.length ? `${state.jsaIds.length} selected` : '';
  for (const cb of $$('[data-jsa]', list)) {
    cb.addEventListener('change', () => {
      const id = cb.dataset.jsa;
      state.jsaIds = cb.checked ? [...state.jsaIds.filter((x) => x !== id), id] : state.jsaIds.filter((x) => x !== id);
      save();
      renderJsas();
      updateMessages();
      schedulePreview();
    });
  }
}

// Add JSAs from Word files (read here, saved to Supabase with the original
// file); remove one with ×.
async function addJsaFiles(files) {
  const added = [];
  const notes = [];
  for (const file of files) {
    if (!/\.docx$/i.test(file.name)) {
      notes.push(`${file.name}: only Word .docx files can be added`);
      continue;
    }
    try {
      let res;
      try {
        res = await db.importJsa(file);
      } catch (err) {
        if (err.code !== 'EXISTS') throw err;
        if (!confirm(`${err.message} Replace it with ${file.name}?`)) continue;
        res = await db.importJsa(file, { replace: true });
      }
      added.push(res);
      if (res.warnings && res.warnings.length) notes.push(`${res.title}: ${res.warnings.join('; ')}`);
    } catch (err) {
      notes.push(`${file.name}: ${err.message}`);
    }
  }
  if (added.length) {
    await loadData();
    for (const a of added) if (!state.jsaIds.includes(a.id)) state.jsaIds.push(a.id); // tick what was just added
    save();
    renderJsas();
    updateMessages();
    schedulePreview(0);
  }
  const ok = added.length ? [`Added and ticked: ${added.map((a) => `${a.title} (${a.steps} steps)`).join(', ')}`] : [];
  flash([...ok, ...notes], notes.length ? (added.length ? 'warn' : 'bad') : '', 7000);
}
$('#btn-jsa-add').addEventListener('click', () => {
  $('#jsa-file').value = '';
  $('#jsa-file').click();
});
$('#jsa-file').addEventListener('change', (e) => addJsaFiles([...e.target.files]));

$('#jsa-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del-jsa]');
  if (!b) return;
  e.preventDefault(); // the row is a label: don't tick it
  e.stopPropagation();
  const j = data.jsas.find((x) => x.id === b.dataset.delJsa);
  if (!j || !confirm(`Remove the JSA "${j.title}" from the list?\n\nIt is only hidden, so an admin can bring it back.`)) return;
  try {
    await db.removeJsa(j.id);
    await loadData();
    state.jsaIds = state.jsaIds.filter((x) => x !== j.id);
    save();
    renderJsas();
    updateMessages();
    schedulePreview(0);
    flash(`Removed JSA: ${j.title}`);
  } catch (err) {
    flash(err.message, 'bad');
  }
});
// ---------- signature upload ----------
let pendingUpload = null;
function pickSignatureImage(kind, id) {
  pendingUpload = { kind, id };
  $('#sig-file').value = '';
  $('#sig-file').click();
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-upload], [data-upload-pm], [data-sign-pm], [data-sign-pm-row], [data-sign-tech]');
  if (!el) return;
  // these sit inside the technician <label>: don't tick the row
  e.preventDefault();
  e.stopPropagation();
  if (el.dataset.uploadPm) return pickSignatureImage('pm', el.dataset.uploadPm);
  if (el.dataset.signPm) return signPm(el.dataset.signPm);
  if (el.dataset.signPmRow) return signPm('', +el.dataset.signPmRow);
  if (el.dataset.signTech) return signTech(el.dataset.signTech);
  const [kind, id] = el.dataset.upload.split(':');
  pickSignatureImage(kind, id);
});
$('#sig-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !pendingUpload) return;
  try {
    // a PM by name: a new name is saved as a PM, the same as signing
    if (pendingUpload.kind === 'pm') return await savePmSignature(pendingUpload.id, null, pendingUpload.id, file);
    await db.saveSignature(pendingUpload.kind, pendingUpload.id, file);
    await signatureSaved('Signature saved.');
  } catch (err) {
    flash(err.message, 'bad');
  }
});

async function signatureSaved(message) {
  await loadData();
  renderPm();
  renderTechs();
  updateMessages();
  schedulePreview(0);
  flash(message);
}
// ---------- draw a signature ----------
// One window for every signature (PMs, technicians, the new-technician form),
// like signing on paper: name, then sign on the line. The drawing is trimmed
// and saved as a PNG, the same as an uploaded image, so it is reused next time.
const signModal = $('#sign-modal');
const pad = $('#sign-pad');
const padCtx = pad.getContext('2d');
let strokes = []; // each stroke: [[x, y], ...] in CSS pixels
let drawing = null;
let signTask = null; // { title, sub, nameLabel, name, save(name, blob), upload? }

function sizePad() {
  const r = pad.getBoundingClientRect();
  const dpr = Math.max(2, window.devicePixelRatio || 1);
  pad.width = Math.round(r.width * dpr);
  pad.height = Math.round(r.height * dpr);
  padCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redrawPad();
}
function drawStroke(pts) {
  padCtx.strokeStyle = padCtx.fillStyle = '#111827';
  padCtx.lineWidth = 2.4;
  padCtx.lineCap = padCtx.lineJoin = 'round';
  padCtx.beginPath();
  if (pts.length === 1) {
    padCtx.arc(pts[0][0], pts[0][1], 1.4, 0, Math.PI * 2);
    return padCtx.fill();
  }
  // smooth: curve through the midpoints between samples
  padCtx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    padCtx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
  }
  const end = pts[pts.length - 1];
  padCtx.lineTo(end[0], end[1]);
  padCtx.stroke();
}
function redrawPad() {
  padCtx.clearRect(0, 0, pad.width, pad.height);
  strokes.forEach(drawStroke);
  pad.parentElement.classList.toggle('inked', strokes.length > 0);
}
const padPoint = (e) => {
  const r = pad.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
pad.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  pad.setPointerCapture(e.pointerId);
  drawing = [padPoint(e)];
  strokes.push(drawing);
  $('#sign-err').textContent = '';
  redrawPad();
});
pad.addEventListener('pointermove', (e) => {
  if (!drawing) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of evs.length ? evs : [e]) drawing.push(padPoint(ev));
  redrawPad();
});
for (const t of ['pointerup', 'pointercancel']) pad.addEventListener(t, () => (drawing = null));

// The drawing cut to its ink (plus a small margin), as a PNG with a clear background.
function padBlob() {
  const { width: w, height: h } = pad;
  const px = padCtx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] < 10) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0 || (x1 - x0 < 12 && y1 - y0 < 12)) return Promise.resolve(null);
  const m = 10;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m);
  x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(pad, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return new Promise((res) => out.toBlob(res, 'image/png'));
}

function openSignPad(task) {
  closeEditor(false);
  signTask = task;
  $('#sign-title').textContent = task.title;
  $('#sign-sub').textContent = task.sub || '';
  $('#sign-name-label').textContent = task.nameLabel || 'Name';
  $('#sign-name').value = task.name || '';
  $('#sign-upload').hidden = !task.upload && !task.uploadWithName;
  $('#sign-err').textContent = '';
  strokes = [];
  drawing = null;
  signModal.hidden = false;
  sizePad();
  if (!task.name) $('#sign-name').focus();
  else $('#sign-save').focus();
}
function closeSignPad() {
  signModal.hidden = true;
  signTask = null;
  strokes = [];
}
const signErr = (t) => ($('#sign-err').textContent = t);
const signName = () => $('#sign-name').value.replace(/\s+/g, ' ').trim();
async function saveSignPad() {
  const name = signName();
  if (!name) return signErr('Enter the name.');
  const blob = await padBlob();
  if (!blob) return signErr('Draw the signature in the box.');
  await runSignSave(name, blob);
}
// a drawn signature or a picked image file
async function runSignSave(name, blob) {
  const err = signErr;
  const btn = $('#sign-save');
  btn.disabled = true;
  try {
    const task = signTask;
    await task.save(name, blob);
    closeSignPad();
  } catch (e) {
    err(e.message);
  } finally {
    btn.disabled = false;
  }
}
$('#sign-save').addEventListener('click', saveSignPad);
$('#sign-clear').addEventListener('click', () => {
  strokes = [];
  redrawPad();
});
$('#sign-cancel').addEventListener('click', closeSignPad);
$('#sign-upload').addEventListener('click', () => {
  const task = signTask;
  if (task && task.uploadWithName) {
    // the image is saved under the name in the window (as Save signature does)
    if (!signName()) {
      signErr('Enter the name first.');
      return $('#sign-name').focus();
    }
    signErr('');
    $('#sign-img').value = '';
    return $('#sign-img').click();
  }
  closeSignPad();
  if (task && task.upload) task.upload();
});
$('#sign-img').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !signTask) return;
  const name = signName();
  if (!name) return signErr('Enter the name first.');
  await runSignSave(name, file);
});
$('#sign-name').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    saveSignPad();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !signModal.hidden) closeSignPad();
});
addEventListener('resize', () => !signModal.hidden && sizePad());

// A PM from the PM box. A new name is saved as a PM with the signature.
function signPm(name, row) {
  const saved = data.managers.find((m) => sameName(m.name, name));
  openSignPad({
    title: saved && saved.signature ? 'Sign again · Project Manager' : 'Sign · Project Manager',
    sub: 'Saved with the name and put on every SSSP for this PM',
    name,
    uploadWithName: true,
    save: (newName, blob) => savePmSignature(name, row, newName, blob),
  });
}
// A PM's signature, drawn or an image file. A new name is saved as a PM.
// name = the name in the PM box (blank for an added box, row = that box)
async function savePmSignature(name, row, newName, blob) {
  const target = data.managers.find((m) => sameName(m.name, newName));
  if (target) await db.saveSignature('managers', target.id, blob);
  else await db.addManager({ name: newName, phone: pmPeople().length === 1 ? state.pm.phone || '' : '' }, blob);
  // the name was corrected in the window: correct it in the PM box too
  if (name && !sameName(newName, name)) {
    state.pm.names = splitNames(state.pm.names).map((n) => (sameName(n, name) ? newName : n)).join(' / ');
    syncPmRows();
    save();
  } else if (!name) {
    if (row != null && row < pmRows.length && !cleanName(pmRows[row])) pmRows[row] = newName;
    else pmRows.push(newName);
    state.pm.names = pmRows.map(cleanName).filter(Boolean).join(' / ');
    syncPmRows();
    save();
  }
  await signatureSaved(`Signature saved for ${newName}.`);
}

// A saved technician: draw, or upload an image.
function signTech(id) {
  const t = data.technicians.find((x) => x.id === id);
  if (!t) return;
  const shown = t.signName || t.name;
  openSignPad({
    title: t.signature ? 'Sign again · Technician' : 'Sign · Technician',
    sub: `${t.name} · saved with their details and used on every JSA`,
    nameLabel: 'Name as signed',
    name: shown,
    upload: () => pickSignatureImage('technicians', id),
    save: async (name, blob) => {
      await db.saveSignature('technicians', id, blob);
      if (name !== shown) await db.editItem('technicians', id, 'signName', name);
      await signatureSaved(`Signature saved for ${t.name}.`);
    },
  });
}
// Signature drawn on the "Add technician" form, sent when the form is saved.
let newTechSig = null;
const techField = (name) => $('#tech-form').querySelector(`[name="${name}"]`);
function setNewTechSig(blob) {
  newTechSig = blob;
  const img = $('#nt-sig-preview');
  if (img.src) URL.revokeObjectURL(img.src);
  img.hidden = !blob;
  img.removeAttribute('src');
  if (blob) img.src = URL.createObjectURL(blob);
  $('#nt-draw').textContent = blob ? 'Draw again' : 'Draw signature';
}
$('#nt-draw').addEventListener('click', () => {
  const [fullName, signName, file] = ['name', 'signName', 'signature'].map(techField);
  openSignPad({
    title: 'Sign · New technician',
    sub: 'Saved with the technician when you click Save technician',
    nameLabel: 'Name as signed',
    name: signName.value.trim() || fullName.value.trim(),
    save: async (name, blob) => {
      if (!fullName.value.trim()) fullName.value = name;
      if (name !== fullName.value.trim()) signName.value = name;
      file.value = '';
      setNewTechSig(blob);
    },
  });
});
techField('signature').addEventListener('change', (e) => e.target.files.length && setNewTechSig(null));

// ---------- add technician ----------
$('#tech-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = form.querySelector('[type="submit"]');
  btn.disabled = true;
  try {
    const fields = Object.fromEntries([...new FormData(form)].filter(([, v]) => typeof v === 'string'));
    const image = techField('signature').files[0];
    const { id } = await db.addTechnician(fields, image || newTechSig);
    await loadData();
    state.technicianIds.push(id);
    save();
    form.reset();
    setNewTechSig(null);
    form.closest('details').open = false;
    renderTechs();
    updateMessages();
    schedulePreview(0);
    flash('Technician saved.');
  } catch (err) {
    flash(err.message, 'bad');
  } finally {
    btn.disabled = false;
  }
});
// ---------- messages ----------
let flashTimer = null;
function flash(text, cls = '', ms = 3000) {
  clearTimeout(flashTimer);
  $('#msg').innerHTML = [].concat(text).map((t) => `<div class="${cls}">${esc(t)}</div>`).join('');
  flashTimer = setTimeout(updateMessages, ms);
}

// ---------- opened from the scheduler ----------
// Create SSSP in the scheduler (Portal, same site) with a project dropped on it
// leaves that project's details in this browser under portal-handoff:<key> and
// opens this page with ?from=<key>. What the scheduler keeps on the project goes
// back through the portal-inbox list: the quotation details (for its VOs) and
// the day the SSSP PDF was made. An SSSP a PM starts some other way (a
// quotation dropped on Create SSSP, New, or this page opened directly) still
// reports the PDF it made, with no project: the scheduler matches it by PRO
// number or asks which project it is for.
const HANDOFF_PREFIX = 'portal-handoff:';
const INBOX_KEY = 'portal-inbox';
let fromJob = null; // { jobId, userId } while this SSSP is for a scheduler project
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
function readHandoff(userId) {
  const key = new URLSearchParams(location.search).get('from');
  if (!key) return null;
  let h = null;
  try {
    h = JSON.parse(localStorage.getItem(HANDOFF_PREFIX + key));
  } catch {}
  return h && h.kind === 'sssp' && h.userId === userId ? h : null;
}
// fill the new SSSP in; returns the lines to show once the page is up.
// withQuote: a quotation came with it (dropped on the SSSP button in the
// project's popup), read in straight after.
function applyHandoff(h, withQuote) {
  fromJob = { jobId: h.jobId, userId: h.userId };
  state.project.title = [h.num, h.name].filter(Boolean).join(' ∙ ');
  if (h.date) state.project.date = h.date;
  const ids = (h.techs || []).filter((id) => data.technicians.some((t) => t.id === id));
  if (ids.length) state.technicianIds = ids;
  document.title = `SSSP · ${h.name}`;
  const lines = [`For the scheduler project ${state.project.title}: project${h.date ? ', date (its first day on the calendar)' : ''}${ids.length ? `, ${ids.length} technician${ids.length > 1 ? 's' : ''}` : ''} filled in.${withQuote ? '' : ' Attach the quotation PDF for the rest.'}`];
  if (h.others && h.others.length) lines.push(`Not in the SSSP technician list, so not ticked: ${h.others.join(', ')}.`);
  return lines;
}
let myUserId = '';
function tellScheduler(msg) {
  const to = fromJob || (msg.type === 'sssp' && myPmId && myUserId ? { jobId: null, userId: myUserId } : null);
  if (!to) return;
  try {
    const box = JSON.parse(localStorage.getItem(INBOX_KEY) || '[]');
    box.push({ ...msg, jobId: to.jobId, userId: to.userId, at: Date.now() });
    localStorage.setItem(INBOX_KEY, JSON.stringify(box.slice(-50)));
  } catch {}
}

// Create SSSP in the scheduler with a quotation PDF dropped on it leaves the
// file in this browser's IndexedDB (portal-files) under a one-off key and
// opens this page with ?quote=<key>. The file is taken out (and deleted) here
// and read in as if attached with Attach quotation PDF. Dropped on the SSSP
// button in a project's popup, it comes with ?from= as well: the project is
// filled in first and keeps its scheduler name.
function takeQuoteFile(key) {
  return new Promise((resolve) => {
    if (!window.indexedDB) return resolve(null);
    const req = indexedDB.open('portal-files', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onerror = () => resolve(null);
    req.onsuccess = () => {
      const dbx = req.result;
      const tx = dbx.transaction('files', 'readwrite');
      const st = tx.objectStore('files');
      let rec = null;
      const get = st.get(key);
      get.onsuccess = () => {
        rec = get.result || null;
        if (rec) st.delete(key);
      };
      tx.oncomplete = () => {
        dbx.close();
        resolve(rec);
      };
      tx.onerror = tx.onabort = () => {
        dbx.close();
        resolve(null);
      };
    };
  });
}
// the file, null when there is none for this user, undefined when it never came
async function readQuoteHandoff(userId) {
  const params = new URLSearchParams(location.search);
  const key = params.get('quote');
  if (!key) return null;
  params.delete('quote'); // a reload starts a blank SSSP
  history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : ''));
  for (let i = 0; i < 10; i++) {
    const rec = await takeQuoteFile(key); // the scheduler may still be writing it
    if (rec) return rec.userId === userId && rec.file ? new File([rec.file], rec.name || 'quotation.pdf', { type: 'application/pdf' }) : null;
    await new Promise((r) => setTimeout(r, 300));
  }
  return undefined;
}

// ---------- quotation import ----------
// The PDF is read here in the browser (nothing is uploaded): client, project, workplace, the
// "Attention" contact and the Scope of Work lines; they go into the form,
// where they can be edited like anything typed.
// opts.keepTitle: the project name from the scheduler stays (PRO number and name);
// opts.lead: lines to show before what was read
async function importQuote(file, opts = {}) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return flash('Choose the quotation as a PDF.', 'bad');
  const hint = $('#quote-hint');
  const oldHint = hint.textContent;
  hint.textContent = `Reading ${file.name}…`;
  try {
    const q = await db.readQuote(file);
    const p = state.project;
    const d = data.defaults;
    const next = {
      client: q.client || p.client,
      title: opts.keepTitle && p.title.trim() ? p.title : q.project || file.name.replace(/\.pdf$/i, '').replace(/\s+/g, ' ').trim(),
      area: q.area || p.area,
      rep: q.attention || state.contractorRep,
      scope: q.scope ? (q.heading ? [q.heading, ...q.scope] : q.scope) : p.scope,
    };
    // ask once before replacing anything that was typed by hand
    const scopeNow = p.scope.join('\n').trim();
    const typed = [
      ['Client', p.client, next.client],
      ['Project', p.title, next.title],
      ['Workplace', p.area, next.area],
      ['Contractor Representative', state.contractorRep, next.rep],
      ['Scope of works', scopeNow !== d.project.scope.join('\n').trim() ? scopeNow : '', next.scope.join('\n').trim()],
    ].filter(([, now, then]) => now.trim() && now.trim() !== then.trim());
    if (typed.length && !confirm(`Replace ${typed.map((t) => t[0]).join(', ')} with what is in the quotation?`)) return;

    Object.assign(p, { client: next.client, title: next.title, area: next.area, scope: next.scope });
    state.contractorRep = next.rep;
    save();
    tellScheduler({ type: 'quote', quote: { client: q.client || '', attention: q.attention || '', area: q.area || '' } });
    fillInputs();
    updateMessages();
    schedulePreview(0);
    const got = [q.client && 'client', q.project && !opts.keepTitle && 'project', q.area && 'workplace', q.attention && 'contractor rep', q.scope && `scope (${q.scope.length} lines)`].filter(Boolean);
    const rep = q.attention
      ? `Contractor Representative: ${q.attention} (Attention on the quotation). Change it to the site manager if that is someone else.`
      : 'No Attention name on the quotation: enter the Contractor Representative (usually the site manager).';
    const left = (q.dropped || []).map((l) => l.replace(/^[-–]\s*/, '')).map((l) => (l.length > 32 ? l.slice(0, 30).trim() + '…' : l));
    const skipped = left.length ? [`Left out of the scope (standard lines): ${left.join(' · ')}`] : [];
    flash([...(opts.lead || []), `From the quotation: ${got.join(', ') || 'nothing found'}. Check and edit as needed.`, rep, ...skipped, ...q.warnings], q.warnings.length || !q.attention ? 'warn' : '', 10000);
  } catch (err) {
    flash(err.message, 'bad', 6000);
  } finally {
    hint.textContent = oldHint;
  }
}

$('#btn-quote').addEventListener('click', () => {
  $('#quote-file').value = '';
  $('#quote-file').click();
});
$('#quote-file').addEventListener('change', (e) => importQuote(e.target.files[0]));
// Drop a PDF anywhere on the left panel. Dropping a file anywhere else is
// ignored, so the browser does not navigate away from the form.
addEventListener('dragover', (e) => {
  if (![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  const onSide = !!e.target.closest('.side');
  e.dataTransfer.dropEffect = onSide ? 'copy' : 'none';
  $('#quote-drop').classList.toggle('drag', onSide);
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('#quote-drop').classList.remove('drag');
});
addEventListener('drop', (e) => {
  if (![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  $('#quote-drop').classList.remove('drag');
  if (!e.target.closest('.side')) return;
  const files = [...e.dataTransfer.files];
  const docx = files.filter((f) => /\.docx$/i.test(f.name));
  if (docx.length) addJsaFiles(docx); // JSA Word files
  else importQuote(files[0]); // quotation PDF
});

function problems() {
  const out = [];
  if (!state.project.title.trim()) out.push(['bad', 'Enter the project name.']);
  if (!state.project.client.trim()) out.push(['warn', 'Client / Main Contractor is empty.']);
  if (!state.contractorRep.trim()) out.push(['warn', 'Enter the Contractor Representative (usually the site manager).']);
  if (!state.technicianIds.length) out.push(['warn', 'No technician selected.']);
  if (!state.jsaIds.length) out.push(['warn', 'No JSA selected.']);
  // a JSA nobody of its trade will sign
  const picked = state.technicianIds.map((id) => data.technicians.find((t) => t.id === id)).filter(Boolean);
  if (picked.length)
    for (const id of state.jsaIds) {
      const j = data.jsas.find((x) => x.id === id);
      if (j && !picked.some((t) => techFitsJsa(t, j))) out.push(['warn', `${j.title}: no ${TRADES[jsaTrade(j)].toLowerCase()} technician selected.`]);
    }
  const people = pmPeople();
  if (!people.length) out.push(['warn', 'Enter the Project Manager.']);
  if (state.sign.approval || state.sign.commitment)
    for (const p of people) if (!p.saved || !p.saved.signature) out.push(['warn', `${p.name} has no saved signature.`]);
  const date = state.project.date;
  for (const id of state.technicianIds) {
    const t = data.technicians.find((x) => x.id === id);
    if (!t) continue;
    if (state.sign.jsa && !t.signature) out.push(['warn', `${t.name} has no signature.`]);
    if (date && t.siteSafe && t.siteSafe.expiry && t.siteSafe.expiry < date) out.push(['bad', `${t.name}: Site Safe expired ${fmtDate(t.siteSafe.expiry)}.`]);
    if (date && t.mewp && t.mewp.held && t.mewp.expiry && t.mewp.expiry < date) out.push(['bad', `${t.name}: MEWP expired ${fmtDate(t.mewp.expiry)}.`]);
  }
  return out;
}
function updateMessages() {
  $('#msg').innerHTML = problems()
    .slice(0, 4)
    .map(([cls, t]) => `<div class="${cls}">${esc(t)}</div>`)
    .join('');
}


// ---------- live preview ----------
// The document is laid out as A4 pages (pages.js) in the frame on the right.
// Those same pages are what the browser prints: what you see is the PDF.
const frame = $('#frame');
let fdoc = null; // the frame's document
let pagesEl = null;
const frameReady = new Promise((res) => {
  const done = () => {
    fdoc = frame.contentDocument;
    pagesEl = fdoc.getElementById('pages');
    fdoc.addEventListener('click', (e) => {
      const hot = e.target.closest('[data-ed]');
      if (!hot) return;
      e.preventDefault();
      openEditor(hot);
    });
    res();
  };
  const d = frame.contentDocument;
  if (d && d.readyState === 'complete' && d.getElementById('pages')) done();
  else frame.addEventListener('load', done, { once: true });
});

let previewTimer = null;
let last = null; // newest layout: { key, starts, pages }
let lastError = null;
let layoutJob = Promise.resolve();
let zoom = null; // null = fit to width
let currentScale = 1;

function setStatus(text, mode = '') {
  $('#preview-status').textContent = text;
  $('#live-dot').className = 'live-dot ' + mode;
}

function schedulePreview(delay = 300) {
  clearTimeout(previewTimer);
  setStatus('Updating…', 'busy');
  previewTimer = setTimeout(refreshPreview, delay);
}

// Where the document finds people, JSAs and pictures.
const source = () => ({
  settings: data.settings,
  managers: data.managers,
  technician: (id) => data.technicians.find((t) => t.id === id),
  jsa: (id) => data.jsas.find((j) => j.id === id),
  sigUri: (s) => s || '',
  // the H&S policy page carries signatures, so it lives in Supabase (settings),
  // not in the public site files
  assetUri: (name) => (name === 'hs-policy.png' ? data.settings.policyImage || '' : `assets/${name}`),
});

// Layouts run one after another; the newest form wins. Resolves when done.
function refreshPreview() {
  clearTimeout(previewTimer);
  // don't swap the pages under an open editor; refresh when it closes
  if (editor) {
    deferredRefresh = true;
    return layoutJob;
  }
  layoutJob = layoutJob.then(layOut, layOut);
  return layoutJob;
}

async function layOut() {
  await frameReady;
  const key = JSON.stringify(state) + '|' + dataVersion;
  // nothing changed: just put the status back
  if (last && last.key === key && !lastError) return setStatus(last.status);
  setStatus('Updating…', 'busy');
  try {
    const ctx = buildContext(source(), state);
    const sections = buildSections(ctx);
    const res = await layoutDocument(fdoc, fdoc.getElementById('measure'), ctx, sections, (counts) => fillContents(ctx, sections, counts));
    const changed = showPages(res.pages);
    lastError = null;
    const where = changed.length && changed.length < res.pages.length ? ` · changed: p.${changed.slice(0, 6).join(', ')}${changed.length > 6 ? '…' : ''}` : '';
    last = { key, starts: res.starts, pages: res.pages.length, status: `${res.pages.length} pages · click text in the document to edit it` };
    setStatus(`${res.pages.length} pages${where} · click text in the document to edit it`);
  } catch (err) {
    console.error(err);
    lastError = err;
    setStatus('Preview failed: ' + err.message, 'err');
  }
}

// Unchanged pages keep their element (no flicker); changed ones flash briefly
// so edits are easy to spot. Returns the changed page numbers.
const pageKey = new WeakMap();
function showPages(pages) {
  const had = pagesEl.children.length > 0;
  const old = new Map();
  for (const el of pagesEl.children) {
    const k = pageKey.get(el);
    if (!old.has(k)) old.set(k, []);
    old.get(k).push(el);
  }
  const changed = [];
  const next = pages.map((p, i) => {
    const k = p.outerHTML;
    const keep = old.get(k);
    if (keep && keep.length) {
      const el = keep.shift();
      el.classList.remove('changed');
      return el;
    }
    pageKey.set(p, k);
    changed.push(i + 1);
    if (had) p.classList.add('changed');
    return p;
  });
  pagesEl.replaceChildren(...next);
  applyZoom();
  return had ? changed : [];
}

// ---------- zoom ----------
const PX = 96 / 72; // CSS px per pt
function fitScale() {
  const widest = Math.max(595.28, ...[...pagesEl.children].map((p) => (p.classList.contains('landscape') ? 841.89 : 595.28))) * PX;
  return Math.max(0.3, Math.min(3, (fdoc.documentElement.clientWidth - 40) / widest));
}
function applyZoom() {
  if (!pagesEl) return;
  const scale = zoom || fitScale();
  if (Math.abs(scale - currentScale) > 0.001) {
    // stay at the same place in the document
    const win = frame.contentWindow;
    const ratio = win.scrollY / Math.max(1, fdoc.documentElement.scrollHeight);
    pagesEl.style.zoom = scale;
    win.scrollTo(0, ratio * fdoc.documentElement.scrollHeight);
    currentScale = scale;
  }
  $('#zoom-label').textContent = zoom ? Math.round(scale * 100) + '%' : 'Fit';
}
function rezoom(next) {
  closeEditor(true);
  zoom = next;
  applyZoom();
}
$('#zoom-in').addEventListener('click', () => rezoom(Math.min(3, currentScale * 1.2)));
$('#zoom-out').addEventListener('click', () => rezoom(Math.max(0.3, currentScale / 1.2)));
$('#zoom-fit').addEventListener('click', () => rezoom(null));
let resizeTimer = null;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => !zoom && applyZoom(), 150);
});

// Clicking a sidebar section jumps to that part of the document.
for (const d of $$('details[data-goto]')) {
  d.querySelector('summary').addEventListener('click', () => {
    if (!last || !pagesEl) return;
    const want = d.dataset.goto;
    const key = want === 'jsa' ? Object.keys(last.starts).find((k) => k.startsWith('jsa-')) || 'ta' : want;
    const el = pagesEl.children[last.starts[key] - 1];
    const win = frame.contentWindow;
    if (el) win.scrollTo({ top: el.getBoundingClientRect().top + win.scrollY - 12, behavior: 'smooth' });
  });
}
// ---------- click-to-edit on the pages ----------
// Editable values are marked in the pages (data-ed). Clicking one opens a small
// editor on top of it; saving writes the same form field the left panel uses,
// so both stay in step and the pages refresh.
let editor = null; // { box, field, original, save }
let deferredRefresh = false;

const fieldInput = (path) => document.querySelector(`.side [data-path="${CSS.escape(path)}"]`);

// Values that live in a JSA or technician file come as "@jsa/<id>/<field>" or
// "@technicians/<id>/<field>" (optionally "=value"). They are saved to that JSA / technician.
const parseItem = (spec) => {
  const m = /^@(jsa|technicians)\/([a-z0-9-]+)\/([^=]+)(?:=(.*))?$/.exec(spec);
  return m && { target: m[1], id: m[2], field: m[3], set: m[4] };
};
const ITEM_BOOL = /(^|\.)(held|significant)$/;
const ITEM_LONG = /^(comments|ppeNotes|steps\.\d+\.(step|hazards|controls))$/;

const FIELD_NAMES = {
  task: 'Task', personTitle: 'Title of person(s) conducting the task(s)', completedBy: 'Task Analysis completed by',
  comments: 'Specific comments / instructions', ppeNotes: 'PPE details (one per line)', heading: 'JSA heading',
  worksheetTitle: 'Worksheet title', title: 'JSA name', step: 'Step', hazards: 'Hazards', controls: 'Control methods',
  responsibility: 'Responsibility', label: 'Item', name: 'Name', signName: 'Name as signed',
  'siteSafe.licenceNumber': 'Site Safe licence number', 'siteSafe.expiry': 'Site Safe expiry', 'mewp.expiry': 'MEWP expiry',
};
function itemLabel(it, item) {
  const f = it.field;
  const step = /^steps\.(\d+)\.(\w+)$/.exec(f);
  const row = /^(permits|ppe)\.(\d+)\.label$/.exec(f);
  const what = step ? `Step ${+step[1] + 1} · ${FIELD_NAMES[step[2]]}` : row ? (row[1] === 'ppe' ? 'PPE item' : 'Permit / licence') : FIELD_NAMES[f] || f;
  return it.target === 'jsa' ? `JSA ${item.title} · ${what}` : `${item.name} · ${what}`;
}


async function saveItem(it, value) {
  await db.editItem(it.target, it.id, it.field, value);
  await loadData();
  if (it.target === 'technicians') renderTechs();
  else renderJsas();
  updateMessages();
  schedulePreview(0);
}

async function editItem(hot, it) {
  let item;
  try {
    item = await db.getItem(it.target, it.id);
  } catch (e) {
    return flash(e.message, 'bad');
  }
  const current = getPath(item, it.field);
  const fail = (e) => flash(e.message, 'bad', 5000);
  // "permits.3.value=yes": click picks it, click again clears it
  if (it.set != null) return saveItem(it, current === it.set ? '' : it.set).catch(fail);
  if (ITEM_BOOL.test(it.field)) return saveItem(it, !current).catch(fail);

  const lines = it.field === 'ppeNotes';
  let value = lines ? (current || []).join('\n') : current == null ? '' : String(current);
  if (!value && it.field === 'signName') value = item.name || '';
  showEditor(hot, {
    label: itemLabel(it, item),
    note: it.target === 'jsa' ? 'Saved to the JSA: every SSSP using it changes' : `Saved to ${item.name}'s details: every SSSP with them changes`,
    kind: ITEM_LONG.test(it.field) ? 'textarea' : /expiry$/.test(it.field) ? 'date' : 'text',
    value,
    save: (v) => saveItem(it, lines ? v.split('\n') : v).catch(fail),
  });
}
// Same effect as typing in the left panel.
function setField(path, value) {
  setPath(state, path, value);
  if (path === 'jsaSignDate') normalizeJsaDate();
  save();
  const input = fieldInput(path);
  if (input) writeInput(input, value);
  if (path === 'jsaSignDate' || path === 'project.date') showJsaDate(true);
  if (path === 'pm.names') syncPmRows();
  if (path.startsWith('pm.')) renderPm();
  if (path === 'project.date') renderTechs();
  updateMessages();
  schedulePreview(0);
}

function openEditor(hot) {
  closeEditor(true);
  const spec = hot.dataset.ed;
  const sign = /^@sign\/(pm|technicians)\/(.+)$/.exec(spec);
  if (sign) return sign[1] === 'pm' ? signPm(splitNames(state.pm.names)[+sign[2]] || '') : signTech(sign[2]);
  if (spec === 'pm.names') return focusPmBox();
  const it = parseItem(spec);
  if (it) return editItem(hot, it);
  const eq = spec.indexOf('=');
  if (eq > 0) {
    // "commitment.frequency=Weekly": click picks it, click again clears it
    const path = spec.slice(0, eq);
    const v = spec.slice(eq + 1);
    return setField(path, getPath(state, path) === v ? '' : v);
  }
  const input = fieldInput(spec);
  if (input && input.type === 'checkbox') return setField(spec, !getPath(state, spec));

  const lines = !!input && input.dataset.kind === 'lines';
  let value = getPath(state, spec);
  value = lines ? (value || []).join('\n') : value == null ? '' : String(value);
  // blank fields that print a default (supervisor = PM, standard rescue text, saved PM phone)
  if (!value && input && input.matches('.pm-ph, .pm-ph-phone, #pm-phone, #rescue')) value = input.placeholder;
  if (!value && spec === 'jsaSignDate') value = state.project.date;

  showEditor(hot, {
    label: input && input.closest('label') ? input.closest('label').firstChild.textContent.trim() : spec,
    kind: !input ? 'text' : input.tagName === 'SELECT' ? input : input.tagName === 'TEXTAREA' ? 'textarea' : input.type === 'date' ? 'date' : 'text',
    value,
    save: (v) => setField(spec, lines ? v.split('\n') : v),
  });
}


// The small editor drawn over the clicked value, inside the preview frame.
// kind: 'text' | 'date' | 'textarea' | a <select> to copy the options from.
function showEditor(hot, { label, note, kind, value, save }) {
  closeEditor(true);
  if (!hot.isConnected) return;
  const d = hot.ownerDocument;
  const win = d.defaultView;
  const make = (tag, cls) => Object.assign(d.createElement(tag), cls ? { className: cls } : {});
  const box = make('div', 'pdf-editor');
  const head = make('div', 'pe-label');
  head.textContent = label;
  let field;
  if (kind instanceof HTMLSelectElement) {
    field = d.importNode(kind, true);
    field.removeAttribute('data-path');
    field.removeAttribute('id');
  } else if (kind === 'textarea') {
    field = make('textarea');
    field.rows = Math.min(16, Math.max(4, value.split('\n').length + 1));
  } else {
    field = make('input');
    field.type = kind === 'date' ? 'date' : 'text';
  }
  field.value = value;
  const multi = field.tagName === 'TEXTAREA';
  const hint = make('div', 'pe-hint');
  hint.textContent = multi ? 'Ctrl+Enter or click outside to save · Esc to cancel' : 'Enter to save · Esc to cancel';
  box.append(head, field, hint);
  if (note) {
    const n = make('div', 'pe-note');
    n.textContent = note;
    box.append(n);
  }

  // next to the value, inside the visible width of the frame
  const r = hot.getBoundingClientRect();
  const viewW = d.documentElement.clientWidth;
  const width = Math.max(180, Math.min(viewW - 16, Math.max(r.width + 24, multi ? 420 : 260)));
  box.style.width = width + 'px';
  box.style.left = Math.max(8, Math.min(r.left - 8, viewW - width - 8)) + win.scrollX + 'px';
  box.style.top = Math.max(4, r.top - 26) + win.scrollY + 'px';
  d.body.appendChild(box);
  editor = { box, field, original: field.value, save };

  field.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeEditor(false);
    } else if (e.key === 'Enter' && (!multi || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      closeEditor(true);
    }
  });
  box.addEventListener('focusout', (e) => {
    if (!box.contains(e.relatedTarget)) closeEditor(true);
  });
  field.focus();
  if (field.select && field.type === 'text') field.select();
}

function closeEditor(commit) {
  if (!editor) return;
  const ed = editor;
  editor = null;
  ed.box.remove();
  if (commit && ed.field.value !== ed.original) ed.save(ed.field.value);
  if (deferredRefresh) {
    deferredRefresh = false;
    schedulePreview(0);
  }
}

// ---------- create PDF ----------
// The browser's print window makes the PDF: choose "Save as PDF" as the printer.
const pdfName = (title) => `SSSP - ${String(title || 'Untitled').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim()}`;

$('#btn-create').addEventListener('click', async (e) => {
  if (!state.project.title.trim()) return flash('Enter the project name first.', 'bad');
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = 'Preparing…';
  try {
    closeEditor(true);
    await refreshPreview(); // the pages must show the latest form
    if (lastError) throw lastError;
    const name = pdfName(state.project.title);
    const title = document.title;
    document.title = fdoc.title = name; // the suggested file name
    flash(`In the print window choose "Save as PDF" as the printer, then Save (${name}.pdf).`, '', 8000);
    db.countPdf();
    // the client and contact as they are on the SSSP go to the project's VOs
    const p = state.project;
    tellScheduler({ type: 'sssp', date: todayIso(), title: p.title.trim(), quote: { client: (p.client || '').trim(), attention: (state.contractorRep || '').trim(), area: (p.area || '').trim() } });
    frame.contentWindow.focus();
    frame.contentWindow.print();
    document.title = title;
    dirty = false;
  } catch (err) {
    flash('PDF failed: ' + err.message, 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Create PDF';
  }
});
$('#btn-reset').addEventListener('click', () => {
  if (dirty && !confirm('Clear the form and start a new SSSP?\n\nWhat you entered and have not downloaded as a PDF will be lost.')) return;
  state = freshState();
  dirty = false;
  if (fromJob) {
    fromJob = null;
    history.replaceState(null, '', location.pathname);
    document.title = 'SSSP Generator';
  }
  fillInputs();
  renderPm();
  renderTechs();
  renderJsas();
  updateMessages();
  schedulePreview(0);
});

$('#jsa-filter').addEventListener('input', renderJsas);


// ---------- Manage windows (technicians, JSAs) ----------
initManage({
  db,
  esc,
  fmtDate,
  dayOf,
  flash,
  openSignPad,
  data: () => data,
  state: () => state,
  async refresh() {
    await loadData();
    renderPm();
    renderTechs();
    renderJsas();
    updateMessages();
    schedulePreview(0);
  },
});

// ---------- start ----------
// A new SSSP: empty, except a PM account starts with its own PM
// (the admin links logins to PMs on the Admin page).
let myPmId = '';
function freshState() {
  const s = structuredClone(data.defaults);
  const mine = myPmId && data.managers.find((m) => m.id === myPmId);
  if (mine) s.pm.names = mine.name;
  return s;
}
(async function init() {
  let who = null;
  try {
    who = await db.me();
  } catch {}
  if (!who) return location.replace('login.html');
  $('#me').textContent = who.email;
  $('#me').title = who.role === 'admin' ? 'Admin' : 'User';
  $('#admin-link').hidden = who.role !== 'admin';
  myPmId = who.managerId || '';
  myUserId = who.id || '';
  // PM accounts: a link to the scheduler, once it is online
  $('#scheduler-link').hidden = !(myPmId && SCHEDULER_URL);
  if (SCHEDULER_URL) $('#scheduler-link').href = SCHEDULER_URL;
  try {
    await loadData();
  } catch (err) {
    document.body.innerHTML = `<p class="loading-note">Cannot load data: ${esc(err.message)} <a href="login.html">Log in again</a></p>`;
    return;
  }
  // always a new SSSP (also drop the form older versions kept in the browser)
  localStorage.removeItem(STORE_KEY);
  state = freshState();
  const handoff = readHandoff(who.id);
  const handoffLines = handoff ? applyHandoff(handoff, new URLSearchParams(location.search).has('quote')) : null;
  fillInputs();
  bindInputs();
  renderPm();
  renderTechs();
  renderJsas();
  updateMessages();
  refreshPreview();
  dirty = false;
  if (handoffLines) flash(handoffLines, handoff.others && handoff.others.length ? 'warn' : '', 12000);
  const quoteFile = await readQuoteHandoff(who.id);
  if (quoteFile) await importQuote(quoteFile, handoff ? { keepTitle: true, lead: handoffLines } : {});
  else if (quoteFile === undefined) flash('The quotation from the scheduler did not come through. Attach it with Attach quotation PDF.', 'warn', 8000);
})();

// ---------- account ----------
$('#btn-logout').addEventListener('click', async () => {
  if (dirty && !confirm('Log out? What you entered and have not saved as a PDF will be lost.')) return;
  dirty = false;
  await db.logOut();
  location.href = 'login.html';
});
const pwModal = $('#pw-modal');
const pwForm = $('#pw-form');
$('#btn-password').addEventListener('click', () => {
  pwForm.reset();
  $('#pw-err').textContent = '';
  pwModal.hidden = false;
  pwForm.current.focus();
});
$('#pw-cancel').addEventListener('click', () => (pwModal.hidden = true));
pwModal.addEventListener('keydown', (e) => e.key === 'Escape' && (pwModal.hidden = true));
pwForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const current = pwForm.current.value;
  const password = pwForm.password.value;
  if (password.length < 6) return ($('#pw-err').textContent = 'Use a new password of at least 6 characters.');
  try {
    await db.changePassword(current, password);
    pwModal.hidden = true;
    flash('Password changed.');
  } catch (err) {
    $('#pw-err').textContent = err.message;
  }
});
