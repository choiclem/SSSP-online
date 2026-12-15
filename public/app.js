// SSSP Generator front end: keeps the form state, shows the live preview,
// and downloads the PDF. Every visit starts with a new, empty SSSP.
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
// PM box: free text, "Clem Choi / Jane Smith". Same split as the server.
const splitNames = (text) =>
  String(text || '')
    .split(/\s*(?:\/|&|,|;|\n|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
const sameName = (a, b) => a.toLowerCase().replace(/\s+/g, ' ') === b.toLowerCase().replace(/\s+/g, ' ');
// Typed PM names, each with the saved PM it matches (or null).
const pmPeople = () => splitNames(state.pm.names).map((name) => ({ name, saved: data.managers.find((m) => sameName(m.name, name)) || null }));
let sigVersion = Date.now(); // bumped after an upload so new signature images load
const sigUrl = (file) => `/signatures/${encodeURIComponent(file)}?v=${sigVersion}`;

// "Failed to fetch" means the browser could not reach the server at all
// (stopped, restarting, or the PC/app that ran it was closed).
const OFFLINE = "Can't reach the SSSP server. Is it still running? (start it with npm start)";
async function api(url, opts) {
  let r;
  try {
    r = await fetch(url, opts);
  } catch (e) {
    const err = new Error(OFFLINE);
    err.offline = true;
    throw err;
  }
  // logged out (or the login expired): back to the login page
  if (r.status === 401) {
    location.href = '/login.html';
    throw new Error('Please log in.');
  }
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return r;
}

// Bumped whenever data files are reloaded (a JSA, technician or signature
// changed on the server), so the preview is rebuilt even if the form is the same.
let dataVersion = 0;
async function loadData() {
  data = await (await api('/api/data')).json();
  dataVersion++;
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
  $('#pm-sigs').innerHTML = people
    .map(({ name, saved: m }) => {
      if (m && m.signature)
        return `<div class="sig-card"><img src="${sigUrl(m.signature)}" alt="signature"><div class="grow"><b>${esc(m.name)}</b><div class="hint">Saved signature</div></div>
          <button class="btn small" data-sign-pm="${esc(name)}">Sign again</button></div>`;
      if (m)
        return `<div class="sig-card"><div class="grow"><b>${esc(m.name)}</b><div class="hint">No signature yet. Sign once and it is reused.</div></div>
          <button class="btn small primary" data-sign-pm="${esc(name)}">Sign</button></div>`;
      return `<div class="sig-card"><div class="grow"><b>${esc(name)}</b><div class="hint">New PM. Sign once to save them for next time.</div></div>
        <button class="btn small primary" data-sign-pm="${esc(name)}">Sign</button></div>`;
    })
    .join('');
  const first = people[0];
  const savedPhones = people.map((p) => p.saved && p.saved.phone).filter(Boolean);
  $('#pm-phone').placeholder = savedPhones.join(' / ') || 'Phone number';
  for (const el of $$('.pm-ph')) el.placeholder = first ? first.name : '';
  const firstPhone = (first && first.saved && first.saved.phone) || (people.length === 1 ? state.pm.phone : '');
  for (const el of $$('.pm-ph-phone')) el.placeholder = firstPhone || '';
  const tpl = (data.settings.defaults && data.settings.defaults.rescueMethod) || '';
  $('#rescue').placeholder = tpl.replace(/\{pm\}/g, people.map((p) => p.name).join(' / ') || 'the Project Manager');
}

$('#pm-chips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-add-pm]');
  if (!b) return;
  state.pm.names = [...splitNames(state.pm.names), b.dataset.addPm].join(' / ');
  $('#pm-names').value = state.pm.names;
  save();
  renderPm();
  updateMessages();
  schedulePreview();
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
          <div><div class="t">${esc(t.name)}</div><div class="badges">${ss}${mewp}</div></div>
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
          <div><div class="t">${esc(j.title)}</div><div class="s">${esc(j.heading)} · ${j.steps} steps</div></div>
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

// Add JSAs from Word files; remove one with ×.
async function addJsaFiles(files) {
  const added = [];
  const notes = [];
  for (const file of files) {
    if (!/\.docx$/i.test(file.name)) {
      notes.push(`${file.name}: only Word .docx files can be added`);
      continue;
    }
    const send = (replace) => {
      const fd = new FormData();
      fd.append('name', file.name);
      if (replace) fd.append('replace', '1');
      fd.append('file', file);
      return fetch('/api/jsa', { method: 'POST', body: fd });
    };
    try {
      let r = await send(false);
      let body = await r.json();
      if (r.status === 409) {
        if (!confirm(`${body.error} Replace it with ${file.name}?`)) continue;
        r = await send(true);
        body = await r.json();
      }
      if (!r.ok) throw new Error(body.error || r.statusText);
      added.push(body);
      if (body.warnings && body.warnings.length) notes.push(`${body.title}: ${body.warnings.join('; ')}`);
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
  if (!j || !confirm(`Remove the JSA "${j.title}" from the list?\n\nThe file is moved to data/jsa/_deleted, so it can be put back.`)) return;
  try {
    await api(`/api/jsa/${encodeURIComponent(j.id)}`, { method: 'DELETE' });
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
  const el = e.target.closest('[data-upload], [data-sign-pm], [data-sign-tech]');
  if (!el) return;
  // these sit inside the technician <label>: don't tick the row
  e.preventDefault();
  e.stopPropagation();
  if (el.dataset.signPm) return signPm(el.dataset.signPm);
  if (el.dataset.signTech) return signTech(el.dataset.signTech);
  const [kind, id] = el.dataset.upload.split(':');
  pickSignatureImage(kind, id);
});
$('#sig-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !pendingUpload) return;
  const fd = new FormData();
  try {
    fd.append('file', file);
    await api(`/api/signature/${pendingUpload.kind}/${pendingUpload.id}`, { method: 'POST', body: fd });
    await signatureSaved('Signature saved.');
  } catch (err) {
    flash(err.message, 'bad');
  }
});

async function signatureSaved(message) {
  sigVersion = Date.now();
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
  $('#sign-upload').hidden = !task.upload;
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
async function saveSignPad() {
  const err = (t) => ($('#sign-err').textContent = t);
  const name = $('#sign-name').value.replace(/\s+/g, ' ').trim();
  if (!name) return err('Enter the name.');
  const blob = await padBlob();
  if (!blob) return err('Draw the signature in the box.');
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
  const upload = signTask && signTask.upload;
  closeSignPad();
  if (upload) upload();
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

const postForm = (url, fields) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) v instanceof Blob ? fd.append(k, v, 'signature.png') : fd.append(k, v);
  return api(url, { method: 'POST', body: fd });
};

// A PM from the PM box. A new name is saved as a PM with the signature.
function signPm(name) {
  const saved = data.managers.find((m) => sameName(m.name, name));
  openSignPad({
    title: saved && saved.signature ? 'Sign again · Project Manager' : 'Sign · Project Manager',
    sub: 'Saved with the name and put on every SSSP for this PM',
    name,
    save: async (newName, blob) => {
      const target = data.managers.find((m) => sameName(m.name, newName));
      if (target) await postForm(`/api/signature/managers/${target.id}`, { file: blob });
      else {
        const fields = { name: newName, signature: blob };
        if (pmPeople().length === 1) fields.phone = state.pm.phone || '';
        await postForm('/api/managers', fields);
      }
      // the name was corrected in the window: correct it in the PM box too
      if (name && !sameName(newName, name)) {
        state.pm.names = splitNames(state.pm.names).map((n) => (sameName(n, name) ? newName : n)).join(' / ');
        $('#pm-names').value = state.pm.names;
        save();
      } else if (!name) {
        state.pm.names = [...splitNames(state.pm.names), newName].join(' / ');
        $('#pm-names').value = state.pm.names;
        save();
      }
      await signatureSaved(`Signature saved for ${newName}.`);
    },
  });
}

// A saved technician: draw, or upload an image as before.
function signTech(id) {
  const t = data.technicians.find((x) => x.id === id);
  if (!t) return;
  const shown = t.signName || t.name;
  openSignPad({
    title: t.signature ? 'Sign again · Technician' : 'Sign · Technician',
    sub: `${t.name} · saved to their file and used on every JSA`,
    nameLabel: 'Name as signed',
    name: shown,
    upload: () => pickSignatureImage('technicians', id),
    save: async (name, blob) => {
      await postForm(`/api/signature/technicians/${id}`, { file: blob });
      if (name !== shown) {
        await api('/api/edit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target: 'technicians', id, path: 'signName', value: name }),
        });
      }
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
  try {
    const fd = new FormData(form);
    if (newTechSig && !techField('signature').files.length) fd.set('signature', newTechSig, 'signature.png');
    const r = await api('/api/technicians', { method: 'POST', body: fd });
    const { id } = await r.json();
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
  }
});

// ---------- messages ----------
let flashTimer = null;
function flash(text, cls = '', ms = 3000) {
  clearTimeout(flashTimer);
  $('#msg').innerHTML = [].concat(text).map((t) => `<div class="${cls}">${esc(t)}</div>`).join('');
  flashTimer = setTimeout(updateMessages, ms);
}

// ---------- quotation import ----------
// The server reads the PDF and sends back client, project, workplace, the
// "Attention" contact and the Scope of Work lines; they go into the form,
// where they can be edited like anything typed.
async function importQuote(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return flash('Choose the quotation as a PDF.', 'bad');
  const hint = $('#quote-hint');
  const oldHint = hint.textContent;
  hint.textContent = `Reading ${file.name}…`;
  try {
    const fd = new FormData();
    fd.append('file', file);
    const q = await (await api('/api/quote', { method: 'POST', body: fd })).json();
    const p = state.project;
    const d = data.defaults;
    const next = {
      client: q.client || p.client,
      title: q.project || file.name.replace(/\.pdf$/i, '').replace(/\s+/g, ' ').trim(),
      area: q.area || p.area,
      rep: q.attention || state.contractorRep,
      scopeHeading: q.scope ? q.heading || (q.hasHeadings ? '' : p.scopeHeading) : p.scopeHeading,
      scope: q.scope || p.scope,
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

    Object.assign(p, { client: next.client, title: next.title, area: next.area, scopeHeading: next.scopeHeading, scope: next.scope });
    state.contractorRep = next.rep;
    save();
    fillInputs();
    updateMessages();
    schedulePreview(0);
    const got = [q.client && 'client', q.project && 'project', q.area && 'workplace', q.attention && 'contractor rep', q.scope && `scope (${q.scope.length} lines)`].filter(Boolean);
    flash([`From the quotation: ${got.join(', ') || 'nothing found'}. Check and edit as needed.`, ...q.warnings], q.warnings.length ? 'warn' : '', 7000);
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
  if (!state.technicianIds.length) out.push(['warn', 'No technician selected.']);
  if (!state.jsaIds.length) out.push(['warn', 'No JSA selected.']);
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

// ---------- live PDF preview ----------
// Every change rebuilds the real PDF on the server (only the sections that
// changed are re-printed) and pdf.js draws it here: what you see is the file.
let pdfjs = null;
const pdfjsReady = import('/pdfjs/build/pdf.min.mjs').then((m) => {
  m.GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.min.mjs';
  pdfjs = m;
});
const viewer = $('#viewer');
const GAP = 16;
const PAD = 20;
let previewTimer = null;
let previewSeq = 0;
let last = null; // newest PDF: { json, bytes, name, starts }
let currentDoc = null;
let currentTask = null; // pdf.js loading task, owns the document
let currentScale = 1;
let drawGen = 0;
let zoom = null; // null = fit to width

function setStatus(text, mode = '') {
  $('#preview-status').textContent = text;
  $('#live-dot').className = 'live-dot ' + mode;
}

function schedulePreview(delay = 300) {
  clearTimeout(previewTimer);
  setStatus('Updating…', 'busy');
  previewTimer = setTimeout(refreshPreview, delay);
}

async function fetchPdf() {
  const json = JSON.stringify(state);
  if (last && last.json === json && last.dataVersion === dataVersion) return last;
  const version = dataVersion;
  const r = await api('/api/pdf?preview=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json });
  // body: 4-byte length, JSON (section starts, page fingerprints, clickable
  // spots), then the PDF itself
  const buf = await r.arrayBuffer();
  const n = new DataView(buf).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const bytes = new Uint8Array(buf.slice(4 + n));
  const edits = meta.spots.map(([page, x, y, w, h, i]) => [page, x, y, w, h, meta.paths[i]]);
  return { json, dataVersion: version, bytes, starts: meta.starts, pageKeys: meta.pageKeys, edits, name: meta.name || 'SSSP.pdf' };
}

async function refreshPreview() {
  // don't swap the pages under an open editor; refresh when it closes
  if (editor) {
    deferredRefresh = true;
    return;
  }
  const seq = ++previewSeq;
  setStatus('Updating…', 'busy');
  try {
    const res = await fetchPdf();
    if (seq !== previewSeq) return;
    last = res;
    const changed = await showPdf(res);
    if (seq !== previewSeq) return;
    const where = changed && changed.length && changed.length < currentDoc.numPages
      ? ` · changed: p.${changed.slice(0, 6).join(', ')}${changed.length > 6 ? '…' : ''}` : '';
    setStatus(`Live PDF · ${currentDoc.numPages} pages${where} · click text in the PDF to edit it`);
  } catch (err) {
    if (seq !== previewSeq) return;
    if (err.offline) {
      // Is the server there at all? If it is, the browser dropped its answer.
      const up = await fetch('/', { method: 'HEAD', cache: 'no-store' }).then(() => true, () => false);
      if (seq !== previewSeq) return;
      // keep trying; the preview comes back by itself once it works again
      setStatus(up ? 'Preview failed: the server is running but the browser could not read its answer. Retrying…' : OFFLINE + ' Retrying…', 'err');
      clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshPreview, 3000);
    } else setStatus('Preview failed: ' + err.message, 'err');
  }
}

const lazy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      lazy.unobserve(e.target);
      draw(e.target._item);
    }
  },
  { root: viewer, rootMargin: '800px 0px' }
);

async function draw(it) {
  if (!it || it.drawn) return;
  it.drawn = true;
  try {
    const dpr = window.devicePixelRatio || 1;
    const vp = it.page.getViewport({ scale: it.vp.scale * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    // 'print' intent draws in one go; 'display' waits for animation frames
    // between chunks, which a background or throttled tab delays by seconds.
    await it.page.render({ canvas, viewport: vp, intent: 'print' }).promise;
    setCanvas(it.div, canvas);
    it.canvas = canvas;
  } catch {
    // the document was replaced while drawing: nothing to do
  }
}

// A page div holds its canvas plus the layer of click-to-edit spots.
function setCanvas(div, canvas) {
  const old = div.querySelector('canvas');
  if (old) old.remove();
  div.prepend(canvas);
}

// Canvases of the pages on screen, by page fingerprint (from the server).
// An unchanged page keeps its canvas; only changed pages are drawn again.
let shownItems = [];

// Returns the page numbers that were redrawn because they changed.
async function showPdf(res) {
  await pdfjsReady;
  const gen = ++drawGen;
  const task = pdfjs.getDocument({
    data: res.bytes.slice(), // pdf.js takes ownership of the buffer it is given
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    wasmUrl: '/pdfjs/wasm/',
    iccUrl: '/pdfjs/iccs/',
    cMapUrl: '/pdfjs/cmaps/',
  });
  const doc = await task.promise;
  if (gen !== drawGen) return task.destroy();
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) pages.push(await doc.getPage(i));
  const widest = Math.max(...pages.map((p) => p.getViewport({ scale: 1 }).width));
  const scale = zoom || Math.max(0.3, (viewer.clientWidth - 48) / widest);

  const wrap = document.createElement('div');
  wrap.className = 'pages';
  const oldKeys = new Set(shownItems.map((o) => o.key));
  const items = pages.map((page, i) => {
    const vp = page.getViewport({ scale });
    const div = document.createElement('div');
    div.className = 'page';
    div.dataset.page = i + 1;
    div.style.width = vp.width + 'px';
    div.style.height = vp.height + 'px';
    addHotspots(div, vp, (res.edits || []).filter((e) => e[0] === i + 1));
    wrap.appendChild(div);
    return { page, vp, div, key: res.pageKeys[i] || '', drawn: false };
  });

  // Keep the reader's place: same spot if the scale is unchanged, same ratio if zoomed.
  const sameScale = Math.abs(scale - currentScale) < 0.001;

  // Pages whose fingerprint is unchanged take over their old canvas (moved in at swap time).
  const oldByKey = new Map();
  if (sameScale) for (const o of shownItems) if (o.canvas && o.key && !oldByKey.has(o.key)) oldByKey.set(o.key, o);
  const reuse = [];
  for (const it of items) {
    const o = oldByKey.get(it.key);
    if (!o) continue;
    oldByKey.delete(it.key);
    it.drawn = true;
    it.canvas = o.canvas;
    reuse.push(it);
  }
  let top = viewer.scrollTop;
  if (!sameScale && viewer.scrollHeight) {
    const total = items.reduce((h, it) => h + it.vp.height + GAP, PAD * 3);
    top = (viewer.scrollTop / viewer.scrollHeight) * total;
  }
  // Draw what will be on screen before swapping, so the view never flashes blank.
  const bottom = top + viewer.clientHeight;
  let y = PAD;
  const visible = [];
  for (const it of items) {
    if (y + it.vp.height >= top - 200 && y <= bottom + 200) visible.push(it);
    y += it.vp.height + GAP;
  }
  await Promise.all(visible.map(draw));
  if (gen !== drawGen) return task.destroy();

  // Swap in one go: move kept canvases, then replace the page list.
  const hadPages = shownItems.length > 0 && sameScale;
  for (const it of reuse) setCanvas(it.div, it.canvas);
  lazy.disconnect();
  viewer.replaceChildren(wrap);
  viewer.scrollTop = top;
  if (currentTask) currentTask.destroy();
  currentTask = task;
  currentDoc = doc;
  currentScale = scale;
  shownItems = items;
  const changed = [];
  items.forEach((it, i) => {
    if (!it.key || !oldKeys.has(it.key)) {
      changed.push(i + 1);
      if (hadPages) it.div.classList.add('changed'); // brief highlight so edits are easy to spot
    }
    if (!it.drawn) {
      it.div._item = it;
      lazy.observe(it.div);
    }
  });
  $('#zoom-label').textContent = zoom ? Math.round((scale * 100 * 72) / 96) + '%' : 'Fit';
  return hadPages ? changed : [];
}

// ---------- click-to-edit on the PDF ----------
// The server sends where each editable value sits on each page (X-Edits).
// Clicking one opens a small editor on top of it; saving writes the same form
// field the left panel uses, so both stay in step and the PDF refreshes.
let editor = null; // { box, field, original, save }
let deferredRefresh = false;

const fieldInput = (path) => document.querySelector(`.side [data-path="${CSS.escape(path)}"]`);

// Values that live in a JSA or technician file come as "@jsa/<id>/<field>" or
// "@technicians/<id>/<field>" (optionally "=value"). They are saved to that file.
const parseItem = (spec) => {
  const m = /^@(jsa|technicians)\/([a-z0-9-]+)\/([^=]+)(?:=(.*))?$/.exec(spec);
  return m && { target: m[1], id: m[2], field: m[3], set: m[4] };
};
const ITEM_BOOL = /(^|\.)(held|significant)$/;
const ITEM_LONG = /^(comments|ppeNotes|steps\.\d+\.(step|hazards|controls))$/;
const isToggle = (spec) => {
  const it = parseItem(spec);
  if (it) return it.set != null || ITEM_BOOL.test(it.field);
  return spec.includes('=') || (fieldInput(spec) || {}).type === 'checkbox';
};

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
  await api('/api/edit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target: it.target, id: it.id, path: it.field, value }),
  });
  await loadData();
  if (it.target === 'technicians') renderTechs();
  else renderJsas();
  updateMessages();
  schedulePreview(0);
}

async function editItem(hot, it) {
  let item;
  try {
    item = await (await api(`/api/item/${it.target}/${it.id}`)).json();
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
    note: it.target === 'jsa' ? 'Saved to the JSA file: every SSSP using it changes' : `Saved to ${item.name}'s file: every SSSP with them changes`,
    kind: ITEM_LONG.test(it.field) ? 'textarea' : /expiry$/.test(it.field) ? 'date' : 'text',
    value,
    save: (v) => saveItem(it, lines ? v.split('\n') : v).catch(fail),
  });
}

function addHotspots(div, vp, boxes) {
  const rects = boxes.map(([, x, y, w, h, spec]) => {
    const [x1, y1] = vp.convertToViewportPoint(x, y);
    const [x2, y2] = vp.convertToViewportPoint(x + w, y + h);
    return { spec, l: Math.min(x1, x2), t: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  });
  // a checkbox inside a "Yes ☐ No ☐" span gives a box inside a box: keep the outer one
  const inside = (a, b) => a !== b && a.spec === b.spec && a.l >= b.l - 1 && a.t >= b.t - 1 && a.l + a.w <= b.l + b.w + 1 && a.t + a.h <= b.t + b.h + 1;
  const layer = document.createElement('div');
  layer.className = 'hots';
  for (const r of rects) {
    if (rects.some((o) => inside(r, o))) continue;
    const el = document.createElement('div');
    const toggle = isToggle(r.spec);
    el.className = 'hot' + (toggle ? ' toggle' : '');
    el.dataset.edit = r.spec;
    el.title = r.spec.startsWith('@sign/') ? 'Click to sign' : toggle ? 'Click to change' : 'Click to edit';
    el.style.cssText = `left:${r.l - 2}px;top:${r.t - 1}px;width:${r.w + 4}px;height:${r.h + 2}px`;
    layer.appendChild(el);
  }
  div.appendChild(layer);
}

// Same effect as typing in the left panel.
function setField(path, value) {
  setPath(state, path, value);
  if (path === 'jsaSignDate') normalizeJsaDate();
  save();
  const input = fieldInput(path);
  if (input) writeInput(input, value);
  if (path === 'jsaSignDate' || path === 'project.date') showJsaDate(true);
  if (path.startsWith('pm.')) renderPm();
  if (path === 'project.date') renderTechs();
  updateMessages();
  schedulePreview(0);
}

function openEditor(hot) {
  closeEditor(true);
  const spec = hot.dataset.edit;
  const sign = /^@sign\/(pm|technicians)\/(.+)$/.exec(spec);
  if (sign) return sign[1] === 'pm' ? signPm(splitNames(state.pm.names)[+sign[2]] || '') : signTech(sign[2]);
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

// The small editor drawn over the clicked value. kind: 'text' | 'date' |
// 'textarea' | a <select> to copy the options from.
function showEditor(hot, { label, note, kind, value, save }) {
  closeEditor(true);
  const page = hot.closest('.page');
  if (!page || !page.isConnected) return;
  const box = document.createElement('div');
  box.className = 'pdf-editor';
  const head = document.createElement('div');
  head.className = 'pe-label';
  head.textContent = label;
  let field;
  if (kind instanceof HTMLSelectElement) {
    field = kind.cloneNode(true);
    field.removeAttribute('data-path');
  } else if (kind === 'textarea') {
    field = document.createElement('textarea');
    field.rows = Math.min(16, Math.max(4, value.split('\n').length + 1));
  } else {
    field = document.createElement('input');
    field.type = kind === 'date' ? 'date' : 'text';
  }
  field.value = value;
  const multi = field.tagName === 'TEXTAREA';
  const hint = document.createElement('div');
  hint.className = 'pe-hint';
  hint.textContent = multi ? 'Ctrl+Enter or click outside to save · Esc to cancel' : 'Enter to save · Esc to cancel';
  box.append(head, field, hint);
  if (note) {
    const n = document.createElement('div');
    n.className = 'pe-note';
    n.textContent = note;
    box.append(n);
  }

  // keep the box inside the page and inside the visible part of the viewer
  const right = Math.min(page.clientWidth, viewer.scrollLeft + viewer.clientWidth - page.offsetLeft) - 4;
  const width = Math.max(160, Math.min(right - 4, Math.max(hot.offsetWidth + 24, multi ? 420 : 260)));
  box.style.width = width + 'px';
  box.style.left = Math.max(4, Math.min(hot.offsetLeft - 8, right - width)) + 'px';
  box.style.top = Math.max(4, hot.offsetTop - 26) + 'px';
  page.appendChild(box);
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

viewer.addEventListener('click', (e) => {
  const hot = e.target.closest('.hot');
  if (hot) openEditor(hot);
});

function rezoom(next) {
  zoom = next;
  if (last) showPdf(last);
}
$('#zoom-in').addEventListener('click', () => rezoom(Math.min(4, currentScale * 1.2)));
$('#zoom-out').addEventListener('click', () => rezoom(Math.max(0.3, currentScale / 1.2)));
$('#zoom-fit').addEventListener('click', () => rezoom(null));
let resizeTimer = null;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => !zoom && last && showPdf(last), 200);
});

// Clicking a sidebar section jumps to that part of the document.
for (const d of $$('details[data-goto]')) {
  d.querySelector('summary').addEventListener('click', () => {
    if (!last) return;
    const want = d.dataset.goto;
    const key = want === 'jsa' ? Object.keys(last.starts).find((k) => k.startsWith('jsa-')) || 'ta' : want;
    const el = viewer.querySelector(`.page[data-page="${last.starts[key]}"]`);
    if (el) viewer.scrollTo({ top: el.offsetTop - 12, behavior: 'smooth' });
  });
}

// ---------- create PDF ----------
async function withBusy(btn, label, fn) {
  if (!state.project.title.trim()) {
    flash('Enter the project name first.', 'bad');
    return;
  }
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try {
    await fn();
  } catch (err) {
    flash('PDF failed: ' + err.message, 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
}

$('#btn-create').addEventListener('click', (e) =>
  withBusy(e.currentTarget, 'Creating…', async () => {
    const res = await fetchPdf(); // same file as the live preview when nothing changed
    const url = URL.createObjectURL(new Blob([res.bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = res.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    dirty = false;
    flash(`Downloaded: ${res.name}`);
  })
);

$('#btn-reset').addEventListener('click', () => {
  if (dirty && !confirm('Clear the form and start a new SSSP?\n\nWhat you entered and have not downloaded as a PDF will be lost.')) return;
  state = structuredClone(data.defaults);
  dirty = false;
  fillInputs();
  renderPm();
  renderTechs();
  renderJsas();
  updateMessages();
  schedulePreview(0);
});

$('#jsa-filter').addEventListener('input', renderJsas);

// ---------- start ----------
(async function init() {
  try {
    await loadData();
  } catch (err) {
    document.body.innerHTML = `<p style="padding:24px">Cannot load data: ${esc(err.message)}</p>`;
    return;
  }
  // always a new SSSP (also drop the form older versions kept in the browser)
  localStorage.removeItem(STORE_KEY);
  state = structuredClone(data.defaults);
  fillInputs();
  bindInputs();
  renderPm();
  renderTechs();
  renderJsas();
  updateMessages();
  refreshPreview();
  dirty = false;
})();

// ---------- account ----------
(async () => {
  try {
    const me = await (await api('/api/auth/me')).json();
    if (!me.id) return (location.href = '/login.html');
    $('#me').textContent = me.id;
    $('#me').title = me.role === 'admin' ? 'Admin' : 'User';
    $('#admin-link').hidden = me.role !== 'admin';
  } catch {}
})();
$('#btn-logout').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  location.href = '/login.html';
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
  if (!password) return ($('#pw-err').textContent = 'Enter a new password.');
  try {
    await api('/api/account/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current, password }) });
    pwModal.hidden = true;
    flash('Password changed.');
  } catch (err) {
    $('#pw-err').textContent = err.message;
  }
});
