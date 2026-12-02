// The report as a real PDF file: GET /api/cases/:id/report.pdf (the patient) and
// GET /api/cases/shared/:token/pdf (whoever the patient shared the link with).
(async () => {
  const ROOT = process.cwd();
  const jwt = require(ROOT + '/node_modules/jsonwebtoken');
  const { PrismaClient } = require(ROOT + '/node_modules/@prisma/client');
  const { buildReportPdf, pdfFileName } = require(ROOT + '/server/lib/reportPdf');
  const prisma = new PrismaClient();
  const B = 'http://localhost:5500/api';
  const S = 't';

  let pass = 0, fail = 0;
  const check = (n, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
  };
  const step = (t) => console.log(`\n--- ${t} ---`);
  const get = async (p, token) => {
    const r = await fetch(B + p, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, type: r.headers.get('content-type') || '', disp: r.headers.get('content-disposition') || '', buf };
  };

  const stamp = Date.now();
  const made = { patients: [], cases: [] };
  const report = {
    summary: 'The diagnosis and stage are supported by the reports. The plan fits.',
    reportsReviewed: ['Biopsy', 'PET-CT'], doctorQuestions: ['Should we test for BRCA?', 'When is the next scan?'],
    header: { diagnosis: 'Invasive ductal carcinoma', stage: 'Stage IIB', currentTreatment: 'AC-T' },
    secondOpinion: { treatmentReview: 'Reasonable.', alternatives: 'Surgery first is an option.' },
    recommendations: ['Continue'],
  };

  try {
    step('the builder (no server needed)');
    const pdf = await buildReportPdf({ caseNo: 'DBL-SO-1', service: 'so', patientName: 'राम Test', reportData: report, doctor: 'Dr X', deliveredAt: new Date() });
    check('builds a PDF', pdf.slice(0, 5).toString(), '%PDF-');
    const plain = await buildReportPdf({ caseNo: 'DBL-SO-2', service: 'cmd', patientName: 'Old', opinion: 'A plain-text opinion.', question: 'Is this right?' });
    check('an older plain-text opinion still builds', plain.slice(0, 5).toString(), '%PDF-');
    check('file name', pdfFileName({ caseNo: 'DBL-SO-24791', service: 'so' }), 'DBL-SO-24791-Cancer-Second-Opinion-report.pdf');
    check('file name, short format', pdfFileName({ caseNo: 'DBL-CMD-1', service: 'cmd' }), 'DBL-CMD-1-Clear-My-Doubt-report.pdf');

    step('setup');
    const uhid = `PDF${String(stamp).slice(-7)}`;
    const other = `PDO${String(stamp).slice(-7)}`;
    await prisma.patient.create({ data: { name: 'PDF Test Patient', uhid } });
    await prisma.patient.create({ data: { name: 'PDF Other Patient', uhid: other } });
    made.patients.push(uhid, other);
    const done = await prisma.secondOpinion.create({ data: { patientName: 'PDF Test Patient', patientUhid: uhid, caseNo: `DBL-SO-T${String(stamp).slice(-5)}`, service: 'so', status: 'Delivered', deliveredAt: new Date(), expert: 'Dr PDF', reportData: JSON.stringify(report), doctorOpinion: 'x' } });
    const open = await prisma.secondOpinion.create({ data: { patientName: 'PDF Test Patient', patientUhid: uhid, caseNo: `DBL-SO-U${String(stamp).slice(-5)}`, service: 'so', status: 'Under Review' } });
    made.cases.push(done.id, open.id);
    const pTok = jwt.sign({ id: 1, uhid, name: 'PDF Test Patient', role: 'patient' }, S, { expiresIn: '1h' });
    const oTok = jwt.sign({ id: 2, uhid: other, name: 'PDF Other Patient', role: 'patient' }, S, { expiresIn: '1h' });

    step('patient download');
    const mine = await get(`/cases/${done.id}/report.pdf`, pTok);
    check('200', mine.status, 200);
    check('served as a PDF', mine.type.startsWith('application/pdf'), true);
    check('as a download with the case number in the name', mine.disp.includes(`attachment; filename="${done.caseNo}-Cancer-Second-Opinion-report.pdf"`), true);
    check('the body is a PDF', mine.buf.slice(0, 5).toString(), '%PDF-');
    check('signed out -> 401', (await get(`/cases/${done.id}/report.pdf`)).status, 401);
    check("another patient's case -> 404", (await get(`/cases/${done.id}/report.pdf`, oTok)).status, 404);
    check('not released yet -> 409', (await get(`/cases/${open.id}/report.pdf`, pTok)).status, 409);

    step('shared link download');
    const sh = await fetch(`${B}/cases/${done.id}/share`, { method: 'POST', headers: { Authorization: 'Bearer ' + pTok } }).then((r) => r.json());
    const token = sh.path.split('/').pop();
    const shared = await get(`/cases/shared/${token}/pdf`);
    check('shared PDF, no sign-in', shared.status, 200);
    check('  is a PDF', shared.buf.slice(0, 5).toString(), '%PDF-');
    check('a broken link -> 410', (await get('/cases/shared/not-a-token/pdf')).status, 410);
    const wrongKind = jwt.sign({ kind: 'something-else', caseId: done.id }, S, { expiresIn: '1h' });
    check('a token of another kind -> 404', (await get(`/cases/shared/${wrongKind}/pdf`)).status, 404);
    const unreleased = jwt.sign({ kind: 'report-share', caseId: open.id }, S, { expiresIn: '1h' });
    check('a link to an unreleased case -> 404', (await get(`/cases/shared/${unreleased}/pdf`)).status, 404);
  } catch (e) {
    fail++; console.log('FAIL  threw:', e.message);
  } finally {
    await prisma.secondOpinion.deleteMany({ where: { id: { in: made.cases } } });
    await prisma.patient.deleteMany({ where: { uhid: { in: made.patients } } });
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
