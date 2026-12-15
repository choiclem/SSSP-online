// Simple accounts for the SSSP app: an ID (any text, e.g. an email) and a
// password. Anyone can sign up as a "user"; "admin" can also open the admin
// page. Passwords are stored hashed (scrypt), never as typed. Logins are a
// random token in a cookie, kept in data/sessions.json so a server restart
// doesn't log everyone out.
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { DATA_DIR } = require('./store');

const USERS = path.join(DATA_DIR, 'users.json');
const SESSIONS = path.join(DATA_DIR, 'sessions.json');
const COOKIE = 'sssp_sid';
const SESSION_DAYS = 30;

const read = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const write = (file, obj) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
};
const loadUsers = () => read(USERS, []);
const saveUsers = (users) => write(USERS, users);

const normId = (id) => String(id || '').trim().toLowerCase();
const hash = (password, salt) => crypto.scryptSync(String(password), salt, 32).toString('hex');
const publicUser = (u) => ({ id: u.id, role: u.role, created: u.created, lastLogin: u.lastLogin || '', resetRequested: u.resetRequested || '' });

function fail(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function checkNew(id, password) {
  if (!id) throw fail('Enter an ID.');
  if (id.length > 80) throw fail('The ID is too long.');
  if (!String(password || '')) throw fail('Enter a password.');
}

function createUser(rawId, password, role = 'user') {
  const id = normId(rawId);
  checkNew(id, password);
  const users = loadUsers();
  if (users.some((u) => u.id === id)) throw fail('That ID is already taken.', 409);
  const salt = crypto.randomBytes(16).toString('hex');
  const user = { id, role: role === 'admin' ? 'admin' : 'user', salt, hash: hash(password, salt), created: new Date().toISOString() };
  users.push(user);
  saveUsers(users);
  return publicUser(user);
}

function verify(rawId, password) {
  const id = normId(rawId);
  const users = loadUsers();
  const user = users.find((u) => u.id === id);
  if (!user) throw fail('No account with that ID. Sign up first.', 401);
  const ok = crypto.timingSafeEqual(Buffer.from(hash(password, user.salt), 'hex'), Buffer.from(user.hash, 'hex'));
  if (!ok) throw fail('Wrong password.', 401);
  user.lastLogin = new Date().toISOString();
  saveUsers(users);
  return publicUser(user);
}

function update(rawId, fn) {
  const id = normId(rawId);
  const users = loadUsers();
  const user = users.find((u) => u.id === id);
  if (!user) throw fail('No account with that ID.', 404);
  fn(user, users);
  saveUsers(users);
  return publicUser(user);
}

function setPassword(id, password) {
  if (!String(password || '')) throw fail('Enter a password.');
  return update(id, (u) => {
    u.salt = crypto.randomBytes(16).toString('hex');
    u.hash = hash(password, u.salt);
    delete u.resetRequested;
  });
}

// "Forgot password": flags the account; the admin sets a new password.
const requestReset = (id) => update(id, (u) => (u.resetRequested = new Date().toISOString()));

function setRole(id, role) {
  return update(id, (u, users) => {
    if (u.role === 'admin' && role !== 'admin' && users.filter((x) => x.role === 'admin').length === 1) throw fail('Keep at least one admin.');
    u.role = role === 'admin' ? 'admin' : 'user';
  });
}

function deleteUser(rawId) {
  const id = normId(rawId);
  const users = loadUsers();
  const user = users.find((u) => u.id === id);
  if (!user) throw fail('No account with that ID.', 404);
  if (user.role === 'admin' && users.filter((x) => x.role === 'admin').length === 1) throw fail('Keep at least one admin.');
  saveUsers(users.filter((u) => u.id !== id));
  endSessionsFor(id);
}

const listUsers = () => loadUsers().map(publicUser).sort((a, b) => (a.role === b.role ? a.id.localeCompare(b.id) : a.role === 'admin' ? -1 : 1));

// --- sessions ---------------------------------------------------------------
function newSession(id) {
  const token = crypto.randomBytes(24).toString('hex');
  const sessions = read(SESSIONS, {});
  const now = Date.now();
  for (const [t, s] of Object.entries(sessions)) if (now - s.created > SESSION_DAYS * 864e5) delete sessions[t];
  sessions[token] = { id: normId(id), created: now };
  write(SESSIONS, sessions);
  return token;
}
function endSession(token) {
  const sessions = read(SESSIONS, {});
  if (sessions[token]) {
    delete sessions[token];
    write(SESSIONS, sessions);
  }
}
function endSessionsFor(id) {
  const sessions = read(SESSIONS, {});
  for (const [t, s] of Object.entries(sessions)) if (s.id === id) delete sessions[t];
  write(SESSIONS, sessions);
}

const tokenOf = (req) => {
  const m = /(?:^|;\s*)sssp_sid=([a-f0-9]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : '';
};

// Express middleware: req.user = { id, role } when logged in.
function attachUser(req, res, next) {
  const token = tokenOf(req);
  if (token) {
    const s = read(SESSIONS, {})[token];
    const u = s && Date.now() - s.created < SESSION_DAYS * 864e5 && loadUsers().find((x) => x.id === s.id);
    if (u) req.user = { id: u.id, role: u.role };
  }
  next();
}

function setCookie(res, token) {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

module.exports = {
  createUser,
  verify,
  setPassword,
  requestReset,
  setRole,
  deleteUser,
  listUsers,
  newSession,
  endSession,
  tokenOf,
  attachUser,
  setCookie,
  clearCookie,
  normId,
};
