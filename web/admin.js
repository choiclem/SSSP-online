// Admin page: users, their roles, password reset requests. Only an admin gets
// answers here: the rules in Supabase refuse everyone else.
import * as db from './db.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-NZ', { dateStyle: 'medium', timeStyle: 'short' }) : '-');
let me = null;
let users = [];
let managers = []; // PMs to link a login to
let msgTimer = null;

function say(text, cls = 'ok') {
  clearTimeout(msgTimer);
  $('#msg').textContent = text;
  $('#msg').className = 'admin-msg ' + cls;
  msgTimer = setTimeout(() => ($('#msg').textContent = ''), 5000);
}

// one row: email, role, dates, actions (or, when setting a password, a password box)
function row(u, { request } = {}) {
  const self = me && u.id === me.id;
  const id = esc(u.id);
  const email = esc(u.email);
  const acts = `
    <button class="btn small${request ? ' primary' : ''}" data-act="pw" data-id="${id}">Set password</button>
    ${request ? '' : `<button class="btn small" data-act="role" data-id="${id}" data-role="${u.role === 'admin' ? 'user' : 'admin'}"${self ? ' disabled title="You can\'t change your own role"' : ''}>${u.role === 'admin' ? 'Make user' : 'Make admin'}</button>
    <button class="btn small danger" data-act="del" data-id="${id}"${self ? ' disabled title="You can\'t delete your own account"' : ''}>Delete</button>`}`;
  const info = request
    ? `<td><b>${email}</b></td><td class="req">asked ${esc(when(u.reset_requested_at))}</td>`
    : `<td><b>${email}</b>${self ? ' <span class="hint">(you)</span>' : ''}${u.reset_requested_at ? ' <span class="req">· reset asked</span>' : ''}</td>
       <td><span class="role ${u.role}">${u.role === 'admin' ? 'Admin' : 'User'}</span></td><td>${pmCell(u)}</td><td>${esc(when(u.created_at))}</td><td>${esc(when(u.last_login))}</td><td class="num">${u.pdf_count == null ? '-' : u.pdf_count}</td>`;
  return `<tr data-row="${id}">${info}<td><div class="acts">${acts}</div></td></tr>`;
}

// PM: which PM this login is. A PM account starts every new SSSP with that PM
// and opens the scheduler. "-" before supabase/pm-link.sql is run.
function pmCell(u) {
  if (u.manager_id === undefined) return '-';
  const known = managers.some((m) => m.id === u.manager_id);
  const opts = managers.map((m) => `<option value="${esc(m.id)}"${m.id === u.manager_id ? ' selected' : ''}>${esc(m.name)}</option>`).join('');
  // a link to a PM that was removed from the list since
  const gone = u.manager_id && !known ? `<option value="${esc(u.manager_id)}" selected>(removed PM)</option>` : '';
  return `<select class="pm-pick" data-pm-for="${esc(u.id)}" aria-label="PM for ${esc(u.email)}"><option value="">Not a PM</option>${opts}${gone}<option value="+">+ New PM…</option></select>`;
}

function render() {
  const reqs = users.filter((u) => u.reset_requested_at);
  $('#req-card').hidden = !reqs.length;
  $('#req-count').textContent = reqs.length ? `(${reqs.length})` : '';
  $('#req-rows').innerHTML = reqs.map((u) => row(u, { request: true })).join('');
  $('#user-count').textContent = `(${users.length})`;
  const counted = users.some((u) => u.pdf_count != null);
  $('#pdf-total').textContent = counted
    ? `· ${users.reduce((n, u) => n + (u.pdf_count || 0), 0)} PDFs created in total`
    : '· PDF count not set up yet: run supabase/pdf-count.sql in Supabase';
  $('#user-rows').innerHTML = users.map((u) => row(u)).join('');
  $('#pm-note').textContent = users.some((u) => u.manager_id !== undefined) ? '' : 'PM accounts are not set up yet: run supabase/pm-link.sql in Supabase.';
}

async function load() {
  [users, managers] = await Promise.all([db.listUsers(), db.listManagers()]);
  render();
}

// PM picked for a login: link it (or "+ New PM…": add the PM, then link)
document.addEventListener('change', async (e) => {
  const pick = e.target.closest('[data-pm-for]');
  if (!pick) return;
  const u = users.find((x) => x.id === pick.dataset.pmFor);
  if (!u) return;
  try {
    let id = pick.value;
    if (id === '+') {
      const name = (prompt(`Name of the PM for ${u.email}:`, '') || '').replace(/\s+/g, ' ').trim();
      if (!name) return render();
      const same = managers.find((m) => m.name.toLowerCase() === name.toLowerCase());
      id = same ? same.id : (await db.addManager({ name, phone: '' })).id;
    }
    await db.setUserPm(u.id, id);
    await load();
    const m = managers.find((x) => x.id === id);
    say(m ? `${u.email} is now the PM ${m.name}.` : `${u.email} is no longer a PM.`);
  } catch (err) {
    say(err.message, 'bad');
    render();
  }
});

// "Set password": swap the buttons for a password box in that row
function askPassword(btn) {
  const cell = btn.closest('.acts');
  const id = btn.dataset.id;
  const u = users.find((x) => x.id === id);
  cell.innerHTML = `<input type="text" placeholder="New password (6+)" aria-label="New password for ${esc(u && u.email)}" autocomplete="off">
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
  const u = users.find((x) => x.id === id);
  const email = u ? u.email : '';
  try {
    if (btn.dataset.act === 'pw') return askPassword(btn);
    if (btn.dataset.act === 'cancel') return render();
    if (btn.dataset.act === 'pw-save') {
      const password = $('input', btn.closest('.acts')).value;
      if (password.length < 6) return say('Use a password of at least 6 characters.', 'bad');
      await db.setUserPassword(id, password);
      say(`New password set for ${email}. Let them know what it is.`);
    } else if (btn.dataset.act === 'role') {
      await db.setUserRole(id, btn.dataset.role);
      say(`${email} is now ${btn.dataset.role === 'admin' ? 'an admin' : 'a user'}.`);
    } else if (btn.dataset.act === 'del') {
      if (!confirm(`Delete the account ${email}?\n\nThey won't be able to log in any more. This can't be undone.`)) return;
      await db.deleteUser(id);
      say(`Deleted ${email}.`);
    }
    await load();
  } catch (err) {
    say(err.message, 'bad');
  }
});

$('#add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const email = f.elements.id.value.trim();
  const password = f.elements.password.value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return say('Enter their email address.', 'bad');
  if (password.length < 6) return say('Use a password of at least 6 characters.', 'bad');
  try {
    await db.addUser(email, password, f.elements.role.value);
    f.reset();
    say(`Added ${email}. Let them know their password.`);
    await load();
  } catch (err) {
    say(err.message, 'bad');
  }
});

$('#btn-logout').addEventListener('click', async () => {
  await db.logOut();
  location.href = 'login.html';
});

(async () => {
  me = await db.me();
  if (!me) return location.replace('login.html');
  if (me.role !== 'admin') return location.replace('./');
  $('#me').textContent = me.email;
  await load();
})().catch((err) => say(err.message, 'bad'));
