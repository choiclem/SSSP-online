// Everything the app reads and saves, on Supabase: logins, PMs, technicians,
// JSAs, settings. Quotation PDFs and JSA Word files are read here in the
// browser. What the logged-in user may do is decided by the rules in
// supabase/schema.sql, not by this file.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { defaultState } from './render/context.js';
import { applyEdit } from './edit.js';
import { parseJsaDocx, slugify as jsaSlug } from './import/jsa-docx.js';
import { parseQuote } from './import/quote.js';
import { TRADES, jsaTrade } from './render/trade.js';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'sssp-login' },
});

export const OFFLINE = "Can't reach the SSSP database. Check the internet connection and try again.";

// Supabase answers with { data, error }: turn errors into plain messages.
function check({ data, error }, what) {
  if (!error) return data;
  const msg = String(error.message || error);
  let text = msg;
  if (/fetch|network|load failed/i.test(msg)) text = OFFLINE;
  else if (/JWT|not authenticated|invalid claim/i.test(msg)) text = 'Your login has expired. Please log in again.';
  else if (/row-level security|permission denied/i.test(msg)) text = `You are not allowed to ${what || 'do that'}.`;
  const e = new Error(text);
  e.code = error.code;
  throw e;
}

const byName = (a, b) => String(a.name || a.title).localeCompare(String(b.name || b.title));
const TABLE = { jsa: 'jsas', technicians: 'technicians', managers: 'managers' };

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// A free id like "jane-smith" or "jane-smith-2" (deleted rows keep theirs).
async function freeId(table, name, fallback) {
  const base = slugify(name) || fallback;
  const rows = check(await sb.from(table).select('id').like('id', `${base}%`), 'read the list');
  const taken = new Set(rows.map((r) => r.id));
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

// ---------- reading ----------
// Shape matches what the screen used before: signature = image as a data: URL.
export async function loadData() {
  const [settings, managers, technicians, jsas] = await Promise.all([
    sb.from('settings').select('data').eq('id', 1).maybeSingle(),
    sb.from('managers').select('id,data,signature').is('deleted_at', null),
    sb.from('technicians').select('id,data,signature').is('deleted_at', null),
    sb.from('jsas').select('id,data,source_file').is('deleted_at', null),
  ]);
  const s = check(settings, 'read the settings');
  if (!s) throw new Error('The settings are missing in Supabase (run supabase/seed-data.sql).');
  const person = (r) => ({ ...r.data, id: r.id, signature: r.signature || '' });
  const out = {
    settings: s.data,
    managers: check(managers, 'read the PMs').map(person).sort(byName),
    technicians: check(technicians, 'read the technicians').map(person).sort(byName),
    jsas: check(jsas, 'read the JSAs')
      .map((r) => ({ ...r.data, id: r.id, sourceFile: r.source_file || '' }))
      .sort(byName),
  };
  out.defaults = defaultState(out.settings, out.managers);
  return out;
}

export async function getItem(target, id) {
  const row = check(await sb.from(TABLE[target]).select('data').eq('id', id).maybeSingle(), 'read that');
  if (!row) throw new Error('It no longer exists. Reload the page.');
  return { ...row.data, id };
}

// One field of a JSA or technician, changed from the preview. If someone else
// saved the same item a moment ago, their change is read first and kept.
export async function editItem(target, id, path, value) {
  const table = TABLE[target];
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = check(await sb.from(table).select('data,updated_at').eq('id', id).maybeSingle(), 'read that');
    if (!row) throw new Error('It no longer exists. Reload the page.');
    const item = applyEdit(target, structuredClone(row.data), path, value);
    const done = check(await sb.from(table).update({ data: item }).eq('id', id).eq('updated_at', row.updated_at).select('id'), 'change that');
    if (done.length) return item;
  }
  throw new Error('Someone else is changing this right now. Try again.');
}

// ---------- signatures ----------
// An image file or a drawn signature → a data: URL, scaled down so it stays small.
export async function imageData(blob) {
  if (!/^image\/(png|jpeg)$/.test(blob.type || 'image/png')) throw new Error('Use a PNG or JPG image.');
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 900 / img.naturalWidth, 320 / img.naturalHeight);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * scale));
    c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return blob.type === 'image/jpeg' ? c.toDataURL('image/jpeg', 0.88) : c.toDataURL('image/png');
  } catch {
    throw new Error('That image could not be read. Use a PNG or JPG.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function saveSignature(kind, id, blob) {
  const signature = await imageData(blob);
  const done = check(await sb.from(TABLE[kind]).update({ signature }).eq('id', id).select('id'), 'save the signature');
  if (!done.length) throw new Error('Unknown person.');
  return signature;
}

// ---------- adding people ----------
export async function addTechnician(input, signatureBlob) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Name is required');
  const data = {
    name,
    trade: TRADES[input.trade] ? input.trade : 'sprinkler',
    signName: String(input.signName || '').trim() || name,
    phone: String(input.phone || '').trim(),
    siteSafe: {
      held: !!(input.siteSafeLicence || input.siteSafeExpiry),
      licenceNumber: String(input.siteSafeLicence || '').trim(),
      expiry: String(input.siteSafeExpiry || '').trim(),
    },
    mewp: { held: !!input.mewpExpiry, expiry: String(input.mewpExpiry || '').trim() },
  };
  const signature = signatureBlob ? await imageData(signatureBlob) : null;
  const id = await freeId('technicians', name, 'technician');
  check(await sb.from('technicians').insert({ id, data, signature }), 'add technicians');
  return { id };
}

// The technician fields the Manage window edits, tidied.
function cleanTech(d = {}) {
  const s = (v) => String(v == null ? '' : v).trim();
  const ss = d.siteSafe || {};
  const mw = d.mewp || {};
  return {
    name: s(d.name),
    trade: TRADES[d.trade] ? d.trade : 'sprinkler',
    signName: s(d.signName) || s(d.name),
    phone: s(d.phone),
    siteSafe: { held: !!ss.held, licenceNumber: s(ss.licenceNumber), expiry: s(ss.expiry) },
    mewp: { held: !!mw.held, expiry: s(mw.expiry) },
  };
}

// Adds (id = null) or changes a technician from the Manage window. Other
// fields already saved for them are kept. Returns the id.
export async function saveTechnician(id, fields, signatureBlob) {
  const clean = cleanTech(fields);
  if (!clean.name) throw new Error('Every technician needs a name.');
  for (const d of [clean.siteSafe.expiry, clean.mewp.expiry]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('Dates must be YYYY-MM-DD.');
  const signature = signatureBlob ? await imageData(signatureBlob) : null;
  if (!id) {
    const newId = await freeId('technicians', clean.name, 'technician');
    check(await sb.from('technicians').insert({ id: newId, data: clean, signature }), 'add technicians');
    return newId;
  }
  const row = check(await sb.from('technicians').select('data').eq('id', id).maybeSingle(), 'read the technicians');
  if (!row) throw new Error(`${clean.name} was removed by someone else. Close the window and open it again.`);
  const patch = { data: { ...row.data, ...clean } };
  if (signature) patch.signature = signature;
  check(await sb.from('technicians').update(patch).eq('id', id), 'change technicians');
  return id;
}

// "Remove" hides the technician (signature and details are kept): an admin can
// bring them back by clearing deleted_at in Supabase.
export async function removeTechnician(id) {
  check(await sb.from('technicians').update({ deleted_at: new Date().toISOString() }).eq('id', id), 'remove technicians');
}

// The original Word file of a JSA, as a Blob.
export async function jsaWordFile(path) {
  const { data, error } = await sb.storage.from('jsa-files').download(path);
  if (error) throw new Error('The Word file could not be downloaded.');
  return data;
}

// A PM typed in the PM box, saved the first time they sign.
export async function addManager({ name, phone }, signatureBlob) {
  const clean = String(name || '').replace(/\s+/g, ' ').trim();
  if (!clean) throw new Error('Name is required');
  const signature = signatureBlob ? await imageData(signatureBlob) : null;
  const id = await freeId('managers', clean, 'pm');
  check(await sb.from('managers').insert({ id, data: { name: clean, title: 'Project Manager', phone: String(phone || '').trim() }, signature }), 'add PMs');
  return { id };
}

// ---------- JSAs ----------
// Reads an Argus JSA Word file, saves its content, and keeps the original file.
// Throws code 'EXISTS' when a JSA with that name is already in the list.
export async function importJsa(file, { replace = false } = {}) {
  if (!window.JSZip) throw new Error('The Word reader did not load. Reload the page.');
  const buffer = await file.arrayBuffer();
  const { jsa, warnings } = await parseJsaDocx(buffer, file.name, { JSZip: window.JSZip, DOMParser: window.DOMParser }).catch((e) => {
    throw new Error(/zip|central directory/i.test(e.message) ? 'This file is not a Word .docx document.' : e.message);
  });
  if (!jsa.id) jsa.id = jsaSlug(jsa.title) || 'jsa';
  jsa.uploadedAt = new Date().toISOString(); // shown in the JSA list
  jsa.trade = jsaTrade(jsa); // "alarm" in the name → fire alarm, else sprinkler (changeable in Manage)
  const existing = check(await sb.from('jsas').select('id,deleted_at').eq('id', jsa.id).maybeSingle(), 'read the JSAs');
  if (existing && !existing.deleted_at && !replace) {
    const e = new Error(`A JSA called "${jsa.title}" already exists.`);
    e.code = 'EXISTS';
    throw e;
  }
  // the original Word file, for downloading or reading again later
  let source_file = null;
  const path = `${jsa.id}.docx`;
  const up = await sb.storage.from('jsa-files').upload(path, file, { upsert: true, contentType: file.type || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  if (up.error) warnings.push(`the original Word file was not kept (${up.error.message})`);
  else source_file = path;
  check(await sb.from('jsas').upsert({ id: jsa.id, data: jsa, source_file, deleted_at: null }), 'add JSAs');
  return { id: jsa.id, title: jsa.title, steps: jsa.steps.length, warnings };
}

// "Delete" hides the JSA; an admin can bring it back (clear deleted_at in Supabase).
export async function removeJsa(id) {
  check(await sb.from('jsas').update({ deleted_at: new Date().toISOString() }).eq('id', id), 'remove JSAs');
}

// ---------- quotation PDF ----------
let pdfjsPromise = null;
function pdfjs() {
  if (!pdfjsPromise) {
    const base = new URL('./vendor/pdfjs/', import.meta.url).href;
    pdfjsPromise = import(base + 'pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
      return m;
    });
  }
  return pdfjsPromise;
}
// Nothing is stored: the quotation only fills in the form.
export async function readQuote(file) {
  const { getDocument } = await pdfjs();
  return parseQuote(await file.arrayBuffer(), getDocument);
}

// ---------- logins ----------
const AUTH_TEXT = [
  [/invalid login credentials/i, 'Wrong email or password.'],
  [/user already registered|already been registered/i, 'There is already an account with that email. Log in instead.'],
  [/password should be at least (\d+)/i, (m) => `Use a password of at least ${m[1]} characters.`],
  [/unable to validate email|invalid email|email address .* is invalid/i, 'Enter a valid email address.'],
  [/fetch|network/i, OFFLINE],
];
function authCheck({ data, error }) {
  if (!error) return data;
  const msg = String(error.message || error);
  for (const [re, text] of AUTH_TEXT) {
    const m = re.exec(msg);
    if (m) throw new Error(typeof text === 'function' ? text(m) : text);
  }
  throw new Error(msg);
}

// Profiles, with columns added later (supabase/pdf-count.sql, pm-link.sql) left
// out while they don't exist yet in Supabase.
async function selectProfiles(cols, extra, filter = (q) => q) {
  let want = [...extra];
  for (;;) {
    const res = await filter(sb.from('profiles').select([cols, ...want].join(',')));
    const missing = res.error && want.find((c) => res.error.message.includes(c));
    if (!missing) return res;
    want = want.filter((c) => c !== missing);
  }
}

// { id, email, role, managerId } of whoever is logged in, or null.
// managerId: the PM this login is (set by the admin), or '' for an ordinary user.
export async function me() {
  const { data } = await sb.auth.getSession();
  const user = data.session && data.session.user;
  if (!user) return null;
  const { data: p, error } = await selectProfiles('role,email', ['manager_id'], (q) => q.eq('id', user.id).maybeSingle());
  if (error && /JWT|expired/i.test(error.message)) return null;
  return { id: user.id, email: user.email, role: (p && p.role) || 'user', managerId: (p && p.manager_id) || '' };
}

export async function logIn(email, password) {
  authCheck(await sb.auth.signInWithPassword({ email: String(email).trim(), password }));
  await sb.rpc('touch_login');
}

// Sign up: email and password, straight in (email confirmation is off in Supabase).
export async function signUp(email, password) {
  const data = authCheck(await sb.auth.signUp({ email: String(email).trim(), password }));
  if (!data.session) throw new Error('Account made, but Supabase wants the email confirmed first. Ask the admin to turn off "Confirm email".');
  await sb.rpc('touch_login');
}

// "Forgot password": the admin sees the request and sets a new password.
export async function requestReset(email) {
  const found = check(await sb.rpc('request_password_reset', { p_email: String(email).trim() }), 'ask for a reset');
  if (!found) throw new Error('No account with that email. Sign up first.');
}

export async function logOut() {
  await sb.auth.signOut().catch(() => {});
}

export async function changePassword(current, next) {
  const { data } = await sb.auth.getSession();
  const email = data.session && data.session.user.email;
  if (!email) throw new Error('Please log in again.');
  const ok = await sb.auth.signInWithPassword({ email, password: current });
  if (ok.error) throw new Error('Your current password is wrong.');
  authCheck(await sb.auth.updateUser({ password: next }));
  await sb.rpc('clear_reset_request');
}

// ---------- admin ----------
// Create PDF count: one more for the person logged in. Never stops the PDF:
// a failure here is only noted in the console.
export async function countPdf() {
  const { error } = await sb.rpc('count_pdf');
  if (error) console.warn('PDF count not saved:', error.message);
}

export async function listUsers() {
  const res = await selectProfiles('id,email,role,created_at,last_login,reset_requested_at', ['pdf_count', 'manager_id']);
  const rows = check(res, 'see the users');
  return rows.sort((a, b) => (a.role === b.role ? a.email.localeCompare(b.email) : a.role === 'admin' ? -1 : 1));
}
export async function setUserPassword(id, password) {
  check(await sb.rpc('admin_set_password', { p_user: id, p_password: password }), 'set passwords');
}
export async function setUserRole(id, role) {
  const done = check(await sb.from('profiles').update({ role }).eq('id', id).select('id'), 'change roles');
  if (!done.length) throw new Error('You are not allowed to change roles.');
}
// The PMs to pick from on the Admin page (no signatures: just names).
// Scheduler settings (public holidays, Business Central job page), kept in the
// settings row under "scheduler". The scheduler (Portal) reads them; only the
// admin can change them.
export async function getSchedulerSettings() {
  const row = check(await sb.from('settings').select('data').eq('id', 1).maybeSingle(), 'read the settings');
  return (row && row.data && row.data.scheduler) || {};
}
export async function saveSchedulerSettings(patch) {
  const row = check(await sb.from('settings').select('data').eq('id', 1).maybeSingle(), 'read the settings');
  if (!row) throw new Error('The settings are missing in Supabase.');
  const data = { ...row.data, scheduler: { ...(row.data.scheduler || {}), ...patch } };
  const done = check(await sb.from('settings').update({ data, updated_at: new Date().toISOString() }).eq('id', 1).select('id'), 'change the settings');
  if (!done.length) throw new Error('You are not allowed to change the settings.');
}

// The admin clears a PM's scheduler (Portal) without seeing it: everything
// (before = null) or the calendar days before a date ('2026-12-01'). The
// schedule as it was stays in that PM's History. Returns how many calendar
// days were removed, or -1 when they have no saved schedule yet.
export async function resetSchedule(userId, before = null) {
  const res = await sb.rpc('admin_reset_schedule', { p_user: userId, p_before: before });
  if (res.error && /admin_reset_schedule/.test(res.error.message)) throw new Error('Run supabase/schedule-reset.sql (Portal repo) in Supabase first.');
  return check(res, 'reset schedules');
}

export async function listManagers() {
  const rows = check(await sb.from('managers').select('id,data').is('deleted_at', null), 'read the PMs');
  return rows.map((r) => ({ id: r.id, name: (r.data && r.data.name) || r.id })).sort((a, b) => a.name.localeCompare(b.name));
}
// Link a login to a PM ('' = not a PM).
export async function setUserPm(id, managerId) {
  const res = await sb.from('profiles').update({ manager_id: managerId || null }).eq('id', id).select('id');
  if (res.error && /manager_id/.test(res.error.message)) throw new Error('Run supabase/pm-link.sql in Supabase first.');
  const done = check(res, 'link PMs');
  if (!done.length) throw new Error('You are not allowed to change this.');
}
export async function deleteUser(id) {
  check(await sb.rpc('admin_delete_user', { p_user: id }), 'delete users');
}
// A login made by the admin. A separate client, so the admin stays logged in.
export async function addUser(email, password, role) {
  const tmp = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'sssp-add-user' } });
  const data = authCheck(await tmp.auth.signUp({ email: String(email).trim(), password }));
  if (!data.user) throw new Error('The account was not made.');
  if (role === 'admin') await setUserRole(data.user.id, 'admin');
  return data.user;
}
