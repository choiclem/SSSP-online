// Lays the document out as A4 pages in the browser: each section's HTML is
// poured into fixed-size pages (tables and lists split between pages, table
// headers repeat), then the running header/footer is drawn on every page.
// What you see is exactly what Chrome prints, so "Print → Save as PDF" gives
// the same pages.
import { PAGE, MARGINS } from './render/layout.js';
import { EDIT_URL, esc } from './render/helpers.js';

// Header and footer positions measured from the original Argus SSSP
// (points; "top" from the top edge, footer baseline from the bottom edge).
const SSSP_HEAD = {
  portrait: { logoX: 75, logoTop: 32.8, callX: 440, callTop: 37, line: [75.5, 521.8], lineTop: 91.5, foot: [62.1, 521.8], footX: [62.1, 268.1, 425.8] },
  landscape: { logoX: 54.3, logoTop: 29.9, callX: 704, callTop: 28, line: [54.8, 792.1], lineTop: 88.5, foot: [54.8, 792.1] },
};
const FOOT_BASELINE = 29.4;

// where the baseline sits inside a line box of line-height 1, per font
const ASCENT = { calibri: 0.75, arial: 0.8465 };
const FONT = { calibri: 'Calibri, Carlito, Arial, sans-serif', arial: 'Arial, Helvetica, sans-serif' };

const pt = (n) => `${Math.round(n * 100) / 100}pt`;

// ---------- one empty page ----------
function makePage(doc, kind, orientation) {
  const { w, h } = PAGE[orientation];
  const m = MARGINS[kind];
  const page = doc.createElement('div');
  page.className = `pg ${orientation} ${kind}`;
  const body = doc.createElement('div');
  body.className = 'pg-body';
  body.style.cssText = `left:${pt(m.left)};top:${pt(m.top)};width:${pt(w - m.left - m.right)};height:${pt(h - m.top - m.bottom)}`;
  page.appendChild(body);
  return page;
}

// ---------- splitting ----------
const SPLIT = new Set(['TABLE', 'TBODY', 'UL', 'OL', 'DIV', 'SECTION']);
const KEEP_WITH_NEXT = (el) => /^H[1-6]$/.test(el.tagName) || el.classList.contains('scope-head');
const forcedBreak = (el) => el.classList.contains('page-break-before');
const isShellPart = (el) => el.tagName === 'THEAD' || el.tagName === 'COLGROUP' || el.tagName === 'CAPTION';
const splittable = (el) => SPLIT.has(el.tagName) && !el.classList.contains('keep') && [...el.children].some((c) => !isShellPart(c));

// a shallow copy of an element that continues on the next page
function shellOf(src, placedItems) {
  const c = src.cloneNode(false);
  if (src.tagName === 'TABLE') for (const k of src.children) if (isShellPart(k)) c.appendChild(k.cloneNode(true));
  if (src.tagName === 'OL') c.setAttribute('start', Number(src.getAttribute('start') || 1) + placedItems);
  return c;
}
const hasContent = (el) => [...el.childNodes].some((n) => (n.nodeType === 1 ? !isShellPart(n) && (n.tagName === 'IMG' || hasContent(n) || n.textContent.trim() || n.querySelector?.('img,svg')) : n.textContent.trim()));

// Pours `html` into pages. Returns the page elements (not yet stamped).
function paginate(doc, host, kind, orientation, html) {
  const src = doc.createElement('div');
  src.innerHTML = html;
  const pages = [];
  let body = null;
  let stack = []; // [{ src, clone, items }] open elements, outermost first
  let placed = 0; // things placed on the current page

  const top = () => (stack.length ? stack[stack.length - 1].clone : body);
  const over = (el) => el.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom + 0.5;
  const open = () => {
    const page = makePage(doc, kind, orientation);
    host.appendChild(page);
    body = page.firstChild;
    pages.push(page);
    let parent = body;
    for (const e of stack) {
      e.clone = shellOf(e.src, e.items);
      // a box continued from the page before: its top spacing was drawn there
      e.clone.style.marginTop = '0';
      e.clone.style.paddingTop = '0';
      e.clone.style.borderTopWidth = '0';
      parent.appendChild(e.clone);
      parent = e.clone;
    }
    placed = 0;
  };
  // Moves on to a new page: drops shells left empty on the old one, and takes
  // a heading that would end the old page along to the new one.
  const nextPage = () => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const c = stack[i].clone;
      if (!hasContent(c)) c.remove();
      else break;
    }
    let level = stack.length - 1;
    while (level >= 0 && !stack[level].clone.isConnected) level--;
    const at = level >= 0 ? stack[level].clone : body;
    const carry = [];
    while (at.lastElementChild && KEEP_WITH_NEXT(at.lastElementChild) && placed > carry.length + 1) carry.unshift(at.lastElementChild);
    carry.forEach((n) => n.remove());
    open();
    const dest = level >= 0 ? stack[level].clone : body;
    const before = level + 1 < stack.length ? stack[level + 1].clone : null;
    for (const n of carry) dest.insertBefore(n, before);
    placed = carry.length;
  };

  const pour = (srcParent) => {
    for (const node of [...srcParent.childNodes]) {
      if (node.nodeType === 3) {
        top().appendChild(node.cloneNode()); // text and the spaces between inline items
        continue;
      }
      if (node.nodeType !== 1) continue;
      if (srcParent.tagName === 'TABLE' && isShellPart(node)) continue; // already in the shell
      if (forcedBreak(node) && placed > 0) nextPage();
      const copy = node.cloneNode(true);
      top().appendChild(copy);
      // a page break somewhere inside: it has to be split even if it fits
      const breaksInside = !!node.querySelector('.page-break-before') && splittable(node);
      if (!breaksInside && !over(copy)) {
        placed++;
        if (node.tagName === 'LI' && stack.length) stack[stack.length - 1].items++;
        continue;
      }
      copy.remove();
      if (splittable(node)) {
        const shell = shellOf(node, 0);
        top().appendChild(shell);
        stack.push({ src: node, clone: shell, items: 0 });
        pour(node);
        const done = stack.pop();
        if (!hasContent(done.clone)) done.clone.remove();
        if (node.tagName === 'LI' && stack.length) stack[stack.length - 1].items++;
        continue;
      }
      if (placed > 0) nextPage();
      top().appendChild(copy); // too big for one page: it stays, cut off at the bottom
      placed++;
      if (node.tagName === 'LI' && stack.length) stack[stack.length - 1].items++;
    }
  };

  open();
  pour(src);
  return pages;
}

// ---------- header and footer ----------
function textAt(doc, { x, right, top, baseline, size, font = 'arial', bold, italic, color = '#000', html, edit }) {
  const el = doc.createElement(edit ? 'span' : 'div');
  el.className = 'stamp' + (edit ? ' ed' : '');
  if (edit) el.dataset.ed = edit;
  const y = top != null ? top : 0;
  el.style.cssText =
    `position:absolute;white-space:nowrap;line-height:1;font-family:${FONT[font]};font-size:${pt(size)};color:${color};` +
    `top:${pt(y - ASCENT[font] * size)};` +
    (right != null ? `right:${pt(right)};` : `left:${pt(x)};`) +
    (bold ? 'font-weight:bold;' : '') +
    (italic ? 'font-style:italic;' : '');
  el.innerHTML = html;
  return el;
}
function imgAt(doc, src, x, top, width) {
  const im = doc.createElement('img');
  im.className = 'stamp';
  im.src = src;
  im.alt = '';
  im.style.cssText = `position:absolute;left:${pt(x)};top:${pt(top)};width:${pt(width)}`;
  return im;
}
function lineAt(doc, x0, x1, top, thick, color) {
  // an SVG stroke: Chrome draws CSS borders and boxes at least 1px (0.75pt) thick
  const NS = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'stamp');
  svg.style.cssText = `position:absolute;left:${pt(x0)};top:${pt(top - 1)};width:${pt(x1 - x0)};height:2pt;overflow:visible`;
  const ln = doc.createElementNS(NS, 'line');
  for (const [k, v] of Object.entries({ x1: '0', x2: '100%', y1: '50%', y2: '50%', stroke: color, 'stroke-width': `${thick}pt` })) ln.setAttribute(k, v);
  svg.appendChild(ln);
  return svg;
}

function stampSssp(doc, page, orientation, ctx, n, total) {
  const { w, h } = PAGE[orientation];
  const g = SSSP_HEAD[orientation];
  const d = ctx.settings.document;
  const add = (el) => page.appendChild(el);
  if (ctx.assets.logo) add(imgAt(doc, ctx.assets.logo, g.logoX, g.logoTop, 164));
  if (ctx.assets.call) add(imgAt(doc, ctx.assets.call, g.callX, g.callTop, 110));
  add(lineAt(doc, g.line[0], g.line[1], g.lineTop, 0.25, '#000'));
  const y = h - FOOT_BASELINE;
  const foot = { top: y, size: 9, font: 'calibri' };
  const pageHtml = `Page <b>${n}</b> of <b>${total}</b>`;
  if (g.footX) {
    add(textAt(doc, { ...foot, x: g.footX[0], html: `Document Number ${esc(d.number)}` }));
    add(textAt(doc, { ...foot, x: g.footX[1], html: pageHtml }));
    add(textAt(doc, { ...foot, x: g.footX[2], html: `Issue Date: ${esc(d.issueDate)}` }));
  } else {
    add(textAt(doc, { ...foot, x: g.foot[0], html: `Document Number ${esc(d.number)}` }));
    const mid = textAt(doc, { ...foot, x: (g.foot[0] + g.foot[1]) / 2, html: pageHtml });
    mid.style.transform = 'translateX(-50%)';
    add(mid);
    add(textAt(doc, { ...foot, right: w - g.foot[1], html: `Issue Date: ${esc(d.issueDate)}` }));
  }
}

function stampJsa(doc, page, jsa, ctx, n, total) {
  const { w, h } = PAGE.landscape;
  const m = MARGINS.jsa;
  const add = (el) => page.appendChild(el);
  const J = (field) => `@jsa/${jsa.id}/${field}`;
  add(textAt(doc, { x: m.left, top: 40, size: 11, html: esc(jsa.worksheetTitle || ''), edit: J('worksheetTitle') }));
  add(textAt(doc, { x: m.left, top: 54, size: 10, italic: true, html: esc(String(jsa.heading || '').toUpperCase()), edit: J('heading') }));
  if (ctx.assets.logoJsa) add(imgAt(doc, ctx.assets.logoJsa, w - (m.right - 10) - 116, 12, 116));
  add(lineAt(doc, m.left, w - m.right, h - 26, 0.5, '#999'));
  add(textAt(doc, { x: m.left, top: h - 15, size: 7.5, color: '#454545', html: `Page ${n} of ${total}` }));
  add(textAt(doc, { right: m.right, top: h - 15, size: 7.5, color: '#454545', html: `JSA ${esc(jsa.title)}`, edit: J('title') }));
}

// ---------- the whole document ----------
// Editable values come out of the templates as links (the old PDF preview
// found them that way). Here they become plain marked spans, so a printed PDF
// has no stray links in it.
// Turns `<a class="ed" href=…>…</a>` into `<span class="ed" data-ed=…>…</span>`.
function editSpans(doc, html) {
  const t = doc.createElement('template');
  t.innerHTML = html;
  for (const a of t.content.querySelectorAll('a.ed')) {
    const href = a.getAttribute('href') || '';
    const s = doc.createElement('span');
    s.className = a.className;
    s.dataset.ed = decodeURIComponent(href.startsWith(EDIT_URL) ? href.slice(EDIT_URL.length) : href);
    while (a.firstChild) s.appendChild(a.firstChild);
    a.replaceWith(s);
  }
  return t.innerHTML;
}

const cache = new Map(); // kind|orientation|html → page elements (unstamped)
const CACHE_MAX = 200;

function sectionPages(doc, host, s) {
  const key = `${s.kind}|${s.orientation}|${s.html}`;
  let hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
  } else {
    hit = paginate(doc, host, s.kind, s.orientation, editSpans(doc, s.html));
    hit.forEach((p) => p.remove());
    cache.set(key, hit);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  }
  return hit.map((p) => p.cloneNode(true));
}

// Images must have loaded before pages are measured.
async function preload(doc, host, urls) {
  const box = doc.createElement('div');
  host.appendChild(box);
  await Promise.all(
    [...new Set(urls.filter(Boolean))].map((u) => {
      const im = doc.createElement('img');
      im.src = u;
      box.appendChild(im);
      // the size is all layout needs: wait for "load" (decode() can stall while the tab is in the background)
      return im.complete ? null : new Promise((res) => {
        im.onload = im.onerror = res;
        setTimeout(res, 5000);
      });
    })
  );
  return box;
}
const imgUrls = (html) => [...String(html).matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));

// Lays out every section, numbers the pages and draws headers/footers.
// `fillContents(counts)` writes the contents page once page counts are known.
// Returns { pages: [element], counts: { key: n }, starts: { key: firstPage } }.
export async function layoutDocument(doc, host, ctx, sections, fillContents) {
  const tStart = performance.now();
  await doc.fonts.ready;
  const holder = await preload(doc, host, [...sections.flatMap((s) => imgUrls(s.html || '')), ...Object.values(ctx.assets)]);
  try {
    const out = {};
    const counts = {};
    const timing = { preload: Math.round(performance.now() - tStart) };
    for (const s of sections) {
      if (s.key === 'contents') continue;
      const t = performance.now();
      out[s.key] = sectionPages(doc, host, s);
      timing[s.key] = Math.round(performance.now() - t);
      counts[s.key] = out[s.key].length;
    }
    fillContents({ ...counts, contents: 1 });
    const toc = sections.find((s) => s.key === 'contents');
    if (toc) {
      out.contents = sectionPages(doc, host, toc);
      counts.contents = out.contents.length;
    }

    const totals = {};
    for (const s of sections) totals[s.group] = (totals[s.group] || 0) + counts[s.key];
    const seen = {};
    const pages = [];
    const starts = {};
    for (const s of sections) {
      starts[s.key] = pages.length + 1;
      for (const page of out[s.key]) {
        const n = (seen[s.group] = (seen[s.group] || 0) + 1);
        if (s.kind === 'sssp') stampSssp(doc, page, s.orientation, ctx, n, totals[s.group]);
        else stampJsa(doc, page, s.jsa, ctx, n, totals[s.group]);
        page.dataset.section = s.key;
        pages.push(page);
      }
    }
    return { pages, counts, starts, timing };
  } finally {
    holder.remove();
  }
}

export { PAGE };
