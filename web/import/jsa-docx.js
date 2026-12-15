// Converts an Argus JSA Word file (.docx) into the JSON shape stored in data/jsa/.
// All Argus JSAs share one layout: table 0 = task / permits / PPE, a steps table,
// and a signature table. Project-specific values (site, area, date, names) are
// not imported: the generator fills those in per SSSP.
// Runs in the browser (and the old Node server): JSZip and an XML DOMParser are passed in.
let JSZip = null;
let DOMParser = null;

const CHECKED = '☒'; // ☒
const UNCHECKED = '☐'; // ☐

function elementChildren(node, name) {
  const out = [];
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (c.nodeType !== 1) continue;
    if (c.nodeName === name) out.push(c);
    // content controls (w:sdt) can wrap rows or cells
    else if (c.nodeName === 'w:sdt' || c.nodeName === 'w:sdtContent') out.push(...elementChildren(c, name));
  }
  return out;
}

// Text of one w:p element.
function paraText(p) {
    let s = '';
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1 || c.nodeName === 'mc:Fallback') continue;
        if (c.nodeName === 'w:t') s += c.textContent;
        else if (c.nodeName === 'w:tab') s += ' ';
        else if (c.nodeName === 'w:br') s += '\n';
        else if (c.nodeName === 'w:sym') {
          const ch = (c.getAttribute('w:char') || '').toUpperCase();
          s += ch === 'F0FE' || ch === '2612' ? CHECKED : ch ? UNCHECKED : '';
        } else walk(c);
      }
    };
  walk(p);
  return s;
}

// Text of a node as a list of paragraphs (each w:p is one entry).
function paragraphs(node) {
  const paras = [];
  const collect = (n) => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      if (c.nodeName === 'w:p') paras.push(paraText(c));
      else collect(c);
    }
  };
  collect(node);
  return paras;
}

const clean = (s) => s.replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
const cellText = (tc) => paragraphs(tc).map(clean).filter(Boolean).join('\n');
const isChecked = (tc) => paragraphs(tc).join('').includes(CHECKED);

function tableRows(tbl) {
  return elementChildren(tbl, 'w:tr').map((tr) => elementChildren(tr, 'w:tc'));
}

// Rows of 9 cells: label, yes, no  x 3 groups. Returns row-major items.
function readGrid(rows) {
  const items = [];
  for (const cells of rows) {
    for (let g = 0; g < 3; g++) {
      const label = cellText(cells[g * 3]);
      const yes = isChecked(cells[g * 3 + 1]);
      const no = isChecked(cells[g * 3 + 2]);
      items.push({ label, value: yes ? 'yes' : no ? 'no' : '' });
    }
  }
  return items;
}

function titleCase(s) {
  return s
    .toLowerCase()
    .replace(/(^|[\s/(-])([a-z])/g, (m, p, c) => p + c.toUpperCase());
}

export function slugify(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Header titles sit in text boxes, and Word stores each text box twice
// (mc:Choice + mc:Fallback). Take innermost paragraphs, skip the fallback copy.
async function headerLines(zip) {
  const names = Object.keys(zip.files).filter((n) => /^word\/header\d*\.xml$/.test(n)).sort();
  for (const n of names) {
    const xml = await zip.file(n).async('string');
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const lines = [];
    const walk = (node) => {
      for (let c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1 || c.nodeName === 'mc:Fallback') continue;
        if (c.nodeName === 'w:p' && !c.getElementsByTagName('w:p').length) {
          const t = clean(paraText(c));
          if (t && !lines.includes(t)) lines.push(t);
        } else walk(c);
      }
    };
    walk(doc.documentElement);
    if (lines.length) return lines;
  }
  return [];
}

export async function parseJsaDocx(buffer, filename = '', deps = {}) {
  ({ JSZip, DOMParser } = deps);
  if (!JSZip || !DOMParser) throw new Error('parseJsaDocx needs JSZip and DOMParser');
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('word/document.xml').async('string');
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const body = doc.getElementsByTagName('w:body')[0];
  const tables = elementChildren(body, 'w:tbl').map(tableRows);
  if (!tables.length) throw new Error('No tables found: not an Argus JSA layout');

  const warnings = [];
  const main = tables.find((t) => t[0] && cellText(t[0][0]).toUpperCase().startsWith('TASK')) || tables[0];

  // Header block
  const task = main[1] ? cellText(main[1][0]) : '';
  let personTitle = 'Sprinkler technician(s)';
  let completedBy = 'Project Manager';
  let comments = '';
  let ppeNotes = [];
  const permitRows = [];
  const ppeRows = [];
  let mode = '';
  for (let i = 0; i < main.length; i++) {
    const cells = main[i];
    const first = cells[0] ? cellText(cells[0]) : '';
    const upper = first.toUpperCase();
    if (upper.startsWith('TITLE OF PERSON') && cells.length >= 4) {
      personTitle = cellText(cells[1]) || personTitle;
      completedBy = cellText(cells[3]) || completedBy;
    } else if (upper.startsWith('SPECIFIC COMMENTS')) {
      mode = 'comments';
    } else if (mode === 'comments' && cells.length === 1 && first) {
      comments = first;
      mode = '';
    } else if (upper.startsWith('PERMIT(S)') && cells.length === 9) {
      mode = 'permits';
    } else if (upper === 'PPE' && cells.length === 9) {
      mode = 'ppe';
    } else if (cells.length === 9 && (mode === 'permits' || mode === 'ppe')) {
      const allEmpty = cells.every((c) => !cellText(c));
      if (allEmpty) continue;
      (mode === 'permits' ? permitRows : ppeRows).push(cells);
    } else if (cells.length === 1 && /please specify details/i.test(first)) {
      const paras = paragraphs(cells[0]).map(clean).filter(Boolean);
      const idx = paras.findIndex((p) => /please specify details/i.test(p));
      ppeNotes = paras.slice(idx + 1);
      mode = '';
    } else if (cells.length === 1 && upper.startsWith('PPE REQUIREMENTS')) {
      mode = '';
    }
  }

  // Steps
  const stepsTable = tables.find((t) => t[0] && cellText(t[0][0]).toUpperCase().includes('SEQUENCE OF BASIC STEPS'));
  const steps = [];
  if (stepsTable) {
    const head = stepsTable[1] ? stepsTable[1].map(cellText) : [];
    const hasSig = head.some((h) => /significant hazard/i.test(h));
    for (const cells of stepsTable.slice(2)) {
      const texts = cells.map(cellText);
      if (texts.every((t) => !t)) continue;
      if (hasSig && cells.length >= 6) {
        steps.push({
          step: texts[1],
          significant: isChecked(cells[2]),
          hazards: texts[3],
          controls: texts[4],
          responsibility: texts[5] || 'Everyone',
        });
      } else if (cells.length >= 5) {
        steps.push({ step: texts[1], significant: false, hazards: texts[2], controls: texts[3], responsibility: texts[4] || 'Everyone' });
      } else {
        warnings.push('Skipped a steps row with ' + cells.length + ' cells');
      }
    }
  } else warnings.push('Steps table not found');

  const lines = await headerLines(zip);
  const worksheetTitle = lines[0] || 'JOB SAFETY AND ENVIRONMENTAL ANALYSIS WORKSHEET';
  const heading = lines[1] || task.toUpperCase();
  const base = filename.replace(/\.docx$/i, '').replace(/^JSA\s*-\s*/i, '').replace(/\s+Rev\d+$/i, '').trim();
  const title = base || titleCase(heading);

  if (!stepsTable || !steps.length || !permitRows.length || !ppeRows.length) {
    throw new Error('Not the standard Argus JSA layout (needs Task, Permit, PPE and Steps tables)');
  }

  return {
    jsa: {
      id: slugify(title),
      title,
      worksheetTitle,
      heading,
      task,
      personTitle,
      completedBy,
      comments,
      permits: readGrid(permitRows),
      ppe: readGrid(ppeRows),
      ppeNotes,
      steps,
      source: filename,
    },
    warnings,
  };
}

