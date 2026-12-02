// The delivered report as a real PDF file, built on the server with pdfkit (no browser needed).
//
// It follows the same layout as the on-screen report (client/src/components/OpinionReport.jsx):
//
//   Second Opinion        Summary · Reports reviewed · Diagnosis and stage · Your treatment plan ·
//                         Options to discuss · Questions for your treating doctor
//   Treatment Plan Review Summary · Your plan · Points to clarify
//   Clear My Doubt        Your question · Answer · What to ask your doctor
//
// then the reviewing specialist's card and the disclaimer. Empty sections are left out, exactly as
// in read mode on screen. If you change the sections there, change them here too.
//
// Fonts: the built-in Helvetica, which covers English and the usual Western punctuation. Characters
// it cannot draw (Indic scripts, some maths signs) are swapped for a plain equivalent or dropped,
// so the file never shows boxes. Reports are written in English, so this is enough for now.
const PDFDocument = require('pdfkit');
const { normalise } = require('./reportComposer');

const TEAL = '#0b7d70';
const TEAL_BG = '#e7f6f4';
const INK = '#0f1b2d';
const MUTED = '#6b7891';
const LINE = '#dfe6ee';
const SERVICE_NAME = { so: 'Cancer Second Opinion', tpr: 'Treatment Plan Review', cmd: 'Clear My Doubt' };
const DISCLAIMER = 'This opinion is based on the reports shared with us. The treating doctor stays in charge of treatment. Not an emergency service: in an emergency, go to the nearest hospital.';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmtDate = (d) => { const x = d ? new Date(d) : new Date(); return `${x.getDate()} ${MONTHS[x.getMonth()]} ${x.getFullYear()}`; };

// Helvetica speaks WinAnsi. Map the common extras, drop the rest.
const SWAP = { '≥': '>=', '≤': '<=', '→': '->', '←': '<-', '≈': '~', '≠': '!=', '−': '-', '‐': '-', '‑': '-', '₹': 'Rs ', '✓': '-', '★': '*', ' ': ' ', '​': '' };
const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
const clean = (v) => String(v == null ? '' : v)
  .replace(/\r\n?/g, '\n')
  .replace(/[^\n\x20-\x7e\xa0-\xff]/g, (ch) => (ch in SWAP ? SWAP[ch] : WINANSI_EXTRA.has(ch) ? ch : ''))
  .trim();
const has = (v) => clean(v).length > 0;

// Build the PDF. `r` is the report view the patient page gets (routes/cases.js reportView) plus
// `files`, the names of the reports on the case. Resolves to a Buffer.
function buildReportPdf(r) {
  const d = normalise(r.reportData || { summary: r.opinion || '', reportsReviewed: r.files || [] });
  if (!d.reportsReviewed.some(has) && Array.isArray(r.files)) d.reportsReviewed = r.files;
  const header = d.header;
  const so = d.secondOpinion;
  const service = SERVICE_NAME[r.service] ? r.service : 'so';

  const doc = new PDFDocument({
    size: 'A4', margins: { top: 56, bottom: 64, left: 56, right: 56 }, bufferPages: true,
    info: { Title: `${SERVICE_NAME[service]} report - ${clean(r.patientName) || 'Patient'}`, Author: 'DBL International', Subject: clean(r.caseNo) },
  });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensure = (h) => { if (doc.y + h > bottom()) doc.addPage(); };

  // ---- pieces ----
  const para = (text, { size = 10.5, color = INK, indent = 0, gap = 8, font = 'Helvetica' } = {}) => {
    const t = clean(text); if (!t) return;
    doc.font(font).fontSize(size);
    ensure(Math.min(doc.heightOfString(t, { width: W - indent }), 60));
    doc.fillColor(color).text(t, L + indent, doc.y, { width: W - indent, lineGap: 2.5 });
    doc.moveDown(gap / 12);
  };
  const label = (text) => {
    if (!text) return;
    doc.font('Helvetica-Bold').fontSize(9.5);
    ensure(40);
    doc.fillColor(MUTED).text(clean(text).toUpperCase(), L, doc.y, { width: W, characterSpacing: 0.6 });
    doc.moveDown(0.25);
  };
  const list = (items, numbered = false) => {
    const rows = items.map(clean).filter(Boolean);
    rows.forEach((t, i) => {
      doc.font('Helvetica').fontSize(10.5);
      const h = doc.heightOfString(t, { width: W - 22, lineGap: 2.5 });
      ensure(Math.min(h, 40));
      const y = doc.y;
      if (numbered) doc.font('Helvetica-Bold').fillColor(TEAL).text(`${i + 1}.`, L, y, { width: 18 });
      else doc.circle(L + 5, y + 6, 2.2).fill(TEAL);
      doc.font('Helvetica').fillColor(INK).text(t, L + 22, y, { width: W - 22, lineGap: 2.5 });
      doc.moveDown(0.35);
    });
    if (rows.length) doc.moveDown(0.3);
  };
  const facts = (rows) => {
    const shown = rows.filter(([, v]) => has(v));
    if (!shown.length) return;
    const colW = W / Math.min(shown.length, 3);
    for (let i = 0; i < shown.length; i += 3) {
      const row = shown.slice(i, i + 3);
      doc.font('Helvetica-Bold').fontSize(10.5);
      const h = Math.max(...row.map(([, v]) => doc.heightOfString(clean(v), { width: colW - 22 }))) + 30;
      ensure(h + 6);
      const y = doc.y;
      doc.roundedRect(L, y, W, h, 6).fill(TEAL_BG);
      row.forEach(([k, v], j) => {
        const x = L + 11 + j * colW;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text(clean(k).toUpperCase(), x, y + 9, { width: colW - 22, characterSpacing: 0.5 });
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(clean(v), x, y + 22, { width: colW - 22 });
      });
      doc.x = L; doc.y = y + h + 8;
    }
  };
  // A numbered section heading. Kept with at least a few lines of its body.
  const section = (n, title, show, body) => {
    if (!show) return;
    ensure(80);
    doc.moveDown(0.6);
    const y = doc.y;
    doc.moveTo(L, y).lineTo(L + W, y).lineWidth(0.7).strokeColor(LINE).stroke();
    const top = y + 12;
    doc.circle(L + 11, top + 9, 11).fill(TEAL_BG);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(TEAL).text(String(n), L, top + 4, { width: 22, align: 'center' });
    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK).text(clean(title), L + 32, top + 1.5, { width: W - 32 });
    doc.x = L; doc.y = top + 30;
    body();
  };

  // ---- heading ----
  const shieldY = doc.y;
  doc.save().translate(L, shieldY).scale(0.95)
    .path('M16 3 26.5 6.2V13.8C26.5 21.2 21.9 26.2 16 29 10.1 26.2 5.5 21.2 5.5 13.8V6.2Z').fill(TEAL)
    .rect(14.3, 9.6, 3.4, 11).fill('#ffffff').rect(10.5, 13.4, 11, 3.4).fill('#ffffff').restore();
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text('DBL International', L + 38, shieldY + 4);
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text('Clinical Oncology Pharmacy & Cancer Second Opinion Centre', L + 38, doc.y + 1);
  doc.x = L; doc.y = shieldY + 46;
  doc.font('Helvetica-Bold').fontSize(9).fillColor(TEAL).text(`${SERVICE_NAME[service]} report`.toUpperCase(), L, doc.y, { characterSpacing: 1.2 });
  doc.moveDown(0.3);
  doc.font('Helvetica-Bold').fontSize(22).fillColor(INK).text(clean(r.patientName) || 'Patient', L, doc.y, { width: W });
  doc.moveDown(0.2);
  const ageSex = [r.patientAge ? `${r.patientAge} yrs` : '', r.patientSex].filter(Boolean).join(' · ');
  doc.font('Helvetica').fontSize(10).fillColor(MUTED)
    .text(clean([ageSex, `Released ${fmtDate(r.deliveredAt)}`, r.caseNo].filter(Boolean).join('  ·  ')), L, doc.y, { width: W });
  doc.moveDown(0.6);

  // ---- body ----
  const summary = has(d.summary) ? d.summary : so.overallOpinion;
  const answers = d.answers.filter((a) => has(a.answer));
  const recs = d.recommendations.filter(has);
  const qs = d.doctorQuestions.filter(has);
  const reviewed = d.reportsReviewed.filter(has);
  const asked = has(r.question) ? r.question : (answers[0] && answers[0].question) || '';
  const youAsked = () => {
    if (!answers.length) return;
    label('You asked');
    answers.forEach((a) => {
      para(a.question, { font: 'Helvetica-Bold', gap: 3 });
      para(a.answer, { color: '#33415a' });
    });
  };

  if (service === 'cmd') {
    section(1, 'Your question', has(asked), () => para(asked, { font: 'Helvetica-Oblique', color: '#33415a' }));
    section(2, 'Answer', has(summary) || answers.length > 0, () => { para(summary); answers.forEach((a) => para(a.answer)); });
    section(3, 'What to ask your doctor', qs.length > 0, () => list(qs, true));
  } else if (service === 'tpr') {
    section(1, 'Summary', has(summary) || answers.length > 0, () => { para(summary); youAsked(); });
    section(2, 'Your plan', has(header.currentTreatment) || has(so.treatmentReview) || recs.length > 0, () => {
      facts([['Treatment advised', header.currentTreatment]]); para(so.treatmentReview); list(recs);
    });
    section(3, 'Points to clarify', qs.length > 0, () => list(qs, true));
  } else {
    section(1, 'Summary', has(summary) || answers.length > 0, () => { para(summary); youAsked(); });
    section(2, 'Reports reviewed', reviewed.length > 0, () => list(reviewed));
    section(3, 'Diagnosis and stage', [header.diagnosis, header.cancerType, header.stage, so.diagnosisReview, so.investigationsReview].some(has), () => {
      facts([['Diagnosis', header.diagnosis], ['Cancer type', header.cancerType], ['Stage', header.stage]]);
      para(so.diagnosisReview);
      if (has(so.investigationsReview)) { label('What the reports show'); para(so.investigationsReview); }
    });
    section(4, 'Your treatment plan', has(header.currentTreatment) || has(so.treatmentReview) || recs.length > 0, () => {
      facts([['Treatment advised', header.currentTreatment]]);
      para(so.treatmentReview);
      if (recs.length) { label('Recommendations'); list(recs); }
    });
    section(5, 'Options to discuss', has(so.alternatives) || has(so.additionalTests), () => {
      if (has(so.alternatives)) { label('Other options'); para(so.alternatives); }
      if (has(so.additionalTests)) { label('Tests worth discussing'); para(so.additionalTests); }
    });
    section(6, 'Questions for your treating doctor', qs.length > 0, () => list(qs, true));
  }

  // ---- signature and disclaimer ----
  ensure(110);
  doc.moveDown(0.8);
  const sy = doc.y;
  doc.roundedRect(L, sy, W, 62, 8).lineWidth(0.8).strokeColor(LINE).stroke();
  doc.circle(L + 30, sy + 31, 17).fill(TEAL_BG);
  doc.circle(L + 30, sy + 26, 5).lineWidth(1.4).strokeColor(TEAL).stroke();
  doc.path(`M${L + 21} ${sy + 41} C ${L + 23} ${sy + 34}, ${L + 37} ${sy + 34}, ${L + 39} ${sy + 41}`).lineWidth(1.4).strokeColor(TEAL).stroke();
  doc.font('Helvetica-Bold').fontSize(11.5).fillColor(INK).text(clean(r.doctor) || 'DBL specialist', L + 58, sy + 12, { width: W - 70 });
  doc.font('Helvetica').fontSize(9.5).fillColor('#33415a').text('Reviewing specialist, DBL International', L + 58, doc.y + 1, { width: W - 70 });
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text('Checked and released by DBL', L + 58, doc.y + 1, { width: W - 70 });
  doc.x = L; doc.y = sy + 76;
  doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(DISCLAIMER, L, doc.y, { width: W, lineGap: 2 });

  // ---- footer on every page ----
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    const fy = doc.page.height - 40;
    doc.page.margins.bottom = 0; // let the footer sit in the margin without adding a page
    doc.font('Helvetica').fontSize(8).fillColor(MUTED)
      .text(clean(`DBL International  ·  ${r.caseNo || ''}  ·  Confidential medical report`), L, fy, { width: W - 60, lineBreak: false })
      .text(`Page ${i + 1} of ${range.count}`, L + W - 60, fy, { width: 60, align: 'right', lineBreak: false });
  }
  doc.end();
  return done;
}

// A safe download name: DBL-SO-24791-Second-Opinion-report.pdf
const pdfFileName = (r) => `${String(r.caseNo || `DBL-${r.id || ''}`).replace(/[^A-Za-z0-9-]/g, '')}-${(SERVICE_NAME[r.service] || SERVICE_NAME.so).replace(/[^A-Za-z]+/g, '-')}-report.pdf`;

module.exports = { buildReportPdf, pdfFileName };
