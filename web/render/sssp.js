// SSSP body sections. Each returns the HTML of the page content only:
// the running header/footer (logo, "Page X of Y") is stamped onto the PDF
// afterwards, and drawn by the preview frame in the browser.
import { esc, lines, cb, yesNo, fmtDate, sigImg, ed, edText } from './helpers.js';

const h = (num, title) => `<h2 class="sec">${num ? `<span class="num">${num}.</span>` : ''}${esc(title)}</h2>`;
const hi = (s) => `<span class="hi">${esc(s)}</span>`; // orange highlighted value
const edHi = (path, s) => ed(path, hi(s)); // editable + highlighted
// each PM's signature; in the preview a click on it opens the signing window
const pmSigs = (pm) => pm.people.map((p, i) => ed(`@sign/pm/${i}`, sigImg(p.sigUri))).join(' ');

// Scope of works lines: "Heading:" (ends with a colon and has no "- " lines
// under it) is a sub-heading, "- text" is a sub-item of the line above,
// anything else is a bullet.
const SUB = /^[-–]\s+/;
// Scope lines. The heading is the first line (ending with ":"); a heading kept
// apart (the old local version's "Scope heading" box) is put in front.
const scopeLines = (project) => [project.scopeHeading || '', ...(project.scope || [])];

function scopeTree(lines) {
  const ls = (lines || []).map((s) => String(s).trim()).filter(Boolean);
  const out = [];
  ls.forEach((t, i) => {
    const parent = out[out.length - 1];
    if (SUB.test(t) && parent && parent.type === 'item') parent.subs.push(t.replace(SUB, ''));
    else if (SUB.test(t)) out.push({ type: 'item', text: t.replace(SUB, ''), subs: [] });
    else if (/:$/.test(t) && !SUB.test(ls[i + 1] || '')) out.push({ type: 'heading', text: t });
    else out.push({ type: 'item', text: t, subs: [] });
  });
  return out;
}

function cover(ctx) {
  const { settings: s, state, pm } = ctx;
  const c = s.company;
  return `
  <div class="cover">
    <h1 class="cover-title">Site Specific Safety Plan</h1>
    <div class="cover-client">${edText('project.client', state.project.client)}</div>
    <div class="cover-project">${edText('project.title', state.project.title)}</div>
    <div class="cover-contacts">
      <div>
        <p>PROJECT CONTACT:</p>
        <p class="gap2">${esc(c.name)}<br>${c.addressLines.map(esc).join('<br>')}</p>
        <p>Website: <a href="https://${esc(c.website)}">${esc(c.website)}</a></p>
      </div>
      <div>
        <p>EMERGENCY CONTACTS</p>
        <p class="gap2">Project Manager${pm.plural ? 's' : ''}: ${edText('pm.names', pm.name)}<br>Phone: ${edText('pm.phone', pm.phone)}</p>
        <p>Health &amp; Safety Manager:<br>${esc(s.healthSafetyManager.name)}<br>${esc(s.healthSafetyManager.phone)}</p>
      </div>
    </div>
  </div>`;
}

function approval(ctx) {
  const { state, pm } = ctx;
  const signed = state.sign.approval;
  return `
  <div class="approval-box">
    <div class="approval-title">SSSP Approval</div>
    <p>Argus Representative:</p>
    <p>Name: ${edText('pm.names', pm.name)}</p>
    <p class="sigline">Signed: ${signed ? pmSigs(pm) : ''}</p>
    <p>Date: ${signed ? edText('project.date', fmtDate(state.project.date)) : ''}</p>
    <p class="gap">Contractor Representative:</p>
    <p>Name: ${edText('contractorRep', state.contractorRep)}</p>
    <p class="sigline">Signed:</p>
    <p>Date:</p>
  </div>
  <p class="approval-note"><b>Note:</b> <i>As stated in the Argus Health and Safety Policy, we shall manage our risk in so far as reasonably practicable under the Health and Safety at Work Act 2015, all supporting Regulations and Approved Codes of Practice and any supporting information as issued by the Regulator – WorkSafe NZ.</i></p>`;
}

function contents(ctx, entries) {
  const rows = entries
    .map((e) => `<div class="toc-row"><span>${e.number}. ${esc(e.title)}</span><span class="dots"></span><span>${e.page || ''}</span></div>`)
    .join('');
  return `<h2 class="toc-title">Contents</h2><div class="toc">${rows}</div>`;
}

function policy(ctx, num) {
  const img = ctx.assets.policy;
  return `${h(num, 'Health and Safety Policy')}
  ${img ? `<img class="policy-img" src="${img}" alt="Health, Safety and Wellbeing Policy">` : '<p class="muted">(Policy image missing: data/assets/hs-policy.png)</p>'}`;
}

function commitment(ctx, num) {
  const { state, pm } = ctx;
  const c = state.commitment;
  const comms = c.comms;
  const freq = ['Daily', 'Weekly', 'Monthly']
    .map((f) => ed(`commitment.frequency=${f}`, c.frequency === f ? `<b class="freq-on">${f}</b>` : `<span class="freq">${f}</span>`))
    .join(' / ');
  const sig = state.sign.commitment;
  return `${h(num, 'SSSP Commitment Notice')}
  <div class="commit">
    <p>We will undertake as follows:</p>
    <ol class="commit-list">
      <li><b>On site Supervisor/Contact for this project is:</b> ${edHi('commitment.supervisor.name', c.supervisor.name)}, ${edHi('commitment.supervisor.phone', c.supervisor.phone)}<br>
        Will maintain the SSSP on-site and log incidents/accidents and newly identified hazards as soon as possible.</li>
      <li><b>Notifiable Works:</b><br>
        There are Notifiable Works on this project: ${ed('commitment.notifiable', yesNo(c.notifiable))}<br>
        WorkSafe NZ has been advised: ${ed('commitment.worksafeAdvised', yesNo(c.worksafeAdvised))}<br>
        (If yes, a copy of the Notification must be attached. Refer to section 7 of SSSP)</li>
      <li><b>Hazard Management:</b><br>
        A Hazard Register all new hazards and appropriate controls will be maintained by above: ${ed('commitment.hazardRegisterMaintained', yesNo(c.hazardRegisterMaintained))}<br>
        JSA of the risks associated with our works and the methods to control such risk is attached: ${yesNo(ctx.jsas.length > 0)}<br>
        Hazardous Substances are associated with our works: ${ed('commitment.hazSubstances', yesNo(c.hazSubstances))}<br>
        Hazard Register attached: ${ed('commitment.hazRegisterAttached', yesNo(c.hazRegisterAttached))}</li>
      <li><b>Communication / Employee Participation:</b><br>
        The methods of communicating safety information to our employees and sub-contractors are by:<br>
        <b>Toolbox Talks</b> ${ed('commitment.comms.toolbox', cb(comms.toolbox))} &nbsp;<b>Pre-start Meetings</b> ${ed('commitment.comms.prestart', cb(comms.prestart))} &nbsp;<b>Notice Board</b> ${ed('commitment.comms.noticeBoard', cb(comms.noticeBoard))} &nbsp;<b>Co-ordination Meetings</b> ${ed('commitment.comms.coordination', cb(comms.coordination))} &nbsp;<b>Other</b> ${ed('commitment.comms.other', cb(comms.other))}${comms.other ? ' ' + edText('commitment.otherText', c.otherText) : ''}<br>
        Specify Frequency: <i>${freq}</i></li>
      <li><b>Emergencies:</b><br>
        The First Aid Kit is located: <u>${edText('commitment.firstAidKit', c.firstAidKit)}</u><br>
        We have a First Aider on site: ${ed('commitment.firstAiderOnSite', yesNo(c.firstAiderOnSite))}<br>
        Our First Aid Responder is: ${edHi('commitment.responder.name', c.responder.name)}, Phone: ${edText('commitment.responder.phone', c.responder.phone)}<br>
        In the event of an evacuation our staff will follow the instruction of the Main Contractor
        <span class="hi">and assemble at the evacuation point as specified by the Main Contractor.</span></li>
      <li><b>Accident/Incident/Near Miss: Reporting/Investigation/Recording:</b><br>
        We have an Accident/Incident/Near Miss Reporting procedure and keep an Accident Register: ${yesNo(true)}<br>
        We have an Investigation system in place and designated Investigators: ${yesNo(true)}<br>
        All events and near misses will be reported to Main Contractor/Site Management immediately: ${yesNo(true)}<br>
        And supplied in writing within 24-48 hours depending on severity. ${yesNo(true)}<br>
        Safety Reviews will be communicated with Main Contractor/ Site Management: ${yesNo(true)}</li>
      <li class="page-break-before"><b>Training/Induction:</b><br>
        All persons employed/sub-contracted to Argus are trained, deemed competent or supervised: ${yesNo(true)}<br>
        All persons employed/sub-contracted to Argus are given a Site-Specific Safety Induction: ${yesNo(true)}<br>
        All persons sub-contracted to Argus have been assessed and approved: ${yesNo(true)}</li>
    </ol>
    <p class="sigline">Signed: ${sig ? pmSigs(pm) : ''}</p>
    <p>Date: ${sig ? edText('project.date', fmtDate(state.project.date)) : ''}</p>
  </div>`;
}

function scopeBlock(state) {
  let html = '';
  let open = false;
  scopeTree(scopeLines(state.project)).forEach((n, i) => {
    if (n.type === 'heading') {
      if (open) html += '</ul>';
      open = false;
      // the first line is the main heading; later ones are sub-headings
      html += `<p class="scope-head${i ? ' sub' : ''}">${edText('project.scope', n.text)}</p>`;
      return;
    }
    if (!open) html += '<ul class="scope">';
    open = true;
    const subs = n.subs.length ? `<ul class="scope-sub">${n.subs.map((s) => `<li>${edText('project.scope', s)}</li>`).join('')}</ul>` : '';
    html += `<li>${edText('project.scope', n.text)}${subs}</li>`;
  });
  if (!scopeLines(state.project).some((l) => String(l || '').trim())) html += `<p>${edText('project.scope', '')}</p>`;
  return open ? html + '</ul>' : html;
}

// The same scope as plain lines for the Emergency Response Plan table.
function scopeActivity(state) {
  return scopeTree(scopeLines(state.project))
    .map((n) =>
      n.type === 'heading'
        ? `<div class="act-head"><u>${edText('project.scope', n.text)}</u></div>`
        : `<div>• ${edText('project.scope', n.text)}</div>` + n.subs.map((s) => `<div class="act-sub">– ${edText('project.scope', s)}</div>`).join('')
    )
    .join('');
}

function scope(ctx, num) {
  return `${h(num, 'Outline of Scope of works this SSSP relates to:')}<div class="scope-wrap">${scopeBlock(ctx.state)}</div>`;
}

function hazardRegister(ctx, num) {
  const rows = Array.from({ length: 8 }, (_, i) => `<tr class="blank"><td class="n">${i + 1}</td><td></td><td></td><td></td><td></td></tr>`).join('');
  return `<div class="sec-row">${h(num, 'Site/Job Hazard & Risk Register')}<span class="side-title">Site Risk Register</span></div>
  <p class="intro"><i>Applicable only if Argus are managing the site. Else follow PCBU’s Site Risk Register. And all hazards associated with work tasks are included in the JSA’s</i></p>
  <table class="grid hazard">
    <colgroup><col style="width:3%"><col style="width:37%"><col style="width:20%"><col style="width:20%"><col style="width:20%"></colgroup>
    <tr class="th"><td></td><td>Potential hazard and/or harm</td><td>Initial risk</td><td>Controls</td><td>Residual risk</td></tr>
    <tr class="guide"><td></td><td>List the more significant hazards that will occur during your activities on site. Where possible, note the potential harm that could arise from these hazards.</td>
      <td>Evaluate the risk level without controls using the Risk Matrix.</td><td>Identify your control methods.</td><td>Re-evaluate the risk level with controls using the Risk Matrix.</td></tr>
    ${rows}
  </table>`;
}

function taskAnalysis(ctx, num) {
  const list = ctx.jsas.length
    ? `<ul class="ta-list">${ctx.jsas.map((j) => `<li>JSA – ${esc(j.title)}</li>`).join('')}</ul>`
    : '<p class="muted">No JSA selected.</p>';
  return `${h(num, 'Task Analysis (TA)')}<p>Attached to this SSSP document:</p>${list}`;
}

function emergency(ctx, num) {
  const { state, settings, pm } = ctx;
  const e = state.erp;
  const responder = state.commitment.responder;
  return `${h(num, 'Emergency Response Plan')}
  <table class="grid erp">
    <colgroup><col style="width:15%"><col style="width:20%"><col style="width:20%"><col style="width:9%"><col style="width:36%"></colgroup>
    <tr><td class="lab">Main Contractor:</td><td colspan="2">${edText('project.client', state.project.client)}</td><td class="lab">Location:</td><td>${edText('project.title', state.project.title)}</td></tr>
    <tr><td class="lab">Company:</td><td colspan="2">${esc(settings.company.shortName)}</td><td class="lab">Supervisor:</td><td>${edText('commitment.supervisor.name', state.commitment.supervisor.name)}</td></tr>
    <tr><td class="lab">Work Activity:</td><td colspan="4" class="activity">${scopeActivity(state)}</td></tr>
    <tr><td class="lab">Type of Emergency:</td><td colspan="4"><div class="hint">(e.g. fall from height while wearing harness)</div>${ed('erp.typeOfEmergency', lines(e.typeOfEmergency))}</td></tr>
    <tr><td class="lab">Rescue Method:</td><td colspan="4"><div class="hint">(please describe rescue method e.g. spotter on ground releases bleed valve and lower to ground)</div>${ed('erp.rescueMethod', lines(e.rescueMethod))}</td></tr>
    <tr><td class="lab">List any Equipment Required:</td><td colspan="4">${ed('erp.equipment', lines(e.equipment))}</td></tr>
    <tr class="th-light"><td>Involved in Rescue:</td><td>Their responsibility:</td><td colspan="2">Training Required:</td><td>Contact Number:</td></tr>
    <tr class="big"><td>First responder</td><td>Ensuring Emergency Services are called</td><td colspan="2"></td><td>${edHi('commitment.responder.phone', responder.phone)}</td></tr>
    <tr class="big"><td>First Aider.</td><td>Administer F/Aid as required.</td><td colspan="2">Workplace First Aid</td><td></td></tr>
    <tr class="big"><td>${edHi('pm.names', pm.name)}</td><td>Once notified is to notify client and/ WorkSafe as required</td><td colspan="2"></td><td>${edText('pm.phone', pm.phone)}</td></tr>
  </table>`;
}

function worksafe(ctx, num) {
  const c = ctx.state.commitment;
  return `${h(num, 'WorkSafe Notification of Particular Hazardous Work')}
  <p>Health and Safety at Work (General Risk and Workplace Management) Regulations 2016 requires notification of “particular hazardous work” to the nearest office of WorkSafe NZ prior to the activity commencing.</p>
  <p>Tick below if work activities require notification to WorkSafe NZ? &nbsp; ${ed('commitment.notifiable', `${cb(c.notifiable)} <b>Yes</b> &nbsp; ${cb(!c.notifiable)} <b>No</b>`)}</p>
  <p>Use this link to go to the WorkSafe NZ notification form: <a href="http://forms.worksafe.govt.nz/notifiable-event-notification">http://forms.worksafe.govt.nz/notifiable-event-notification</a></p>
  <p>In the box below, note the notifiable works to be undertaken:</p>
  <div class="box">${ed('notifiableWorksText', lines(ctx.state.notifiableWorksText || 'N/A'))}</div>`;
}

function hazardous(ctx, num) {
  const head = [
    'Product, substance, or material name',
    'Form – liquid (L) solid (S) gas (G)',
    'Total volume onsite',
    'UN class &amp; packing group<br><small>Sec 14 of SDS</small>',
    'HSNO approval # &amp; group standard<br><small>Sec 14-15 of SDS</small>',
    'HSNO classification',
    'Storage location onsite',
    'Special storage requirements<br><small>Sec 7 &amp; 10 of SDS</small>',
    'PPE requirements<br><small>Sec 8 of SDS</small>',
  ];
  const blank = Array.from({ length: 5 }, () => `<tr class="blank">${head.map(() => '<td></td>').join('')}</tr>`).join('');
  return `${h(num, 'Hazardous Products & Substance Inventory Register')}
  <ul class="bul">
    <li>Hazardous products and substances include glues, resins, solvents, fuels, expanders, adhesives, bonding agents, and cleaning agents etc.</li>
    <li>Complete this form for all the materials you will bring onsite.</li>
    <li>You are required to have a Safety Data Sheet (SDS) for every potentially harmful product, substance or material you bring to site. And this should be included in this SSSP</li>
  </ul>
  <table class="grid haz"><tr class="th">${head.map((t) => `<td>${t}</td>`).join('')}</tr>${blank}</table>`;
}

function toolbox(ctx, num) {
  const att = Array.from({ length: 4 }, () => '<tr class="att"><td class="shade"></td><td></td><td></td><td></td><td colspan="2"></td></tr>').join('');
  return `${h(num, 'Toolbox Talk Minutes')}
  <table class="grid tbx">
    <colgroup><col style="width:12%"><col style="width:12%"><col style="width:12%"><col style="width:12%"><col style="width:16%"><col style="width:36%"></colgroup>
    <tr><td colspan="6"><b>TOOLBOX SAFETY MEETING - MINUTES</b> <i style="margin-left:60px">(To be completed and stored with SSSP in the Site Office)</i></td></tr>
    <tr class="row"><td class="shade lbl">BRANCH:</td><td colspan="3"></td><td class="shade lbl">DATE:</td><td></td></tr>
    <tr class="row"><td class="shade lbl">CHAIR PERSON(S):</td><td colspan="5"></td></tr>
    <tr class="row"><td class="shade"></td><td class="lbl">ATTENDEE</td><td>SIGNATURE</td><td>ATTENDEE</td><td colspan="2">SIGNATURE</td></tr>
    <tr class="row"><td class="shade lbl">ATTENDEES:</td><td></td><td></td><td></td><td colspan="2"></td></tr>
    ${att}
    <tr class="row"><td class="shade lbl">APOLOGIES:</td><td colspan="5"></td></tr>
    <tr class="row shade"><td class="lbl">ITEM:</td><td colspan="3" class="lbl">DETAILS:</td><td colspan="2" class="lbl">PERSON RESPONSIBLE:</td></tr>
    <tr class="shade2"><td colspan="6"><b>A.</b> &nbsp; INTRODUCTION</td></tr>
    <tr><td colspan="4" class="intro-cell"><ul class="bul"><li>Main objectives of this meeting:
      <ul class="dash"><li>Raise any issues / concerns between the teams.</li><li>Eradicate / eliminate any issues or concerns that may exist.</li>
      <li>Provide constructive feedback to each other – positive and negative feedback; and</li><li>Encourage open and active communication between the teams.</li></ul></li></ul></td><td colspan="2"></td></tr>
  </table>
  <div class="page-break-before"></div>
  <table class="grid tbx">
    <colgroup><col style="width:64%"><col style="width:36%"></colgroup>
    <tr class="shade2"><td colspan="2"><b>B.</b> &nbsp; GENERAL DISCUSSION</td></tr>
    <tr class="tall"><td><b>Health &amp; Safety:</b></td><td></td></tr>
    <tr class="tall"><td><b>New Hazards:</b></td><td></td></tr>
    <tr class="tall"><td><b>Incident/Near Miss</b></td><td></td></tr>
  </table>`;
}

function training(ctx, num) {
  const date = ctx.state.project.date;
  // values from the technician's file, clickable in the preview (saved back to data/technicians/<id>.json)
  const T = (t, field) => `@technicians/${t.id}/${field}`;
  const exp = (t, field, d) => {
    const cls = d && date && d < date ? ' class="expired"' : '';
    return `<td${cls}>${edText(T(t, field), fmtDate(d))}</td>`;
  };
  const rows = ctx.techs
    .map((t) => {
      const ss = t.siteSafe || {};
      const mw = t.mewp || {};
      return `<tr><td class="name">${edText(T(t, 'name'), t.name)}</td><td class="c">${ed(T(t, 'siteSafe.held'), cb(!!ss.held))}</td>
      <td class="c">${edText(T(t, 'siteSafe.licenceNumber'), ss.licenceNumber || '')}</td>${exp(t, 'siteSafe.expiry', ss.expiry)}
      <td class="c">${ed(T(t, 'mewp.held'), cb(!!mw.held))}</td>${exp(t, 'mewp.expiry', mw.expiry)}</tr>`;
    })
    .join('');
  return `${h(num, 'Training & Qualification Register')}
  <table class="grid train">
    <colgroup><col style="width:30%"><col style="width:14%"><col style="width:13%"><col style="width:12%"><col style="width:19%"><col style="width:12%"></colgroup>
    <tr class="th"><td class="blue">Technician Name</td><td class="blue">Site Safe Passport / Construct Safe Tier 1</td><td class="blue">Licence Number</td><td class="blue">Expiry Date</td>
      <td class="green">MEWP - Mobile Elevated Work Platform - 3yr (23960, 23962, 23966)</td><td class="green">Expiry Date</td></tr>
    ${rows || '<tr><td colspan="6" class="muted">No technician selected.</td></tr>'}
  </table>`;
}

function plant(ctx, num) {
  return `${h(num, 'Plant Register')}<p>${esc(ctx.settings.defaults.plantRegister || 'Available on request.')}</p>`;
}

// Order and orientation follow the existing Argus SSSP (pages 1-7 portrait, rest landscape).
const SECTIONS = [
  { key: 'cover', orientation: 'portrait', render: cover },
  { key: 'approval', orientation: 'portrait', render: approval },
  { key: 'contents', orientation: 'portrait', render: contents },
  { key: 'policy', orientation: 'portrait', render: policy, title: 'Health and Safety Policy' },
  { key: 'commitment', orientation: 'portrait', render: commitment, title: 'SSSP Commitment Notice', pages: 2 },
  { key: 'scope', orientation: 'portrait', render: scope, title: 'Outline of Scope of works this SSSP relates to:' },
  { key: 'hazard', orientation: 'landscape', render: hazardRegister, title: 'Site/Job Hazard & Risk Register' },
  { key: 'ta', orientation: 'landscape', render: taskAnalysis, title: 'Task Analysis (TA)' },
  { key: 'erp', orientation: 'landscape', render: emergency, title: 'Emergency Response Plan' },
  { key: 'worksafe', orientation: 'landscape', render: worksafe, title: 'WorkSafe Notification of Particular Hazardous Work' },
  { key: 'hazardous', orientation: 'landscape', render: hazardous, title: 'Hazardous Products & Substance Inventory Register' },
  { key: 'toolbox', orientation: 'landscape', render: toolbox, title: 'Toolbox Talk Minutes', pages: 2 },
  { key: 'training', orientation: 'landscape', render: training, title: 'Training & Qualification Register' },
  { key: 'plant', orientation: 'landscape', render: plant, title: 'Plant Register' },
];

export { SECTIONS, contents };
