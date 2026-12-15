// File-based data store. Everything lives under data/ as plain JSON + images,
// read fresh on each request so a file dropped into a folder shows up at once.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.SSSP_DATA_DIR || path.join(__dirname, '..', 'data');
const dir = (name) => path.join(DATA_DIR, name);
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw new Error(`Cannot read ${path.relative(DATA_DIR, file)}: ${e.message}`);
  }
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}

function listFolder(name) {
  const d = dir(name);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const item = readJson(path.join(d, f), null);
      return item ? { ...item, id: path.basename(f, '.json') } : null;
    })
    .filter(Boolean);
}

const byName = (a, b) => String(a.name || a.title).localeCompare(String(b.name || b.title));

const getSettings = () => readJson(dir('settings.json'));
const listManagers = () => listFolder('managers').sort(byName);
const listTechnicians = () => listFolder('technicians').sort(byName);
const listJsas = () => listFolder('jsa').sort(byName);

function getOne(folder, id) {
  if (!ID_RE.test(id || '')) return null;
  const file = path.join(dir(folder), id + '.json');
  return fs.existsSync(file) ? { ...readJson(file), id } : null;
}

// --- images -------------------------------------------------------------
const imageCache = new Map();
function dataUri(file) {
  if (!file || !fs.existsSync(file)) return '';
  const stat = fs.statSync(file);
  const hit = imageCache.get(file);
  if (hit && hit.mtime === stat.mtimeMs) return hit.uri;
  const ext = path.extname(file).toLowerCase();
  const mime = ext === '.png' ? 'image/png' : ext === '.svg' ? 'image/svg+xml' : 'image/jpeg';
  const uri = `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
  imageCache.set(file, { mtime: stat.mtimeMs, uri });
  return uri;
}

const assetPath = (name) => path.join(dir('assets'), name);
const assetUri = (name) => dataUri(assetPath(name));
const signaturePath = (file) => (file && !file.includes('/') && !file.includes('\\') ? path.join(dir('signatures'), file) : '');
const signatureUri = (file) => dataUri(signaturePath(file));

// --- writes ---------------------------------------------------------------
const FOLDERS = { technicians: 'technicians', managers: 'managers' };

function saveSignature(kind, id, buffer, mimetype) {
  const folder = FOLDERS[kind];
  const person = folder && getOne(folder, id);
  if (!person) throw new Error('Unknown person');
  const ext = mimetype === 'image/png' ? '.png' : '.jpg';
  const fileName = id + ext;
  fs.mkdirSync(dir('signatures'), { recursive: true });
  // remove an older signature with the other extension
  for (const old of [id + '.png', id + '.jpg']) {
    if (old !== fileName && fs.existsSync(path.join(dir('signatures'), old))) fs.unlinkSync(path.join(dir('signatures'), old));
  }
  fs.writeFileSync(path.join(dir('signatures'), fileName), buffer);
  const { id: _omit, ...data } = person;
  writeJson(path.join(dir(folder), id + '.json'), { ...data, signature: fileName });
  return fileName;
}

function addTechnician(input) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('Name is required');
  let id = slugify(name) || 'technician';
  let n = 2;
  while (fs.existsSync(path.join(dir('technicians'), id + '.json'))) id = `${slugify(name)}-${n++}`;
  const tech = {
    name,
    signName: String(input.signName || '').trim() || name,
    phone: String(input.phone || '').trim(),
    siteSafe: {
      held: !!(input.siteSafeLicence || input.siteSafeExpiry),
      licenceNumber: String(input.siteSafeLicence || '').trim(),
      expiry: String(input.siteSafeExpiry || '').trim(),
    },
    mewp: { held: !!input.mewpExpiry, expiry: String(input.mewpExpiry || '').trim() },
    signature: '',
  };
  writeJson(path.join(dir('technicians'), id + '.json'), tech);
  return { ...tech, id };
}

// --- raw item files (for edits made on the PDF) ------------------------------
function itemFile(folder, id) {
  if (!['jsa', 'technicians'].includes(folder) || !ID_RE.test(id || '')) throw new Error('Unknown item');
  const file = path.join(dir(folder), id + '.json');
  if (!fs.existsSync(file)) throw new Error('Unknown item');
  return file;
}
const readItem = (folder, id) => readJson(itemFile(folder, id));
const writeItem = (folder, id, obj) => writeJson(itemFile(folder, id), obj);

// --- JSAs ------------------------------------------------------------------
// Saves an imported JSA as data/jsa/<id>.json. Refuses to overwrite unless replace.
function saveJsa(jsa, { replace = false } = {}) {
  if (!ID_RE.test(jsa.id || '')) throw new Error('Bad JSA name');
  const file = path.join(dir('jsa'), jsa.id + '.json');
  if (fs.existsSync(file) && !replace) {
    const err = new Error(`A JSA called "${jsa.title}" already exists.`);
    err.code = 'EXISTS';
    throw err;
  }
  writeJson(file, jsa);
  return jsa.id;
}

// "Delete" moves the file to data/jsa/_deleted/, so it can be put back by hand.
function removeJsa(id) {
  if (!ID_RE.test(id || '')) throw new Error('Unknown JSA');
  const file = path.join(dir('jsa'), id + '.json');
  if (!fs.existsSync(file)) throw new Error('Unknown JSA');
  const bin = path.join(dir('jsa'), '_deleted');
  fs.mkdirSync(bin, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  fs.renameSync(file, path.join(bin, `${id}--${stamp}.json`));
}

// A PM typed into the PM box for the first time (saved when their signature is uploaded).
function addManager(input) {
  const name = String(input.name || '').replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Name is required');
  const existing = listManagers().find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (existing) return existing;
  let id = slugify(name) || 'manager';
  let n = 2;
  while (fs.existsSync(path.join(dir('managers'), id + '.json'))) id = `${slugify(name)}-${n++}`;
  const pm = { name, title: 'Project Manager', phone: String(input.phone || '').trim(), signature: '' };
  writeJson(path.join(dir('managers'), id + '.json'), pm);
  return { ...pm, id };
}

module.exports = {
  DATA_DIR,
  getSettings,
  listManagers,
  listTechnicians,
  listJsas,
  getOne,
  assetUri,
  signatureUri,
  signaturePath,
  saveSignature,
  addTechnician,
  addManager,
  saveJsa,
  removeJsa,
  readItem,
  writeItem,
  slugify,
};
