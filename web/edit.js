// Edits made by clicking a JSA or technician value in the preview. They are
// saved to that JSA / technician, so every SSSP that uses it changes.
// Only the fields below can be changed, each with its own kind of value.
// Shared by the browser app and the old Node server.

export const RULES = {
  technicians: [
    [/^(name|signName|phone|siteSafe\.licenceNumber)$/, 'text'],
    [/^(siteSafe|mewp)\.held$/, 'bool'],
    [/^(siteSafe|mewp)\.expiry$/, 'date'],
    [/^trade$/, 'trade'],
  ],
  jsa: [
    [/^(title|worksheetTitle|heading|task|personTitle|completedBy|comments)$/, 'text'],
    [/^ppeNotes$/, 'lines'],
    [/^(permits|ppe)\.\d+\.label$/, 'text'],
    [/^(permits|ppe)\.\d+\.value$/, 'yesno'],
    [/^steps\.\d+\.(step|hazards|controls|responsibility)$/, 'text'],
    [/^steps\.\d+\.significant$/, 'bool'],
    [/^trade$/, 'trade'],
  ],
};

export function coerce(kind, v) {
  if (kind === 'bool') return v === true || v === 'true';
  if (kind === 'lines') return (Array.isArray(v) ? v : String(v || '').split('\n')).map((s) => String(s).trim()).filter(Boolean);
  if (kind === 'yesno') {
    if (!['yes', 'no', ''].includes(v)) throw new Error('Value must be yes, no or blank');
    return v;
  }
  if (kind === 'trade') {
    if (!['sprinkler', 'alarm', 'both'].includes(v)) throw new Error('Trade must be sprinkler, alarm or both');
    return v;
  }
  if (kind === 'date') {
    if (!/^(\d{4}-\d{2}-\d{2})?$/.test(String(v || ''))) throw new Error('Date must be YYYY-MM-DD');
    return String(v || '');
  }
  return String(v == null ? '' : v).replace(/\r\n/g, '\n').trim();
}

// target: 'jsa' | 'technicians'. Changes `item` in place and returns it.
export function applyEdit(target, item, fieldPath, value) {
  const rule = (RULES[target] || []).find(([re]) => re.test(fieldPath || ''));
  if (!rule) throw new Error('That part cannot be edited');
  const keys = fieldPath.split('.');
  let o = item;
  for (const k of keys.slice(0, -1)) {
    if (o[k] == null) {
      if (/^\d+$/.test(k)) throw new Error('That row no longer exists');
      o[k] = {};
    }
    o = o[k];
  }
  const last = keys[keys.length - 1];
  if (Array.isArray(o) && !(Number(last) < o.length)) throw new Error('That row no longer exists');
  o[last] = coerce(rule[1], value);
  // a licence number or expiry date means the ticket is held
  if (target === 'technicians' && /^(siteSafe|mewp)\.(licenceNumber|expiry)$/.test(fieldPath) && o[last]) o.held = true;
  return item;
}
