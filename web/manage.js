// "Manage" windows: all technicians or all JSAs in one table, edited like a
// spreadsheet. Changes stay in the window until "Save changes" (adding a JSA
// from a Word file is the exception: it is saved straight away).
//
// app = { db, esc, fmtDate, dayOf, flash, openSignPad, data(), state(), refresh() }
import { TRADES, techTrade, jsaTrade } from './render/trade.js';

export function initManage(app) {
  techWindow(app);
  jsaWindow(app);
}

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, path, v) {
  const ks = path.split('.');
  let o = obj;
  for (const k of ks.slice(0, -1)) o = o[k] && typeof o[k] === 'object' ? o[k] : (o[k] = {});
  o[ks[ks.length - 1]] = v;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const todayIso = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// The parts every Manage window shares: open, close (asking first if there
// are unsaved changes), Esc, and the "n changes" note.
function shell(id, { changes, onOpen }) {
  const modal = $(`#${id}`);
  const w = {
    modal,
    open() {
      $('.sign-err', modal).textContent = '';
      onOpen();
      modal.hidden = false;
    },
    close(force) {
      if (!force && changes() && !confirm('Close without saving your changes?')) return;
      modal.hidden = true;
    },
    note() {
      const n = changes();
      $('.note', modal).textContent = n ? `${n} unsaved change${n > 1 ? 's' : ''}` : 'No changes';
      $('[data-save]', modal).disabled = !n;
    },
    error(text) {
      $('.sign-err', modal).textContent = text || '';
    },
  };
  $('[data-cancel]', modal).addEventListener('click', () => w.close());
  modal.addEventListener('keydown', (e) => {
    // Esc in the signature window closes only that window
    if (e.key === 'Escape' && $('#sign-modal').hidden) {
      e.preventDefault();
      w.close();
    }
  });
  return w;
}

// ---------- technicians ----------
const TECH_COLS = [
  ['name', 'Name', 'text'],
  ['trade', 'Trade', 'trade'],
  ['signName', 'Name as signed', 'text'],
  ['phone', 'Phone', 'text'],
  ['siteSafe.held', 'Site Safe', 'check'],
  ['siteSafe.licenceNumber', 'Site Safe no.', 'text'],
  ['siteSafe.expiry', 'Site Safe expiry', 'date'],
  ['mewp.held', 'MEWP', 'check'],
  ['mewp.expiry', 'MEWP expiry', 'date'],
];
const tradeSelect = (f, v, esc, off) =>
  `<select data-f="${f}" ${off ? 'disabled' : ''} aria-label="Trade">${Object.entries(TRADES)
    .map(([k, label]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(label)}</option>`)
    .join('')}</select>`;
const techFields = (t = {}) => ({
  name: t.name || '',
  trade: techTrade(t),
  signName: t.signName && t.signName !== t.name ? t.signName : '',
  phone: t.phone || '',
  siteSafe: { held: !!(t.siteSafe && t.siteSafe.held), licenceNumber: (t.siteSafe && t.siteSafe.licenceNumber) || '', expiry: (t.siteSafe && t.siteSafe.expiry) || '' },
  mewp: { held: !!(t.mewp && t.mewp.held), expiry: (t.mewp && t.mewp.expiry) || '' },
});
const blankTech = (r) => !r.id && !r.newSig && same(r.cur, techFields());

function techWindow(app) {
  let rows = [];
  const changed = (r) => (r.id ? r.removed || !!r.newSig || !same(r.cur, r.orig) : !blankTech(r));
  const w = shell('tech-manage', {
    changes: () => rows.filter(changed).length,
    onOpen() {
      rows = app.data().technicians.map((t) => ({ id: t.id, orig: techFields(t), cur: techFields(t), sig: t.signature || '', newSig: null, removed: false }));
      render();
    },
  });
  const grid = $('#tm-grid');

  function sigCell(r, i) {
    const src = r.newSig ? (r.newSigUrl ||= URL.createObjectURL(r.newSig)) : r.sig;
    if (src) return `<button type="button" class="sig-btn" data-sign="${i}" title="Sign again"><img class="sig" src="${src}" alt="signature"></button>${r.newSig ? '<span class="tag">new</span>' : ''}`;
    return `<button type="button" class="btn small" data-sign="${i}">Sign</button>`;
  }
  function rowClass(r) {
    if (r.removed) return 'removed';
    if (!r.id) return 'new';
    return changed(r) ? 'changed' : '';
  }
  function render() {
    const today = todayIso();
    grid.innerHTML = `<table class="grid"><thead><tr>${TECH_COLS.map(([, h]) => `<th>${h}</th>`).join('')}<th>Signature</th><th></th></tr></thead><tbody>${rows
      .map(
        (r, i) => `<tr data-i="${i}" class="${rowClass(r)}">${TECH_COLS.map(([path, , kind]) => {
          const v = getPath(r.cur, path);
          if (kind === 'trade') return `<td class="trade-cell">${tradeSelect(path, v, app.esc, r.removed)}</td>`;
          if (kind === 'check') return `<td class="c"><input type="checkbox" data-f="${path}" ${v ? 'checked' : ''} ${r.removed ? 'disabled' : ''} aria-label="${path}"></td>`;
          const bad = kind === 'date' && v && v < today ? 'bad' : '';
          const ph = path === 'signName' ? ` placeholder="${app.esc(r.cur.name)}"` : '';
          return `<td><input type="${kind}" class="${bad}" data-f="${path}" value="${app.esc(v)}"${ph} ${r.removed ? 'disabled' : ''} autocomplete="off"></td>`;
        }).join('')}<td class="c sigcell">${r.removed ? '' : sigCell(r, i)}</td>
        <td class="c"><button type="button" class="x" data-del="${i}" title="${r.removed ? 'Keep this technician' : 'Remove this technician'}">${r.removed ? 'Undo' : '×'}</button></td></tr>`
      )
      .join('')}</tbody></table>${rows.length ? '' : '<p class="empty">No technicians yet. Click + Add row.</p>'}`;
    w.note();
  }
  const rowOf = (el) => rows[+el.closest('tr').dataset.i];

  grid.addEventListener('input', (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    const r = rowOf(e.target);
    const tr = e.target.closest('tr');
    setPath(r.cur, f, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
    // typing a licence or an expiry means they hold it
    const tick = (p) => {
      setPath(r.cur, p, true);
      $(`[data-f="${p}"]`, tr).checked = true;
    };
    if ((f === 'siteSafe.licenceNumber' || f === 'siteSafe.expiry') && e.target.value) tick('siteSafe.held');
    if (f === 'mewp.expiry' && e.target.value) tick('mewp.held');
    if (f === 'name') $('[data-f="signName"]', tr).placeholder = e.target.value;
    if (e.target.type === 'date') e.target.classList.toggle('bad', !!e.target.value && e.target.value < todayIso());
    tr.className = rowClass(r);
    w.note();
  });

  grid.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const i = +del.dataset.del;
      if (!rows[i].id) rows.splice(i, 1);
      else rows[i].removed = !rows[i].removed;
      return render();
    }
    const sign = e.target.closest('[data-sign]');
    if (sign) signRow(rows[+sign.dataset.sign]);
  });

  // The signature is kept with the row and saved with the rest.
  let uploadFor = null;
  function signRow(r) {
    const shown = r.cur.signName || r.cur.name;
    app.openSignPad({
      title: 'Sign · Technician',
      sub: `${r.cur.name || 'New technician'} · saved when you click Save changes`,
      nameLabel: 'Name as signed',
      name: shown,
      upload: () => {
        uploadFor = r;
        $('#tm-sig-file').value = '';
        $('#tm-sig-file').click();
      },
      save: async (name, blob) => {
        setSig(r, blob);
        if (name !== shown) {
          if (!r.cur.name) r.cur.name = name;
          r.cur.signName = name === r.cur.name ? '' : name;
        }
        render();
      },
    });
  }
  function setSig(r, blob) {
    if (r.newSigUrl) URL.revokeObjectURL(r.newSigUrl);
    r.newSigUrl = '';
    r.newSig = blob;
  }
  $('#tm-sig-file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file || !uploadFor) return;
    setSig(uploadFor, file);
    uploadFor = null;
    render();
  });

  $('#tm-add').addEventListener('click', () => {
    rows.push({ id: null, orig: null, cur: techFields(), sig: '', newSig: null, removed: false });
    render();
    $$('#tm-grid tr[data-i]').pop().querySelector('[data-f="name"]').focus();
    grid.scrollTop = grid.scrollHeight;
  });

  $('#btn-tech-manage').addEventListener('click', () => w.open());

  $('#tm-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const todo = rows.filter(changed);
    const unnamed = todo.find((r) => !r.removed && !r.cur.name.trim());
    if (unnamed) return w.error('Every technician needs a name.');
    w.error('');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    const done = { added: 0, changed: 0, removed: 0 };
    try {
      // one at a time; each row is marked done, so a retry after an error
      // doesn't add anyone twice
      for (const r of todo) {
        if (r.removed) {
          await app.db.removeTechnician(r.id);
          rows.splice(rows.indexOf(r), 1);
          done.removed++;
          continue;
        }
        const added = !r.id;
        r.id = await app.db.saveTechnician(r.id, r.cur, r.newSig);
        r.orig = structuredClone(r.cur);
        setSig(r, null);
        done[added ? 'added' : 'changed']++;
      }
      w.close(true);
      await app.refresh();
      app.flash(`Technicians saved: ${summary(done)}.`);
    } catch (err) {
      w.error(err.message);
      render();
      app.refresh().catch(() => {});
    } finally {
      btn.textContent = 'Save changes';
      w.note();
    }
  });
}

const summary = (d) =>
  [d.added && `${d.added} added`, d.changed && `${d.changed} changed`, d.removed && `${d.removed} removed`].filter(Boolean).join(', ') || 'no changes';

// ---------- JSAs ----------
const JSA_COLS = [
  ['title', 'JSA name'],
  ['trade', 'Trade'],
  ['heading', 'Heading'],
  ['task', 'Task'],
];
const jsaFields = (j) => ({ title: j.title || '', trade: jsaTrade(j), heading: j.heading || '', task: j.task || '' });

function jsaWindow(app) {
  let rows = [];
  const changed = (r) => r.removed || !same(r.cur, r.orig);
  const w = shell('jsa-manage', {
    changes: () => rows.filter(changed).length,
    onOpen() {
      rows = [];
      $('#jm-filter').value = '';
      merge();
    },
  });
  const grid = $('#jm-grid');
  const toRow = (j) => ({ id: j.id, orig: jsaFields(j), cur: jsaFields(j), steps: (j.steps || []).length, uploadedAt: j.uploadedAt || '', sourceFile: j.sourceFile || '', source: j.source || '', removed: false, added: false });

  // Adds JSAs that are new since the window opened (a Word file was just
  // added), keeping what was typed in the other rows.
  function merge(markNew) {
    const have = new Set(rows.map((r) => r.id));
    for (const j of app.data().jsas) {
      if (have.has(j.id)) continue;
      const r = toRow(j);
      r.added = !!markNew;
      rows.push(r);
    }
    render();
  }
  document.addEventListener('sssp:data', () => !w.modal.hidden && merge(true));

  function render() {
    const q = $('#jm-filter').value.trim().toLowerCase();
    const shown = rows.map((r, i) => [r, i]).filter(([r]) => !q || `${r.cur.title} ${r.cur.heading} ${r.cur.task}`.toLowerCase().includes(q));
    grid.innerHTML = `<table class="grid"><thead><tr>${JSA_COLS.map(([, h]) => `<th>${h}</th>`).join('')}<th>Steps</th><th>Uploaded</th><th>Word file</th><th></th></tr></thead><tbody>${shown
      .map(
        ([r, i]) => `<tr data-i="${i}" class="${r.removed ? 'removed' : changed(r) ? 'changed' : r.added ? 'new' : ''}">${JSA_COLS.map(
          ([f]) =>
            f === 'trade'
              ? `<td class="trade-cell">${tradeSelect(f, r.cur[f], app.esc, r.removed)}</td>`
              : `<td class="${f === 'task' ? 'wide' : ''}"><input type="text" data-f="${f}" value="${app.esc(r.cur[f])}" ${r.removed ? 'disabled' : ''} autocomplete="off"></td>`
        ).join('')}
        <td class="ro c">${r.steps}</td><td class="ro">${r.uploadedAt ? app.dayOf(r.uploadedAt) : ''}</td>
        <td class="c">${r.sourceFile ? `<button type="button" class="link" data-word="${i}" title="${app.esc(r.source || 'Download the Word file')}">Download</button>` : '<span class="hint" title="Added before Word files were kept online">-</span>'}</td>
        <td class="c"><button type="button" class="x" data-del="${i}" title="${r.removed ? 'Keep this JSA' : 'Remove this JSA from the list'}">${r.removed ? 'Undo' : '×'}</button></td></tr>`
      )
      .join('')}</tbody></table>${shown.length ? '' : `<p class="empty">${rows.length ? 'No JSA matches.' : 'No JSAs yet. Click + Add JSA.'}</p>`}`;
    w.note();
  }
  const rowOf = (el) => rows[+el.closest('tr').dataset.i];

  grid.addEventListener('input', (e) => {
    const f = e.target.dataset.f;
    if (!f) return;
    const r = rowOf(e.target);
    r.cur[f] = e.target.value;
    e.target.closest('tr').className = changed(r) ? 'changed' : r.added ? 'new' : '';
    w.note();
  });
  grid.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const r = rows[+del.dataset.del];
      r.removed = !r.removed;
      return render();
    }
    const word = e.target.closest('[data-word]');
    if (word) {
      const r = rows[+word.dataset.word];
      try {
        const blob = await app.db.jsaWordFile(r.sourceFile);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = r.source || `JSA - ${r.cur.title}.docx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      } catch (err) {
        w.error(err.message);
      }
    }
  });
  $('#jm-filter').addEventListener('input', render);
  // the same file picker as "+ Add JSA" in the panel; saved straight away
  $('#jm-add').addEventListener('click', () => {
    $('#jsa-file').value = '';
    $('#jsa-file').click();
  });
  $('#btn-jsa-manage').addEventListener('click', () => w.open());

  $('#jm-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const todo = rows.filter(changed);
    const unnamed = todo.find((r) => !r.removed && !String(r.cur.title).trim());
    if (unnamed) return w.error('Every JSA needs a name.');
    w.error('');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    const done = { added: 0, changed: 0, removed: 0 };
    try {
      for (const r of todo) {
        if (r.removed) {
          await app.db.removeJsa(r.id);
          rows.splice(rows.indexOf(r), 1);
          const st = app.state();
          st.jsaIds = st.jsaIds.filter((x) => x !== r.id);
          done.removed++;
          continue;
        }
        for (const [f] of JSA_COLS) {
          if (r.cur[f] === r.orig[f]) continue;
          await app.db.editItem('jsa', r.id, f, r.cur[f]);
          r.orig[f] = r.cur[f];
        }
        done.changed++;
      }
      w.close(true);
      await app.refresh();
      app.flash(`JSAs saved: ${summary(done)}.`);
    } catch (err) {
      w.error(err.message);
      render();
      app.refresh().catch(() => {});
    } finally {
      btn.textContent = 'Save changes';
      w.note();
    }
  });
}
