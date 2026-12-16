// Turns the form state into document sections. Runs in the browser (and in
// the old Node server): it gets its data through `src`, never from files.
import { SECTIONS, contents } from './sssp.js';
import { renderJsa } from './jsa.js';
import { techFitsJsa } from './trade.js';

export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// The standard rescue text with the PM's name; with no PM yet it says "the Project Manager".
export function rescueText(settings, pmName) {
  const t = String((settings && settings.defaults && settings.defaults.rescueMethod) || '');
  if (pmName) return t.replace(/\{pm\}/g, pmName);
  return t.replace(/(^|[.!?]\s+)\{pm\}/g, '$1The Project Manager').replace(/\{pm\}/g, 'the Project Manager');
}

export function defaultState(settings, managers) {
  const d = settings.defaults || {};
  return {
    // a new SSSP starts with the PM and scope empty (the boxes show examples)
    // the scope heading is the first scope line; scopeHeading is only filled by the old local version
    project: { client: '', title: '', area: '', date: today(), scopeHeading: '', scope: [] },
    pm: { names: '', phone: '' },
    contractorRep: '',
    sign: { approval: true, commitment: true, jsa: true },
    jsaSignDate: '',
    technicianIds: [],
    jsaIds: [],
    commitment: {
      supervisor: { name: '', phone: '' },
      responder: { name: '', phone: '' },
      notifiable: false,
      worksafeAdvised: false,
      hazardRegisterMaintained: true,
      hazSubstances: false,
      hazRegisterAttached: false,
      comms: { toolbox: true, prestart: true, noticeBoard: false, coordination: false, other: false },
      otherText: '',
      frequency: '',
      firstAidKit: d.firstAidKitLocation || '',
      firstAiderOnSite: false,
    },
    erp: { typeOfEmergency: d.typeOfEmergency || '', rescueMethod: '', equipment: d.equipment || '' },
    notifiableWorksText: 'N/A',
  };
}

function merge(base, over) {
  if (Array.isArray(base)) return Array.isArray(over) ? over : base;
  if (base && typeof base === 'object') {
    const out = { ...base };
    if (over && typeof over === 'object') for (const k of Object.keys(base)) if (k in over) out[k] = merge(base[k], over[k]);
    return out;
  }
  if (typeof base === 'boolean') return over === undefined ? base : !!over;
  return over === undefined || over === null ? base : String(over);
}

// "Clem Choi / Jane Smith" (also &, comma, "and", new line) → ['Clem Choi', 'Jane Smith']
export function splitNames(text) {
  return String(text || '')
    .split(/\s*(?:\/|&|,|;|\n|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
}
export const sameName = (a, b) => a.toLowerCase().replace(/\s+/g, ' ') === b.toLowerCase().replace(/\s+/g, ' ');

// The PM box is free text, so a project can have two PMs. A name that matches
// a saved PM brings that PM's phone and signature with it.
export function resolvePm(statePm, managers, sigUri) {
  const names = splitNames(statePm.names);
  const people = names.map((name) => {
    const m = managers.find((x) => sameName(x.name, name));
    return { name, phone: (m && m.phone) || '', sigUri: m ? sigUri(m.signature) : '' };
  });
  const phone = String(statePm.phone || '').trim() || people.map((p) => p.phone).filter(Boolean).join(' / ');
  const first = people[0] || { name: '', phone: '' };
  return {
    name: names.join(' / '),
    phone,
    plural: people.length > 1,
    sigUris: people.map((p) => p.sigUri).filter(Boolean),
    people: people.map((p) => ({ name: p.name, sigUri: p.sigUri })),
    first: { name: first.name, phone: first.phone || (people.length === 1 ? phone : '') },
  };
}

// src = { settings, managers, technician(id), jsa(id), sigUri(file), assetUri(name) }
export function buildContext(src, rawState) {
  const { settings, managers } = src;
  const raw = { ...(rawState || {}) };
  const state = merge(defaultState(settings, managers), raw);
  const pm = resolvePm(state.pm, managers, src.sigUri);

  // supervisor and first aid responder default to the (first) PM
  const c = state.commitment;
  if (!c.supervisor.name) c.supervisor = { name: pm.first.name, phone: c.supervisor.phone || pm.first.phone };
  if (!c.responder.name) c.responder = { name: pm.first.name, phone: c.responder.phone || pm.first.phone };
  if (!state.erp.rescueMethod) state.erp.rescueMethod = rescueText(settings, pm.name);

  const techs = state.technicianIds
    .map((id) => src.technician(id))
    .filter(Boolean)
    .map((t) => ({ ...t, sigUri: src.sigUri(t.signature) }));
  const jsas = state.jsaIds.map((id) => src.jsa(id)).filter(Boolean);

  return {
    settings,
    state,
    pm,
    techs,
    jsas,
    assets: {
      policy: src.assetUri('hs-policy.png'),
      logo: src.assetUri('logo-sssp.png'),
      call: src.assetUri('call-block.png'),
      logoJsa: src.assetUri('logo-jsa.png'),
    },
  };
}

// Sections in document order. `group` is what "Page X of Y" counts over:
// the whole SSSP body is one group, each JSA is its own group.
export function buildSections(ctx) {
  const out = [];
  let num = 0;
  for (const s of SECTIONS) {
    const number = s.title ? ++num : null;
    out.push({
      key: s.key,
      group: 'sssp',
      kind: 'sssp',
      orientation: s.orientation,
      number,
      title: s.title,
      estPages: s.pages || 1,
      html: s.key === 'contents' ? null : s.render(ctx, number),
    });
  }
  ctx.jsas.forEach((jsa, i) => {
    out.push({
      key: `jsa-${i}-${jsa.id}`,
      group: `jsa-${i}`,
      kind: 'jsa',
      orientation: 'landscape',
      jsa,
      estPages: 2 + (ctx.techs.filter((t) => techFitsJsa(t, jsa)).length > 3 ? 1 : 0),
      html: renderJsa(ctx, jsa),
    });
  });
  return out;
}

// Fills the contents page from page counts: { sectionKey: pages }.
export function fillContents(ctx, sections, counts) {
  let page = 1;
  const entries = [];
  for (const s of sections) {
    if (s.group !== 'sssp') continue;
    if (s.number) entries.push({ number: s.number, title: s.title, page });
    page += counts[s.key] || s.estPages;
  }
  const toc = sections.find((s) => s.key === 'contents');
  toc.html = contents(ctx, entries);
}
