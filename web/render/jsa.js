// One JSA worksheet (landscape). Content comes from data/jsa/<id>.json; the
// project, area, date and the technicians' names/signatures are filled per SSSP.
import { esc, lines, cb, fmtDate, sigImg, ed, edText } from './helpers.js';
import { techFitsJsa } from './trade.js';

// Values from the JSA file are clickable in the preview: '@jsa/<id>/<field>'.
// Edits are saved back to data/jsa/<id>.json.
const jsaPath = (jsa, field) => `@jsa/${jsa.id}/${field}`;

function grid(items, labelHead, at) {
  const rows = [];
  for (let i = 0; i < items.length; i += 3) rows.push(items.slice(i, i + 3).map((it, k) => it && { ...it, n: i + k }));
  const cell = (it) =>
    it
      ? `<td class="lab">${edText(at(`${it.n}.label`), it.label)}</td><td class="c">${ed(at(`${it.n}.value=yes`), cb(it.value === 'yes'))}</td><td class="c">${ed(at(`${it.n}.value=no`), cb(it.value === 'no'))}</td>`
      : '<td class="lab"></td><td></td><td></td>';
  const head = labelHead.map((l) => `<td class="lab">${l}</td><td class="c">YES</td><td class="c">NO</td>`).join('');
  return `<table class="jgrid">
    <colgroup>${'<col style="width:23%"><col style="width:5%"><col style="width:5.33%">'.repeat(3)}</colgroup>
    <tr class="ghead">${head}</tr>
    ${rows.map((r) => `<tr>${[0, 1, 2].map((k) => cell(r[k])).join('')}</tr>`).join('')}
  </table>`;
}

function renderJsa(ctx, jsa) {
  const { state } = ctx;
  // sprinkler JSAs: sprinkler technicians; fire alarm JSAs: alarm technicians
  const techs = ctx.techs.filter((t) => techFitsJsa(t, jsa));
  const p = state.project;
  const J = (field) => jsaPath(jsa, field);
  const signDate = state.sign.jsa ? fmtDate(state.jsaSignDate || p.date) : '';
  const sigRows = techs
    .map(
      (t) => `<tr class="sigrow"><td>${edText(`@technicians/${t.id}/signName`, t.signName || t.name)}</td><td class="c">${state.sign.jsa ? ed(`@sign/technicians/${t.id}`, sigImg(t.sigUri, 'sig-sm')) : ''}</td><td class="c">${signDate ? edText('jsaSignDate', signDate) : ''}</td></tr>`
    )
    .join('');
  // Always at least 3 rows; blank rows only top up a short list so they
  // don't push the table onto an extra page.
  const blanks = Array.from({ length: Math.max(0, 3 - techs.length) }, () => '<tr class="sigrow"><td></td><td></td><td></td></tr>').join('');

  return `
  <div class="jsa">
    <table class="jt">
      <colgroup><col style="width:22%"><col style="width:36%"><col style="width:22%"><col style="width:20%"></colgroup>
      <tr class="bar"><td>TASK:</td><td>PROJECT / SITE:</td><td>WORKPLACE / AREA</td><td>DATE:</td></tr>
      <tr class="val"><td class="it">${edText(J('task'), jsa.task)}</td><td class="it">${edText('project.title', p.title)}</td><td class="it">${edText('project.area', p.area)}</td><td class="it">${edText('project.date', fmtDate(p.date))}</td></tr>
      <tr class="sp"><td colspan="4"></td></tr>
      <tr class="val"><td><b>Title of person(s) conducting the task(s):</b></td><td class="it c">${edText(J('personTitle'), jsa.personTitle)}</td><td><b>Task Analysis completed by:</b></td><td class="it c"><b>${edText(J('completedBy'), jsa.completedBy)}</b></td></tr>
      <tr class="bar"><td colspan="4">SPECIFIC COMMENTS / INSTRUCTIONS:</td></tr>
      <tr class="val"><td colspan="4">${ed(J('comments'), lines(jsa.comments))}</td></tr>
      <tr class="bar"><td colspan="4" class="c">TYPE OF PERMIT(S) / LICENCE(S) REQUIRED:</td></tr>
    </table>
    ${grid(jsa.permits || [], ['Permit(s) / Licence(s):', 'Permit(s) / Licence(s):', 'Additional Permit(s) / Licence(s):'], (f) => J('permits.' + f))}
    <table class="jt"><tr class="bar"><td class="c">PPE REQUIREMENTS:</td></tr></table>
    ${grid(jsa.ppe || [], ['PPE', 'PPE', 'PPE'], (f) => J('ppe.' + f))}
    <div class="ppe-notes">
      <p>(The above are inclusions to the standard site PPE requirements, ensure prior to the commencement of operations this area is reviewed by all personnel for any inclusions to the required PPE for the job).</p>
      <p><b><u>Please specify details of PPE requirements and extra considerations prior to starting the task:</u></b></p>
      ${(jsa.ppeNotes || []).length ? `<ul>${jsa.ppeNotes.map((n) => `<li>${edText(J('ppeNotes'), n)}</li>`).join('')}</ul>` : `<p>${ed(J('ppeNotes'), '')}</p>`}
    </div>

    <div class="page-break-before"></div>
    <table class="jt steps">
      <colgroup><col style="width:4%"><col style="width:22%"><col style="width:6%"><col style="width:22%"><col style="width:36%"><col style="width:10%"></colgroup>
      <thead>
        <tr class="bar c"><td colspan="3">SEQUENCE OF BASIC STEPS</td><td>POTENTIAL SIGNIFICANT HAZARDS</td><td colspan="2">HAZARD CONTROL METHOD</td></tr>
        <tr class="ghead c"><td>Step No.</td><td>List the steps required to perform that task in the sequence they are carried out.</td><td>Significant hazard</td>
          <td>List the potential / risk hazards beside each step that could cause injury / damage when the task step is performed.</td>
          <td>List the control methods required to ELIMINATE, ISOLATE or MINIMISE each SIGNIFICANT hazard</td><td>Responsibility</td></tr>
      </thead>
      ${(jsa.steps || [])
        .map(
          (s, i) => `<tr class="step"><td class="c it">${i + 1}</td><td class="it">${ed(J(`steps.${i}.step`), lines(s.step))}</td><td class="c">${ed(J(`steps.${i}.significant`), cb(s.significant))}</td>
          <td class="it">${ed(J(`steps.${i}.hazards`), lines(s.hazards))}</td><td class="it small">${ed(J(`steps.${i}.controls`), lines(s.controls))}</td><td class="c it">${edText(J(`steps.${i}.responsibility`), s.responsibility)}</td></tr>`
        )
        .join('')}
    </table>
    <p class="addl"><i>Additional steps, photos and other supporting material may be added to further enhance this document as required. Use the back of this form if there are additional points or comments to be added.</i></p>
    <table class="jt sigs">
      <colgroup><col style="width:34%"><col style="width:33%"><col style="width:33%"></colgroup>
      <thead>
        <tr class="bar c"><td colspan="3">SIGNED BY THOSE PERFORMING THE TASKS</td></tr>
        <tr class="ghead c"><td>Name:</td><td>Signature:</td><td>Date:</td></tr>
      </thead>
      ${sigRows}${blanks}
    </table>
  </div>`;
}

export { renderJsa, jsaPath };
