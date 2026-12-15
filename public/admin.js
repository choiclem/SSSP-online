// Admin page: users, their roles, password reset requests.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-NZ', { dateStyle: 'medium', timeStyle: 'short' }) : '-');
let me = null;
let users = [];
let msgTimer = null;

async function api(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  if (r.status === 401) location.href = '/login.html?next=/admin.html';
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || r.statusText);
  return body;
}
function say(text, cls = 'ok') {
  clearTimeout(msgTimer);
  $('#msg').textContent = text;
  $('#msg').className = 'admin-msg ' + cls;
  msgTimer = setTimeout(() => ($('#msg').textContent = ''), 5000);
}

// one row: ID, role, dates, actions (or, when setting a password, a password box)
function row(u, { request } = {}) {
  const self = me && u.id === me.id;
  const id = esc(u.id);
  const acts = `
    <button class="btn small${request ? ' primary' : ''}" data-act="pw" data-id="${id}">Set password</button>
    ${request ? '' : `<button class="btn small" data-act="role" data-id="${id}" data-role="${u.role === 'admin' ? 'user' : 'admin'}"${self ? ' disabled title="You can\'t change your own role"' : ''}>${u.role === 'admin' ? 'Make user' : 'Make admin'}</button>
    <button class="btn small danger" data-act="del" data-id="${id}"${self ? ' disabled title="You can\'t delete your own account"' : ''}>Delete</button>`}`;
  const info = request
    ? `<td><b>${id}</b></td><td class="req">asked ${esc(when(u.resetRequested))}</td>`
    : `<td><b>${id}</b>${self ? ' <span class="hint">(you)</span>' : ''}${u.resetRequested ? ' <span class="req">· reset asked</span>' : ''}</td>
       <td><span class="role ${u.role}">${u.role === 'admin' ? 'Admin' : 'User'}</span></td><td>${esc(when(u.created))}</td><td>${esc(when(u.lastLogin))}</td>`;
  return `<tr data-row="${id}">${info}<td><div class="acts">${acts}</div></td></tr>`;
}

function render() {
  const reqs = users.filter((u) => u.resetRequested);
  $('#req-card').hidden = !reqs.length;
  $('#req-count').textContent = reqs.length ? `(${reqs.length})` : '';
  $('#req-rows').innerHTML = reqs.map((u) => row(u, { request: true })).join('');
  $('#user-count').textContent = `(${users.length})`;
  $('#user-rows').innerHTML = users.map((u) => row(u)).join('');
}

async function load() {
  users = await api('/api/admin/users');
  render();
}

// "Set password": swap the buttons for a password box in that row
function askPassword(btn) {
  const cell = btn.closest('.acts');
  const id = btn.dataset.id;
  cell.innerHTML = `<input type="text" placeholder="New password" aria-label="New password for ${esc(id)}" autocomplete="off">
    <button class="btn small primary" data-act="pw-save" data-id="${esc(id)}">Save</button>
    <button class="btn small" data-act="cancel">Cancel</button>`;
  const input = $('input', cell);
  input.focus();
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('[data-act="pw-save"]', cell).click();
    if (e.key === 'Escape') render();
  });
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn || btn.disabled) return;
  const id = btn.dataset.id;
  const enc = encodeURIComponent(id || '');
  try {
    if (btn.dataset.act === 'pw') return askPassword(btn);
    if (btn.dataset.act === 'cancel') return render();
    if (btn.dataset.act === 'pw-save') {
      const password = $('input', btn.closest('.acts')).value;
      if (!password) return say('Type the new password first.', 'bad');
      await api(`/api/admin/users/${enc}/password`, { method: 'POST', body: JSON.stringify({ password }) });
      say(`New password set for ${id}. Let them know what it is.`);
    } else if (btn.dataset.act === 'role') {
      await api(`/api/admin/users/${enc}/role`, { method: 'POST', body: JSON.stringify({ role: btn.dataset.role }) });
      say(`${id} is now ${btn.dataset.role === 'admin' ? 'an admin' : 'a user'}.`);
    } else if (btn.dataset.act === 'del') {
      if (!confirm(`Delete the account ${id}?\n\nThey won't be able to log in any more. This can't be undone.`)) return;
      await api(`/api/admin/users/${enc}`, { method: 'DELETE' });
      say(`Deleted ${id}.`);
    }
    await load();
  } catch (err) {
    say(err.message, 'bad');
  }
});

$('#add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const u = await api('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({ id: f.elements.id.value, password: f.elements.password.value, role: f.elements.role.value }),
    });
    f.reset();
    say(`Added ${u.id}.`);
    await load();
  } catch (err) {
    say(err.message, 'bad');
  }
});

$('#btn-logout').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  location.href = '/login.html';
});

(async () => {
  me = await api('/api/auth/me');
  if (!me.id) return (location.href = '/login.html?next=/admin.html');
  $('#me').textContent = me.id;
  await load();
})().catch((err) => say(err.message, 'bad'));
