// Login page: log in, sign up (ID + password, straight in) or ask for a
// password reset (the admin sees the request and sets a new password).
const $ = (s) => document.querySelector(s);
const form = $('#auth-form');
const msg = $('#auth-msg');
let mode = 'login';

const MODES = {
  login: { lead: 'Log in with your ID and password.', button: 'Log in', url: '/api/auth/login', pw: true },
  signup: { lead: 'Pick an ID (your email is fine) and any password. You can start straight away.', button: 'Sign up', url: '/api/auth/signup', pw: true },
  forgot: {
    lead: 'Enter your ID. The admin gets a reset request and will give you a new password.',
    button: 'Send reset request',
    url: '/api/auth/forgot',
    pw: false,
  },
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
  (($('#auth-id').value && m.pw) ? $('#auth-pw') : $('#auth-id')).focus();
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
  const id = $('#auth-id').value.trim();
  const password = $('#auth-pw').value;
  if (!id) return show('Enter your ID.');
  if (m.pw && !password) return show('Enter a password.');
  const btn = $('#auth-submit');
  btn.disabled = true;
  try {
    const r = await fetch(m.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, password }) });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) return show(body.error || 'Something went wrong.');
    if (mode === 'forgot') {
      $('#auth-pw').value = '';
      return show('Request sent. The admin will set a new password and let you know.', 'ok');
    }
    const next = new URLSearchParams(location.search).get('next');
    location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
  } catch {
    show("Can't reach the SSSP server. Is it running?");
  } finally {
    btn.disabled = false;
  }
});

// already logged in: go straight to the app
fetch('/api/auth/me')
  .then((r) => r.json())
  .then((me) => me.id && (location.href = '/'))
  .catch(() => {});
setMode('login');
