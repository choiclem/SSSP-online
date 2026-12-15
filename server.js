// SSSP Generator: local web app. Start with `npm start`, open http://localhost:3210
const path = require('path');
const express = require('express');
const multer = require('multer');
const store = require('./src/store');
const { buildContext, buildSections, defaultState } = require('./src/render');
const { buildPdf, closeBrowser, warmUp } = require('./src/pdf');
const { parseQuote } = require('./src/quote-import');
const { parseJsaDocx } = require('./src/jsa-import');
const { applyEdit } = require('./src/edit');
const auth = require('./src/auth');

const PORT = Number(process.env.PORT) || 3210;
const HOST = process.env.HOST || '127.0.0.1';

const app = express();
app.use(express.json({ limit: '2mb' }));

// --- login gate ---------------------------------------------------------------
// Everything needs a login except the login page itself and its API.
// The admin page and /api/admin/* need an admin.
const OPEN = new Set(['/login.html', '/login.js', '/app.css', '/favicon.ico']);
app.use(auth.attachUser);
app.use((req, res, next) => {
  const api = req.path.startsWith('/api/');
  if (OPEN.has(req.path) || req.path.startsWith('/api/auth/')) return next();
  if (!req.user) {
    if (api) return res.status(401).json({ error: 'Please log in.', code: 'AUTH' });
    const back = req.originalUrl !== '/' ? '?next=' + encodeURIComponent(req.originalUrl) : '';
    return res.redirect('/login.html' + back);
  }
  if ((req.path === '/admin.html' || req.path === '/admin.js' || req.path.startsWith('/api/admin/')) && req.user.role !== 'admin') {
    return api ? res.status(403).json({ error: 'Admins only.' }) : res.redirect('/');
  }
  next();
});
app.use(express.static(path.join(__dirname, 'public')));
// the browser-printing version (work in progress)
app.use('/web', express.static(path.join(__dirname, 'web')));
// pdf.js for the live PDF preview
const PDFJS = path.dirname(require.resolve('pdfjs-dist/package.json'));
for (const sub of ['build', 'standard_fonts', 'wasm', 'iccs', 'cmaps']) app.use('/pdfjs/' + sub, express.static(path.join(PDFJS, sub)));
app.use('/signatures', express.static(path.join(store.DATA_DIR, 'signatures'), { maxAge: 0 }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ['image/png', 'image/jpeg'].includes(file.mimetype)),
});

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname)),
});

const docxUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /\.docx$/i.test(file.originalname)),
});

const wrap = (fn) => (req, res) =>
  Promise.resolve()
    .then(() => fn(req, res))
    .catch((e) => {
      if (e.code !== 'EXISTS' && !e.status) console.error(e);
      res.status(e.status || (e.code === 'EXISTS' ? 409 : 400)).json({ error: e.message, code: e.code });
    });

// --- accounts -------------------------------------------------------------------
const loginAs = (res, user) => {
  auth.setCookie(res, auth.newSession(user.id));
  res.json({ id: user.id, role: user.role });
};
app.post('/api/auth/login', wrap((req, res) => loginAs(res, auth.verify(req.body.id, req.body.password))));
// Sign up: ID and password, nothing else. New accounts are plain users.
app.post(
  '/api/auth/signup',
  wrap((req, res) => {
    auth.createUser(req.body.id, req.body.password, 'user');
    loginAs(res, auth.verify(req.body.id, req.body.password));
  })
);
// Forgot password: the admin sees the request on the admin page and sets a new one.
app.post(
  '/api/auth/forgot',
  wrap((req, res) => {
    auth.requestReset(req.body.id);
    res.json({ ok: true });
  })
);
app.post('/api/auth/logout', (req, res) => {
  auth.endSession(auth.tokenOf(req));
  auth.clearCookie(res);
  res.json({ ok: true });
});
// who is logged in ({ id: null } when nobody)
app.get('/api/auth/me', (req, res) => res.json(req.user || { id: null, role: null }));
// change your own password (after logging in)
app.post(
  '/api/account/password',
  wrap((req, res) => {
    try {
      auth.verify(req.user.id, req.body.current);
    } catch {
      throw Object.assign(new Error('Your current password is wrong.'), { status: 400 });
    }
    auth.setPassword(req.user.id, req.body.password);
    res.json({ ok: true });
  })
);

// --- admin ------------------------------------------------------------------------
app.get('/api/admin/users', (req, res) => res.json(auth.listUsers()));
app.post(
  '/api/admin/users',
  wrap((req, res) => res.json(auth.createUser(req.body.id, req.body.password, req.body.role)))
);
app.post(
  '/api/admin/users/:id/password',
  wrap((req, res) => res.json(auth.setPassword(req.params.id, req.body.password)))
);
app.post(
  '/api/admin/users/:id/role',
  wrap((req, res) => res.json(auth.setRole(req.params.id, req.body.role)))
);
app.delete(
  '/api/admin/users/:id',
  wrap((req, res) => {
    if (auth.normId(req.params.id) === req.user.id) throw Object.assign(new Error("You can't delete your own account."), { status: 400 });
    auth.deleteUser(req.params.id);
    res.json({ ok: true });
  })
);

app.get(
  '/api/data',
  wrap((req, res) => {
    const settings = store.getSettings();
    const managers = store.listManagers();
    res.json({
      settings,
      defaults: defaultState(settings, managers),
      managers,
      technicians: store.listTechnicians(),
      jsas: store.listJsas().map(({ id, title, heading, task, steps }) => ({ id, title, heading, task, steps: (steps || []).length })),
    });
  })
);

function pdfFileName(title) {
  const clean = String(title || 'Untitled').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `SSSP - ${clean}.pdf`;
}

app.post(
  '/api/pdf',
  wrap(async (req, res) => {
    const t0 = Date.now();
    const ctx = buildContext(req.body);
    const sections = buildSections(ctx);
    const { bytes, starts, pageKeys, edits, rendered } = await buildPdf(ctx, sections);
    const name = pdfFileName(ctx.state.project.title);
    if (req.query.preview) {
      // The live preview also needs where each section starts, a fingerprint
      // per page and where the clickable values are. That can run to hundreds
      // of KB with many JSAs (too big for response headers, which browsers cap
      // at about 256 KB and then fail with "Failed to fetch"), so it goes in
      // the body: 4-byte length, the JSON, then the PDF.
      const paths = [];
      const index = new Map();
      const r1 = (n) => Math.round(n * 10) / 10;
      const spots = edits.map(([page, x, y, w, h, path]) => {
        if (!index.has(path)) index.set(path, paths.push(path) - 1);
        return [page, r1(x), r1(y), r1(w), r1(h), index.get(path)];
      });
      const meta = Buffer.from(JSON.stringify({ name, starts, pageKeys, paths, spots }));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(meta.length);
      res.set({ 'Content-Type': 'application/octet-stream', 'X-Render-Ms': String(Date.now() - t0) });
      res.send(Buffer.concat([head, meta, Buffer.from(bytes)]));
    } else {
      const ascii = name.replace(/[^\x20-\x7e]/g, '-');
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'X-Render-Ms': String(Date.now() - t0),
      });
      res.send(Buffer.from(bytes));
    }
    console.log(`PDF ${Math.round(bytes.length / 1024)} KB, ${rendered}/${sections.length} sections re-rendered, ${Date.now() - t0} ms`);
  })
);

app.post(
  '/api/technicians',
  upload.single('signature'),
  wrap((req, res) => {
    const tech = store.addTechnician(req.body || {});
    if (req.file) store.saveSignature('technicians', tech.id, req.file.buffer, req.file.mimetype);
    res.json({ id: tech.id });
  })
);

// A PM typed in the PM box, saved the first time their signature is uploaded.
app.post(
  '/api/managers',
  upload.single('signature'),
  wrap((req, res) => {
    const pm = store.addManager(req.body || {});
    if (req.file) store.saveSignature('managers', pm.id, req.file.buffer, req.file.mimetype);
    res.json({ id: pm.id });
  })
);

// Quotation PDF → client, project, workplace and scope of works. Nothing is stored.
app.post(
  '/api/quote',
  pdfUpload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) throw new Error('Choose a quotation PDF');
    res.json(await parseQuote(req.file.buffer));
  })
);

// Add a JSA from an Argus JSA Word file. 409 if one with that name exists, unless replace=1.
app.post(
  '/api/jsa',
  docxUpload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) throw new Error('Choose a JSA Word file (.docx)');
    const name = String((req.body && req.body.name) || req.file.originalname); // UTF-8 name from the page
    const { jsa, warnings } = await parseJsaDocx(req.file.buffer, name).catch((e) => {
      throw new Error(/zip|central directory/i.test(e.message) ? 'This file is not a Word .docx document.' : e.message);
    });
    store.saveJsa(jsa, { replace: req.body.replace === '1' });
    res.json({ id: jsa.id, title: jsa.title, steps: jsa.steps.length, warnings });
  })
);

// Click-to-edit on JSA / technician values: read the current file, save one field.
app.get(
  '/api/item/:target/:id',
  wrap((req, res) => res.json(store.readItem(req.params.target, req.params.id)))
);
app.post(
  '/api/edit',
  wrap((req, res) => {
    const { target, id, path: field, value } = req.body || {};
    applyEdit(target, id, field, value);
    res.json({ ok: true });
  })
);

// Remove a JSA (moved to data/jsa/_deleted, not erased).
app.delete(
  '/api/jsa/:id',
  wrap((req, res) => {
    store.removeJsa(req.params.id);
    res.json({ ok: true });
  })
);

app.post(
  '/api/signature/:kind/:id',
  upload.single('file'),
  wrap((req, res) => {
    if (!req.file) throw new Error('Upload a PNG or JPG image');
    const file = store.saveSignature(req.params.kind, req.params.id, req.file.buffer, req.file.mimetype);
    res.json({ signature: file });
  })
);

// upload errors (file too large etc.) as JSON too
app.use((err, req, res, next) => res.status(400).json({ error: err.message }));

const server = app.listen(PORT, HOST, () => {
  console.log(`SSSP Generator running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`Data folder: ${store.DATA_DIR}`);
  warmUp();
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    await closeBrowser();
    server.close(() => process.exit(0));
  });
}
