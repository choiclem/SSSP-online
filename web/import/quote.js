// Reads the "Scope of Work" section out of a quotation PDF and returns it in
// the form the Scope of works box uses (one line per item):
//   "Fire Alarm Scope:"   a heading (ends with a colon)
//   "Install new ..."     a bullet
//   "- Plug below ..."    a sub-item of the bullet above
// Runs in the browser (and the old Node server): pdf.js's getDocument is passed in.

const BULLET = /^[•●▪■◦∙·➢►▶✓]$/;
const DASH = /^[-–—]$/;
// "Scope of Work:", "Scope of Works", "Work of Scope:", "Scope:" (optionally followed by text)
const START = /^(?:scope of works?|works? of scope|scope)\s*(?::\s*(.*))?$/i;
// Section headings that end the scope.
const STOP = /^(?:price|pricing|our price|clarifications?|exclusions?|notes?|terms(?: and conditions)?|health and safety|qualifications|assumptions|programme|validity|payment terms|options?(?: \d+)?)\b.{0,30}$/i;

// Text lines of every page, top to bottom, with the bullet or dash in front taken off.
async function readLines(buffer, getDocument) {
  const task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  const doc = await task.promise;
  const lines = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const height = page.getViewport({ scale: 1 }).height;
      const tc = await page.getTextContent();
      const rows = [];
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const x = it.transform[4];
        const y = it.transform[5];
        const h = it.height || Math.abs(it.transform[3]) || 10;
        let row = rows.find((r) => Math.abs(r.y - y) < Math.max(2, h * 0.3));
        if (!row) rows.push((row = { y, h, items: [] }));
        row.items.push({ x, w: it.width, s: it.str, h });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        r.items.sort((a, b) => a.x - b.x);
        let items = r.items;
        let marker = null;
        const head = items[0].s.trim();
        if (items.length > 1 && (BULLET.test(head) || DASH.test(head))) {
          marker = DASH.test(head) ? 'sub' : 'bullet';
          items = items.slice(1);
        }
        let text = '';
        let end = null;
        for (const it of items) {
          if (end !== null && it.x - end > it.h * 0.15 && !/\s$/.test(text) && !/^\s/.test(it.s)) text += ' ';
          text += it.s;
          end = it.x + it.w;
        }
        text = text.replace(/\s+/g, ' ').trim();
        const inline = !marker && /^([•●▪■◦])\s+(.+)$/.exec(text);
        if (inline) {
          marker = 'bullet';
          text = inline[2];
        }
        lines.push({ page: p, y: r.y, rel: r.y / height, x: items[0].x, x2: items[1] ? items[1].x : null, h: r.h, marker, text });
      }
    }
  } finally {
    await task.destroy();
  }
  return dropPageFurniture(lines);
}

// Headers/footers: text near the top or bottom edge that repeats on several pages, or page numbers.
function dropPageFurniture(lines) {
  const edge = (l) => l.rel > 0.92 || l.rel < 0.06;
  const pagesOf = new Map();
  for (const l of lines) if (edge(l)) pagesOf.set(l.text, (pagesOf.get(l.text) || new Set()).add(l.page));
  return lines.filter((l) => !(edge(l) && ((pagesOf.get(l.text) || new Set()).size > 1 || /^(page )?\d+( of \d+)?$/i.test(l.text))));
}

const looksLikeHeading = (t) => t.length <= 70 && t.split(' ').length <= 10 && /^[A-Z0-9(‘'"]/.test(t) && (/:$/.test(t) || !/[.;,]$/.test(t));

// Picks the scope section out of the lines.
function scopeFromLines(lines) {
  const start = lines.findIndex((l) => !l.marker && START.test(l.text));
  if (start < 0) return null;
  const parts = []; // { type: 'heading' | 'bullet' | 'sub' | 'para', text, x, page, y, h }
  const rest = START.exec(lines[start].text)[1];
  if (rest) parts.push({ type: 'heading', text: rest });
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.marker) {
      cur = { type: l.marker, text: l.text, x: l.x, page: l.page, y: l.y, h: l.h };
      parts.push(cur);
      continue;
    }
    // A wrapped line of the current item: same text column, right below it (or at the top of the next page).
    const below = cur && (l.page !== cur.page || cur.y - l.y <= l.h * 1.75);
    if (cur && below && l.x >= cur.x - 2) {
      cur.text = /[A-Za-z]-$/.test(cur.text) ? cur.text + l.text : `${cur.text} ${l.text}`;
      cur.page = l.page;
      cur.y = l.y;
      continue;
    }
    if (STOP.test(l.text)) break;
    if (looksLikeHeading(l.text)) {
      cur = null;
      parts.push({ type: 'heading', text: l.text });
      continue;
    }
    // Plain paragraph: part of the scope only before any bullet (an intro);
    // after the bullets it is a note about price or clarifications, so stop.
    if (parts.some((p) => p.type === 'bullet' || p.type === 'sub')) break;
    cur = { type: 'para', text: l.text, x: l.x, page: l.page, y: l.y, h: l.h };
    parts.push(cur);
  }
  return parts;
}

// Parts → editable lines.
function toLines(parts) {
  return parts.map((p, i) => {
    const t = p.text.trim();
    if (p.type === 'heading') return /:$/.test(t) ? t : `${t}:`;
    if (p.type === 'sub') return `- ${t}`;
    // a trailing colon with no sub-items under it would read as a heading
    const subsFollow = parts[i + 1] && parts[i + 1].type === 'sub';
    return subsFollow ? t : t.replace(/\s*:$/, '');
  });
}

const isHeadingLine = (lines, i) => /:$/.test(lines[i]) && !/^[-–]\s/.test(lines[i + 1] || '');

// Lines most quotations carry that are paperwork, not work on site. They are
// left out of the SSSP scope. Matched on the key words, so small differences
// in wording ("Test & commission the system" / "Test and commission.") still match.
const STANDARD_LINES = [
  /^automatic fire sprinkler system to nzs\s*4541\W*$/i, // Automatic Fire Sprinkler System to NZS4541.
  /\bas[-\s]?built drawings?\b/i, // As-Built drawings
  /producer statements?/i, // Producer statements 3, & 3rd party submission
  /^(provide\s+)?(ps\s*[34]\b|3rd[-\s]party|third[-\s]party)/i, // PS3 / PS4 / 3rd party …
  /^rd party\b/i, // "… & 3" / "rd party submission" split over two lines
  /^test(ing)?\s*(&|and)\s*commission/i, // Test & commission the system
  /as near as reasonably practi/i, // Alterations … 'As Near as Reasonably Practical' … NZS4541: 2020.
  /^compliance with nzs\s*4541/i, // the rest of that sentence, when it is on its own line
  /certificate of completion/i, // 'Certificate of Completion' letter … (SCC).
  /warranty against defects/i, // 12 Months Warranty against defects …
  // the second half of those sentences, when it ends up on a line of its own
  /^sprinkler standard nzs\s*4541/i, // … with the New Zealand / Sprinkler Standard NZS4541: 2020.
  /^(authorised\s+)?sprinkler certifier\b/i, // … by authorised / sprinkler certifier (SCC).
  /^installed as required for the fit-?out/i, // … that will be / installed as required for the fitout scope.
  /^(\(new installed\)\s*)?and labour\W*$/i, // … in materials / (new installed) and labour.
];
const isSubLine = (l) => /^[-–]\s/.test(l);

// → { kept, dropped }. Sub-items under a dropped line go too, and so does a
// heading left at the very end with nothing under it.
export function dropStandardLines(lines) {
  const kept = [];
  const dropped = [];
  let dropSubs = false;
  for (const l of lines) {
    if (isSubLine(l) && dropSubs) {
      dropped.push(l);
      continue;
    }
    if (STANDARD_LINES.some((re) => re.test(l.replace(/^[-–]\s*/, '')))) {
      dropped.push(l);
      if (!isSubLine(l)) dropSubs = true;
      continue;
    }
    if (!isSubLine(l)) dropSubs = false;
    kept.push(l);
  }
  while (kept.length && dropped.length && /:$/.test(kept[kept.length - 1])) dropped.push(kept.pop());
  return { kept, dropped };
}

// "Company: Example Builders" → "Example Builders" (value on the same row, or the row below).
function labelValue(lines, label) {
  const re = new RegExp('^' + label + '\\s*:\\s*', 'i');
  const i = lines.findIndex((l) => !l.marker && re.test(l.text));
  if (i < 0) return '';
  const l = lines[i];
  let v = l.text.replace(re, '').trim();
  if (!v) return (lines[i + 1] && lines[i + 1].page === l.page && lines[i + 1].text) || '';
  // a long value can wrap onto the next row, in the value column
  for (let j = i + 1; j < i + 3 && j < lines.length; j++) {
    const n = lines[j];
    const prev = lines[j - 1];
    if (n.page !== l.page || prev.y - n.y > n.h * 1.75 || n.marker || l.x2 == null || n.x < l.x2 - 2 || /^[A-Z][\w -]{0,20}:/.test(n.text)) break;
    v += ' ' + n.text;
  }
  return v.replace(/\s+/g, ' ').trim();
}

// The opening paragraph ("Argus Fire is pleased to present ... at <site>; to suit ...").
function introText(lines) {
  const i = lines.findIndex((l) => !l.marker && /pleased to (?:present|submit|provide|offer)/i.test(l.text));
  if (i < 0) return '';
  let text = lines[i].text;
  for (let j = i + 1; j < lines.length; j++) {
    const n = lines[j];
    if (n.marker || n.page !== lines[j - 1].page || lines[j - 1].y - n.y > n.h * 1.75) break;
    text += ' ' + n.text;
  }
  return text.slice(text.search(/pleased to/i));
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const AREA = /\b(?:level|lvl|floor|unit|suite|basement|ground floor|mezzanine)\s*\d*[a-z]?(?:\s+(?:office|tenancy|plant ?room|car ?park|retail)(?:\s+(?:area|space))?)?/i;

function siteFrom(intro) {
  const m = /\bat\s+(.{4,160}?)(?:;|,?\s+to\s+(?:suit|relocate|accommodate|allow|enable|complete|carry|install|replace)\b|\.(?:\s|$))/i.exec(intro);
  return m ? m[1].replace(/\s+located at\s+/i, ', ').replace(/[\s,]+$/, '').trim() : '';
}

function areaFrom(subject, intro, site) {
  for (const t of [subject, intro]) {
    const m = AREA.exec(t || '');
    if (m && /\d|ground|basement|mezzanine/i.test(m[0])) return cap(m[0].trim());
  }
  return site;
}

// Everything the SSSP can take from a quotation PDF. Parts that are not found come back empty.
export async function parseQuote(buffer, getDocument) {
  let lines;
  try {
    lines = await readLines(buffer, getDocument);
  } catch (e) {
    throw new Error('Cannot read this PDF: ' + e.message);
  }
  if (!lines.length) throw new Error('This PDF has no text (is it a scan?). Type the details in instead.');

  const warnings = [];
  const subject = labelValue(lines, 'Subject');
  const intro = introText(lines);
  const site = siteFrom(intro);
  const parts = scopeFromLines(lines);
  if (!subject && !intro && !parts) throw new Error('This does not look like a quotation: no Subject, opening paragraph or Scope of Work found.');
  // "Example Group   Pages: 2" → "Example Group" (another label on the same row)
  const own = (v) => v.replace(/\s+[A-Z][A-Za-z ]{1,20}:(?:\s.*)?$/, '').trim();
  const out = {
    client: own(labelValue(lines, 'Company')),
    attention: own(labelValue(lines, 'Attention')),
    project: subject,
    area: areaFrom(subject, intro, site),
    site,
    heading: '',
    scope: null,
    hasHeadings: false,
    warnings,
  };

  const read = parts ? toLines(parts).filter(Boolean) : [];
  // paperwork lines (as-built drawings, producer statements, warranty …) are left out
  const { kept: scope, dropped } = dropStandardLines(read);
  out.dropped = dropped;
  if (!parts) warnings.push('No "Scope of Work" heading found, so the scope was left as it was.');
  else if (!read.length) warnings.push('The "Scope of Work" section is empty, so the scope was left as it was.');
  else if (!scope.length) warnings.push('The "Scope of Work" section only has standard lines (warranty, producer statements …), so the scope was left as it was.');
  else {
    // A heading on the first line becomes the scope heading.
    out.heading = isHeadingLine(scope, 0) ? scope.shift() : '';
    out.hasHeadings = scope.some((_, i) => isHeadingLine(scope, i));
    out.scope = scope;
  }
  return out;
}

