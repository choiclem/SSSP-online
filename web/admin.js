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

// Reset a PM's schedule: the logins linked to a PM
function fillResetPick() {
  const pick = $('#reset-user');
  const keep = pick.value;
  const pms = users.filter((u) => u.manager_id);
  const pmName = (u) => (managers.find((m) => m.id === u.manager_id) || {}).name || '(removed PM)';
  pick.innerHTML = pms.length
    ? pms.map((u) => `<option value="${esc(u.id)}">${esc(pmName(u))} · ${esc(u.email)}</option>`).join('')
    : '<option value="">No PM accounts</option>';
  if (pms.some((u) => u.id === keep)) pick.value = keep;
  $('#btn-reset-sched').disabled = !pms.length;
}

// What to clear: the calendar before a date (today - 90 days, or the 1st of this
// month), or everything. Dates are this computer's (New Zealand) dates.
const isoDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nzDate = (iso) => iso.split('-').reverse().join('/');
function resetChoices() {
  const now = new Date();
  const d90 = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 90);
  const month1 = new Date(now.getFullYear(), now.getMonth(), 1);
  return [
    { value: '90', before: isoDate(d90), label: `Calendar older than 90 days (before ${nzDate(isoDate(d90))})` },
    { value: 'month', before: isoDate(month1), label: `Calendar before this month (before ${nzDate(isoDate(month1))})` },
    { value: 'all', before: null, label: 'Everything: projects, technicians, calendar, lists' },
  ];
}
function fillResetWhat() {
  const pick = $('#reset-what');
  const keep = pick.value || '90';
  pick.innerHTML = resetChoices().map((c) => `<option value="${c.value}">${esc(c.label)}</option>`).join('');
  pick.value = keep;
}

$('#btn-reset-sched').addEventListener('click', async () => {
  const u = users.find((x) => x.id === $('#reset-user').value);
  if (!u) return;
  fillResetWhat(); // dates as of now
  const what = resetChoices().find((c) => c.value === $('#reset-what').value);
  const pm = (managers.find((m) => m.id === u.manager_id) || {}).name;
  const who = pm ? `${pm} (${u.email})` : u.email;
  const question = what.before
    ? `Remove the calendar days before ${nzDate(what.before)} from the scheduler of ${who}?\n\nThose days and their comments are removed. Projects, technicians and the Urgent/New lists stay. The schedule as it was is kept in their History for today, so they can go back to it.`
    : `Empty the whole scheduler of ${who}?\n\nAll their projects, technicians, calendar days and Urgent/New lists are removed. The schedule as it was is kept in their History for today, so they can go back to it.`;
  if (!confirm(question)) return;
  const btn = $('#btn-reset-sched');
  btn.disabled = true;
  try {
    const n = await db.resetSchedule(u.id, what.before);
    const days = `${n} calendar day${n === 1 ? '' : 's'}`;
    if (n < 0) say(`${u.email} has no saved schedule yet: nothing to reset.`);
    else if (what.before && n === 0) say(`${u.email}: nothing before ${nzDate(what.before)}, so nothing changed.`);
    else if (what.before) say(`${u.email}: removed ${days} before ${nzDate(what.before)}. The old schedule is in their History for today.`);
    else say(`${u.email}: scheduler emptied (${days}). The old schedule is in their History for today.`);
  } catch (err) {
    say(err.message, 'bad');
  } finally {
    btn.disabled = false;
  }
});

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
  fillResetPick();
  fillResetWhat();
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

// ---------- scheduler settings: BC job page and public holidays ----------
const holidaysText = (list) => (list || []).map((h) => [h.date, h.name, h.note].filter(Boolean).join(' | ')).join('\n');

// "2027-04-26 | Anzac Day | note" per line (a date as 26/04/2027 is fine too)
function parseHolidays(text) {
  const list = [];
  const bad = [];
  text.split('\n').forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    const parts = t.split('|').map((x) => x.trim());
    let date = parts[0];
    const dmy = date.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (dmy) date = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const real = m && new Date(+m[1], m[2] - 1, +m[3]).getDate() === +m[3] && +m[2] >= 1 && +m[2] <= 12;
    if (!real || !parts[1]) return bad.push(i + 1);
    const h = { date, name: parts[1] };
    if (parts.length > 2 && parts.slice(2).join(' | ')) h.note = parts.slice(2).join(' | ');
    list.push(h);
  });
  list.sort((a, b) => a.date.localeCompare(b.date));
  return { list, bad };
}

async function loadSchedulerSettings() {
  const s = await db.getSchedulerSettings();
  const form = $('#sched-form');
  form.bc.value = s.bcJobBase || '';
  form.holidays.value = holidaysText(s.holidays);
}

$('#sched-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  // a whole job card link pasted: keep only the Jobs page part
  let bc = form.bc.value.trim().replace(/&(bookmark|filter)=.*$/, '');
  if (bc && !/^https:\/\/[^\s]+$/.test(bc)) return say('The BC job page should be a web address starting with https://', 'bad');
  const { list, bad } = parseHolidays(form.holidays.value);
  if (bad.length) return say(`Public holidays: line${bad.length > 1 ? 's' : ''} ${bad.join(', ')} need${bad.length > 1 ? '' : 's'} a date (2027-01-01) and a name, like "2027-01-01 | New Year's Day".`, 'bad');
  const btn = form.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    await db.saveSchedulerSettings({ bcJobBase: bc, holidays: list });
    form.bc.value = bc;
    form.holidays.value = holidaysText(list);
    say(`Scheduler settings saved: ${list.length} public holiday${list.length === 1 ? '' : 's'}${bc ? ', BC job page set' : ''}.`);
  } catch (err) {
    say(err.message, 'bad');
  } finally {
    btn.disabled = false;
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
  await Promise.all([load(), loadSchedulerSettings()]);
})().catch((err) => say(err.message, 'bad'));
