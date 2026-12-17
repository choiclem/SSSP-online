// Login page: log in, sign up (email + password, straight in) or ask for a
// password reset (the admin sees the request and sets a new password).
import * as db from './db.js';

const $ = (s) => document.querySelector(s);
const form = $('#auth-form');
const msg = $('#auth-msg');
let mode = 'login';

// Where to go after logging in: this app, or a page on this same site that sent
// the user here (the scheduler: login.html?next=/Portal/). Nothing else.
function nextPage() {
  const next = new URLSearchParams(location.search).get('next') || '';
  return /^\/(?!\/)[\w\-./]*$/.test(next) && !next.includes('..') ? next : './';
}

const MODES = {
  login: { lead: 'Log in with your email and password.', button: 'Log in', pw: true },
  signup: { lead: 'Enter your email and a password of at least 6 characters. You can start straight away.', button: 'Sign up', pw: true },
  forgot: { lead: 'Enter your email. The admin gets a reset request and will give you a new password.', button: 'Send reset request', pw: false },
};

function setMode(next) {
  mode = next;
  const m = MODES[mode];
  $('#auth-lead').textContent = m.lead;
  $('#auth-submit').textContent = m.button;
  $('#pw-row').hidden = !m.pw;
  $('#auth-pw').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  $('#auth-forgot').textContent = mode === 'forgot' ? 'Back to log in' : 'Forgot password?';
  for (const t of document.querySelectorAll('.auth-tab')) t.classList.toggle('on', t.dataset.mode === mode);
  show('');
  ($('#auth-id').value && m.pw ? $('#auth-pw') : $('#auth-id')).focus();
}
function show(text, cls = 'bad') {
  msg.textContent = text;
  msg.className = 'auth-msg ' + (text ? cls : '');
}

for (const t of document.querySelectorAll('.auth-tab')) t.addEventListener('click', () => setMode(t.dataset.mode));
$('#auth-forgot').addEventListener('click', () => setMode(mode === 'forgot' ? 'login' : 'forgot'));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = MODES[mode];
  const email = $('#auth-id').value.trim();
  const password = $('#auth-pw').value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return show('Enter your email address.');
  if (m.pw && !password) return show('Enter a password.');
  if (mode === 'signup' && password.length < 6) return show('Use a password of at least 6 characters.');
  const btn = $('#auth-submit');
  btn.disabled = true;
  try {
    if (mode === 'forgot') {
      await db.requestReset(email);
      return show('Request sent. The admin will set a new password and let you know.', 'ok');
    }
    if (mode === 'signup') await db.signUp(email, password);
    else await db.logIn(email, password);
    location.href = nextPage();
  } catch (err) {
    show(err.message || 'Something went wrong.');
  } finally {
    btn.disabled = false;
  }
});

// already logged in: go straight to the app
db.me().then((who) => who && (location.href = nextPage())).catch(() => {});
setMode('login');
