const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// Multi-line text -> escaped HTML with <br>
const lines = (s) => esc(s).replace(/\r?\n/g, '<br>');

// Checkbox drawn as inline SVG so it prints the same on any machine/font.
function cb(checked) {
  const tick = checked
    ? '<path d="M2.6 6.4 L5 8.8 L9.6 3.4" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'
    : '';
  return `<svg class="cb" viewBox="0 0 12 12" width="12" height="12"><rect x="0.6" y="0.6" width="10.8" height="10.8" fill="#fff" stroke="#000" stroke-width="1"/>${tick}</svg>`;
}

const yesNo = (v) => `<span class="nw">${cb(!!v)} <b>Yes</b> ${cb(!v)} <b>No</b></span>`;

// 'YYYY-MM-DD' -> 'DD/MM/YYYY' (NZ format); other strings pass through.
function fmtDate(iso, short = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return String(iso || '');
  return `${m[3]}/${m[2]}/${short ? m[1].slice(2) : m[1]}`;
}

function sigImg(uri, cls = 'sig') {
  return uri ? `<img class="${cls}" src="${uri}" alt="">` : '';
}

// Marks a value the live preview lets you click and edit. Chrome turns the
// link into a PDF link annotation; src/pdf.js notes where it landed and then
// removes it, so the finished PDF has no trace of it. `path` is the form
// field (e.g. "project.client"); "path=value" sets that value on click.
const EDIT_URL = 'https://sssp-edit.invalid/';
function ed(path, html) {
  const empty = !String(html == null ? '' : html).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, '').trim() && !/<(svg|img)\b/.test(html);
  return `<a class="ed${empty ? ' empty' : ''}" href="${EDIT_URL}${encodeURIComponent(path)}">${html == null ? '' : html}</a>`;
}
const edText = (path, value) => ed(path, esc(value));

export { esc, lines, cb, yesNo, fmtDate, sigImg, ed, edText, EDIT_URL };
