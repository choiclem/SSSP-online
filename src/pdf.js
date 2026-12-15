// PDF output: each section is printed separately by headless Chrome/Edge
// (so portrait and landscape pages can mix and every section's page count is
// known), then merged with pdf-lib, which also stamps the running header and
// footer ("Page X of Y" counted per SSSP body / per JSA).
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { PDFDocument, StandardFonts, rgb, PDFName, PDFDict, PDFArray } = require('pdf-lib');
const store = require('./store');
const { printHtml, fillContents } = require('./render');
const { PAGE, MARGINS } = require('./layout');
const { EDIT_URL } = require('./render/helpers');

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

function findBrowser() {
  const hit = CANDIDATES.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('Chrome or Edge not found. Set CHROME_PATH to the browser executable.');
  return hit;
}

let browserPromise = null;
function getBrowser() {
  if (!browserPromise) {
    browserPromise = puppeteer
      .launch({ executablePath: findBrowser(), headless: true, args: ['--no-first-run', '--disable-gpu'] })
      .then((b) => {
        b.on('disconnected', () => (browserPromise = null));
        return b;
      })
      .catch((e) => {
        browserPromise = null;
        throw e;
      });
  }
  return browserPromise;
}

async function closeBrowser() {
  if (browserPromise) (await browserPromise.catch(() => null))?.close();
}

const px = (pt) => `${((pt * 96) / 72).toFixed(2)}px`;

async function renderSection(browser, section, html) {
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load' });
    const m = MARGINS[section.kind];
    return await page.pdf({
      format: 'A4',
      landscape: section.orientation === 'landscape',
      printBackground: true,
      margin: { top: px(m.top), bottom: px(m.bottom), left: px(m.left), right: px(m.right) },
    });
  } finally {
    await page.close().catch(() => {});
  }
}

// Rendered sections are cached by their exact HTML, so a live preview update
// only re-prints the sections an edit actually changed.
const CACHE_MAX = 300;
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');
const cache = new Map(); // sha1(html) -> Promise<{ doc: PDFDocument, edits }>
const stats = { rendered: 0 };

// Editable values are printed as links to EDIT_URL (see render/helpers.js ed()).
// Notes where each one landed, per page, and removes those links, so the PDF
// itself stays clean. Returns [[{ rect: [x, y, w, h], path }], ...] per page.
function takeEditLinks(doc) {
  return doc.getPages().map((page) => {
    const found = [];
    const annots = page.node.Annots();
    if (!annots) return found;
    const keep = [];
    for (let k = 0; k < annots.size(); k++) {
      const ref = annots.get(k);
      const dict = doc.context.lookup(ref);
      const action = dict instanceof PDFDict ? dict.lookup(PDFName.of('A')) : null;
      const uri = action instanceof PDFDict ? action.lookup(PDFName.of('URI')) : null;
      const url = uri && typeof uri.decodeText === 'function' ? uri.decodeText() : '';
      if (!url.startsWith(EDIT_URL)) {
        keep.push(ref);
        continue;
      }
      const r = dict.lookup(PDFName.of('Rect'), PDFArray).asRectangle();
      found.push({ rect: [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10), path: decodeURIComponent(url.slice(EDIT_URL.length)) });
    }
    if (keep.length) page.node.set(PDFName.of('Annots'), doc.context.obj(keep));
    else page.node.delete(PDFName.of('Annots'));
    return found;
  });
}

function loadSection(browser, section) {
  const html = printHtml(section);
  const key = sha1(section.kind + '|' + section.orientation + '|' + html);
  section.hash = key;
  let hit = cache.get(key);
  if (hit) {
    cache.delete(key); // move to most-recent
    cache.set(key, hit);
    return hit;
  }
  stats.rendered++;
  hit = renderSection(browser, section, html).then(async (bytes) => {
    const doc = await PDFDocument.load(bytes);
    return { doc, edits: takeEditLinks(doc) };
  });
  hit.catch(() => cache.delete(key));
  cache.set(key, hit);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return hit;
}

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// pdf-lib's standard fonts only cover WinAnsi; swap anything else.
function safeText(font, s) {
  return [...String(s || '')]
    .map((ch) => {
      try {
        font.encodeText(ch);
        return ch;
      } catch {
        return ch === '\u2219' ? '\u00b7' : '-';
      }
    })
    .join('');
}

const GREY = rgb(0.27, 0.27, 0.27);

// Header and footer positions measured from the original Argus SSSP (points;
// "top" values are from the top edge of the page).
const SSSP_HEAD = {
  // portrait footer: where "Document Number", "Page" and "Issue Date" start
  portrait: { logoX: 75, logoTop: 32.8, callX: 440, callTop: 37, line: [75.5, 521.8], lineTop: 91.5, foot: [62.1, 521.8], footX: [62.1, 268.1, 425.8] },
  landscape: { logoX: 54.3, logoTop: 29.9, callX: 704, callTop: 28, line: [54.8, 792.1], lineTop: 88.5, foot: [54.8, 792.1] },
};

function stampSssp(page, f, img, settings, pageNo, total) {
  const { width: W, height: H } = page.getSize();
  const g = SSSP_HEAD[W > H ? 'landscape' : 'portrait'];
  const logoW = 164;
  const logoH = (logoW * img.logo.height) / img.logo.width;
  page.drawImage(img.logo, { x: g.logoX, y: H - g.logoTop - logoH, width: logoW, height: logoH });
  const callW = 110;
  const callH = (callW * img.call.height) / img.call.width;
  page.drawImage(img.call, { x: g.callX, y: H - g.callTop - callH, width: callW, height: callH });
  page.drawLine({ start: { x: g.line[0], y: H - g.lineTop }, end: { x: g.line[1], y: H - g.lineTop }, thickness: 0.25, color: rgb(0, 0, 0) });

  const size = 9;
  const y = 29.4;
  const INK = rgb(0, 0, 0);
  const [fx0, fx1] = g.foot;
  const left = safeText(f.reg, `Document Number ${settings.document.number}`);
  const right = safeText(f.reg, `Issue Date: ${settings.document.issueDate}`);
  page.drawText(left, { x: fx0, y, size, font: f.reg, color: INK });
  page.drawText(right, { x: g.footX ? g.footX[2] : fx1 - f.reg.widthOfTextAtSize(right, size), y, size, font: f.reg, color: INK });
  const parts = [
    ['Page ', f.reg],
    [String(pageNo), f.bold],
    [' of ', f.reg],
    [String(total), f.bold],
  ];
  const width = parts.reduce((w, [t, font]) => w + font.widthOfTextAtSize(t, size), 0);
  let x = g.footX ? g.footX[1] : (fx0 + fx1 - width) / 2;
  for (const [t, font] of parts) {
    page.drawText(t, { x, y, size, font, color: INK });
    x += font.widthOfTextAtSize(t, size);
  }
}

// Returns where the stamped JSA texts sit, so they can be clicked to edit like the rest.
function stampJsa(page, f, img, jsa, pageNo, total) {
  const { width: W, height: H } = page.getSize();
  const m = MARGINS.jsa;
  const boxes = [];
  const text = (str, opt, field) => {
    page.drawText(str, opt);
    const w = Math.max(80, opt.font.widthOfTextAtSize(str, opt.size));
    boxes.push([opt.x, opt.y - opt.size * 0.25, w, opt.size * 1.2, `@jsa/${jsa.id}/${field}`]);
  };
  text(safeText(f.reg, jsa.worksheetTitle || ''), { x: m.left, y: H - 40, size: 11, font: f.reg }, 'worksheetTitle');
  text(safeText(f.ital, String(jsa.heading || '').toUpperCase()), { x: m.left, y: H - 54, size: 10, font: f.ital }, 'heading');
  const logoW = 116;
  const logoH = (logoW * img.logoJsa.height) / img.logoJsa.width;
  page.drawImage(img.logoJsa, { x: W - (m.right - 10) - logoW, y: H - 12 - logoH, width: logoW, height: logoH });

  page.drawLine({ start: { x: m.left, y: 26 }, end: { x: W - m.right, y: 26 }, thickness: 0.5, color: rgb(0.6, 0.6, 0.6) });
  const size = 7.5;
  page.drawText(`Page ${pageNo} of ${total}`, { x: m.left, y: 15, size, font: f.reg, color: GREY });
  const right = safeText(f.reg, `JSA ${jsa.title}`);
  page.drawText(right, { x: W - m.right - f.reg.widthOfTextAtSize(right, size), y: 15, size, font: f.reg, color: GREY });
  const rw = f.reg.widthOfTextAtSize(right, size);
  boxes.push([W - m.right - rw, 15 - size * 0.25, rw, size * 1.2, `@jsa/${jsa.id}/title`]);
  return boxes;
}

async function buildPdf(ctx, sections) {
  const browser = await getBrowser();
  const docs = {};
  const counts = {};
  const renderedBefore = stats.rendered;

  const body = sections.filter((s) => s.key !== 'contents');
  await pool(body, 4, async (s) => {
    docs[s.key] = await loadSection(browser, s);
    counts[s.key] = docs[s.key].doc.getPageCount();
  });
  // Contents page needs the real page numbers, so it is rendered last.
  fillContents(ctx, sections, { ...counts, contents: 1 });
  const toc = sections.find((s) => s.key === 'contents');
  docs.contents = await loadSection(browser, toc);
  counts.contents = docs.contents.doc.getPageCount();

  const out = await PDFDocument.create();
  const f = {
    reg: await out.embedFont(StandardFonts.Helvetica),
    bold: await out.embedFont(StandardFonts.HelveticaBold),
    ital: await out.embedFont(StandardFonts.HelveticaOblique),
  };
  const png = (name) => fs.readFileSync(path.join(store.DATA_DIR, 'assets', name));
  const img = {
    logo: await out.embedPng(png('logo-sssp.png')),
    call: await out.embedPng(png('call-block.png')),
    logoJsa: await out.embedPng(png('logo-jsa.png')),
  };

  const totals = {};
  for (const s of sections) totals[s.group] = (totals[s.group] || 0) + counts[s.key];
  const seen = {};
  const starts = {}; // section key -> first page number in the merged PDF
  const pageKeys = []; // fingerprint per page: the preview redraws only pages whose key changed
  const edits = []; // [page number, x, y, w, h, form field] for click-to-edit in the preview
  const doc = ctx.settings.document;
  for (const s of sections) {
    starts[s.key] = out.getPageCount() + 1;
    const src = docs[s.key].doc;
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((p, i) => {
      out.addPage(p);
      const pageNo = out.getPageCount();
      for (const e of docs[s.key].edits[i] || []) edits.push([pageNo, ...e.rect, e.path]);
      const n = (seen[s.group] = (seen[s.group] || 0) + 1);
      const total = totals[s.group];
      if (s.kind === 'sssp') stampSssp(p, f, img, ctx.settings, n, total);
      else for (const b of stampJsa(p, f, img, s.jsa, n, total)) edits.push([pageNo, ...b]);
      const stamp = s.kind === 'sssp' ? [doc.number, doc.issueDate] : [s.jsa.worksheetTitle, s.jsa.heading, s.jsa.title];
      pageKeys.push(sha1([s.hash, i, n, total, ...stamp].join('|')).slice(0, 16));
    });
  }

  out.setTitle(safeText(f.reg, `SSSP - ${ctx.state.project.title}`));
  out.setAuthor(safeText(f.reg, ctx.pm.name));
  out.setCreator('SSSP Generator');
  return { bytes: await out.save(), counts, starts, pageKeys, edits, rendered: stats.rendered - renderedBefore };
}

// Start the headless browser early so the first preview is quick.
const warmUp = () => getBrowser().catch((e) => console.error('Browser start failed:', e.message));

module.exports = { buildPdf, closeBrowser, warmUp, PAGE };
