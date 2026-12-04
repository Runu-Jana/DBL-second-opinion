// The self-serve patient journey: mobile OTP sign-in -> 4-step case form -> submit -> (payment is in
// razorpay.test.js) -> counsellor checks / asks for a document -> the 6-step tracker the patient sees.
(async () => {
  const ROOT = process.cwd();
  const jwt = require(ROOT + '/node_modules/jsonwebtoken');
  const { PrismaClient } = require(ROOT + '/node_modules/@prisma/client');
  const { progress } = require(ROOT + '/server/lib/caseProgress');
  const { addWorkingDays } = require(ROOT + '/server/lib/services');
  const prisma = new PrismaClient();
  const B = 'http://localhost:5500/api';

  let pass = 0, fail = 0;
  const check = (n, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
  };
  const step = (t) => console.log(`\n--- ${t} ---`);
  const call = async (m, p, token, body) => {
    const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const upload = async (token, id, docType, name = 'biopsy.pdf') => {
    const fd = new FormData();
    fd.append('docType', docType);
    fd.append('reports', new Blob([Buffer.alloc(1024, 1)], { type: 'application/pdf' }), name);
    const r = await fetch(`${B}/cases/${id}/files`, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const stamp = Date.now();
  const last10 = '9' + String(stamp).slice(-9);
  const phone = '91' + last10;
  const made = { patients: [], cases: [] };

  try {
    // ---------- progress helper (no server needed) ----------
    step('tracker mapping');
    const now = new Date('2026-11-25T10:00:00Z');
    check('draft', progress({ status: 'Draft' }, now).state, 'draft');
    check('unpaid', progress({ status: 'Awaiting Payment' }, now).chip, 'Payment pending');
    check('paid -> step 1 done', progress({ status: 'Awaiting Review', paidAt: now }, now).stepsDone, 1);
    check('checked -> 2 done', progress({ status: 'Awaiting Review', paidAt: now, checkedAt: now }, now).stepsDone, 2);
    check('doctor assigned -> writing is current', progress({ status: 'Under Review', expert: 'Dr A' }, now).currentStep, 3);
    check('pending approval -> final check current', progress({ status: 'Pending Approval', expert: 'Dr A' }, now).currentStep, 4);
    check('delivered -> all 6 done', progress({ status: 'Delivered' }, now).stepsDone, 6);
    check('delivered chip', progress({ status: 'Delivered' }, now).chip, 'Report ready');
    check('past due -> Running late', progress({ status: 'Under Review', dueAt: new Date('2026-11-20') }, now).chip, 'Running late');
    check('action needed wins over late', progress({ status: 'Under Review', dueAt: new Date('2026-11-20'), actionNeeded: 'PET-CT' }, now).chip, 'Action needed');
    check('on track', progress({ status: 'Under Review', dueAt: new Date('2026-12-20') }, now).chip, 'On track');
    check('5 working days from Fri skips the weekend', addWorkingDays(new Date('2026-11-27T10:00:00'), 5).getDay(), 5);
    check('  ... lands on the next Friday', addWorkingDays(new Date('2026-11-27T10:00:00'), 5).getDate(), 4);

    // ---------- 1. OTP sign-in with just a phone ----------
    step('1. mobile sign-in, no name');
    const chan = await call('GET', '/contact/otp/channel');
    const emailTarget = chan.body.target === 'email';
    const send = await call('POST', '/contact/otp/send', null, { purpose: 'login', phone: last10, ...(emailTarget ? { email: `ss${stamp}@example.com` } : {}) });
    check('code sent without a name', send.status, 200);
    check('  dev code returned', /^\d{6}$/.test(send.body.devCode || ''), true);
    const noName = await call('POST', '/contact/otp/send', null, { phone: '9' + String(stamp + 1).slice(-9), ...(emailTarget ? { email: 'x@example.com' } : {}) });
    check('the lead pop-up still requires a name', noName.status, 400);
    const bad = await call('POST', '/contact/otp/verify', null, { phone: last10, code: '000000' === send.body.devCode ? '111111' : '000000' });
    check('wrong code refused', bad.status, 401);
    const ver = await call('POST', '/contact/otp/verify', null, { phone: last10, code: send.body.devCode });
    check('right code signs in', ver.status, 200);
    const pTok = ver.body.token;
    const uhid = ver.body.uhid;
    made.patients.push(uhid);
    check('  placeholder name until the form asks', /^Patient \d{4}$/.test(ver.body.name), true);

    step('1b. an old patient typed as "+91 98xxx xxxxx" is found by mobile sign-in');
    const oldLast10 = '8' + String(stamp).slice(-9);
    const old = await prisma.patient.create({ data: { name: `Old Patient ${stamp}`, uhid: `DBL${String(stamp).slice(-6)}`, phone: `+91 ${oldLast10.slice(0, 5)} ${oldLast10.slice(5)}`, status: 'Under Treatment' } });
    made.patients.push(old.uhid);
    const s2 = await call('POST', '/contact/otp/send', null, { purpose: 'login', phone: oldLast10, ...(emailTarget ? { email: `old${stamp}@example.com` } : {}) });
    const v2 = await call('POST', '/contact/otp/verify', null, { phone: oldLast10, code: s2.body.devCode });
    check('same uhid as the old record', v2.body.uhid, old.uhid);
    check('  keeps the real name', v2.body.name, old.name);

    // ---------- 2. four-step case form ----------
    step('2. case form');
    const cat = await call('GET', '/cases/catalog');
    check('catalog: Second Opinion ₹7,999 visible', cat.body.find((s) => s.key === 'so').price, 7999);
    check('  Clear My Doubt built but hidden', cat.body.find((s) => s.key === 'cmd').visible, false);
    const anon = await call('POST', '/cases', null, { service: 'so' });
    check('starting a case needs sign-in', anon.status, 401);
    const open = await call('POST', '/cases', pTok, { service: 'so' });
    check('draft created', open.status, 201);
    const id = open.body.id;
    made.cases.push(id);
    check('  case number', /^DBL-SO-\d+$/.test(open.body.caseNo), true);
    check('  status Draft', open.body.status, 'Draft');
    const again = await call('POST', '/cases', pTok, { service: 'so' });
    check('starting again resumes the same draft', again.body.id, id);

    const s1bad = await call('PATCH', `/cases/${id}`, pTok, { step: 1, name: 'A', age: 200 });
    check('step 1 errors: name, age, sex, cancer', Object.keys(s1bad.body.errors).sort(), ['age', 'cancer', 'name', 'sex']);
    const s1 = await call('PATCH', `/cases/${id}`, pTok, { step: 1, name: `Meera Self ${stamp}`, age: 58, sex: 'Female', cancerType: 'Breast', stage: 'Stage 2', hospital: 'City Hospital', treatment: 'surgery then chemo' });
    check('step 1 saves clean', s1.body.errors, {});
    const pRow = await prisma.patient.findUnique({ where: { uhid } });
    check('  account name replaces the placeholder', pRow.name, `Meera Self ${stamp}`);

    const s2bad = await call('PATCH', `/cases/${id}`, pTok, { step: 2 });
    check('step 2 needs a report', Object.keys(s2bad.body.errors), ['files']);
    const up = await upload(pTok, id, 'biopsy');
    check('file uploads into the case', up.status, 201);
    check('  typed as biopsy', up.body.files[0].docType, 'biopsy');
    const draftFile = await prisma.report.findFirst({ where: { caseId: id } });
    check('  held as Draft until paid', draftFile.status, 'Draft');
    const up2 = await upload(pTok, id, 'scan', 'ct.pdf');
    const del = await call('DELETE', `/cases/${id}/files/${up2.body.files[1].id}`, pTok);
    check('a file can be removed before payment', del.body.files.length, 1);

    const s3bad = await call('PATCH', `/cases/${id}`, pTok, { step: 3, question: 'too short' });
    check('step 3 needs 20+ characters', Object.keys(s3bad.body.errors), ['question']);
    await call('PATCH', `/cases/${id}`, pTok, { step: 3, question: 'Is chemotherapy needed after surgery for this stage?' });

    const early = await call('POST', `/cases/${id}/submit`, pTok);
    check('submit without consent is refused', early.status, 400);
    check('  and says why', Object.keys(early.body.errors), ['consent']);
    await call('PATCH', `/cases/${id}`, pTok, { consent: true });
    const sub = await call('POST', `/cases/${id}/submit`, pTok);
    check('submit -> Awaiting Payment', sub.body.status, 'Awaiting Payment');

    step('3. unpaid cases stay off the staff desks');
    const cns = jwt.sign({ id: 902, name: `Cns SS ${stamp}`, role: 'counsellor', jobRole: 'Counsellor' }, 't', { expiresIn: '1d' });
    const folders = await call('GET', `/counsellor/folders?q=${uhid}`, cns);
    const folder = folders.body.find((f) => f.uhid === uhid);
    check('counsellor sees no documents yet', folder ? folder.documents : 0, 0);
    check('  and no case', folder ? folder.caseStatus : null, null);

    step('4. someone else cannot read this case');
    const other = jwt.sign({ id: old.id, uhid: old.uhid, name: old.name, role: 'patient' }, 't', { expiresIn: '1d' });
    check('another patient gets 404', (await call('GET', `/cases/${id}`, other)).status, 404);

    step('5. after payment: counsellor check, request, patient reply');
    await prisma.secondOpinion.update({ where: { id }, data: { status: 'Awaiting Review', paidAt: new Date(), dueAt: addWorkingDays(new Date(), 5) } });
    await prisma.report.updateMany({ where: { caseId: id }, data: { status: 'Pending Review' } });
    const editPaid = await call('PATCH', `/cases/${id}`, pTok, { name: 'Changed' });
    check('paid case cannot be edited', editPaid.status, 409);
    const pid = pRow.id;
    const reqd = await call('POST', `/counsellor/folders/${pid}/request`, cns, { text: 'Please upload the full PET-CT report (all pages).' });
    check('counsellor asks for a document', reqd.status, 200);
    let mine = await call('GET', `/cases/${id}`, pTok);
    check('patient sees Action needed', mine.body.progress.chip, 'Action needed');
    check('  with the request text', mine.body.actionNeeded, 'Please upload the full PET-CT report (all pages).');
    const msgs = await call('GET', `/cases/${id}/messages`, pTok);
    check('  the request is in the case messages', msgs.body.some((m) => m.who === 'them' && /PET-CT/.test(m.text)), true);
    await upload(pTok, id, 'scan', 'petct-full.pdf');
    mine = await call('GET', `/cases/${id}`, pTok);
    check('uploading clears Action needed', mine.body.actionNeeded, null);
    check('  back On track', mine.body.progress.chip, 'On track');
    const chk = await call('POST', `/counsellor/folders/${pid}/checked`, cns);
    check('counsellor marks reports checked', chk.status, 200);
    mine = await call('GET', `/cases/${id}`, pTok);
    check('tracker: 2 of 6 done', mine.body.progress.stepsDone, 2);
    const sent = await call('POST', `/cases/${id}/messages`, pTok, { text: 'Thank you, uploaded now.' });
    check('patient messages the case', sent.status, 201);
    const cmsgs = await call('GET', `/counsellor/folders/${pid}/messages`, cns);
    check('counsellor reads it', cmsgs.body.some((m) => m.body === 'Thank you, uploaded now.' && m.caseId === id), true);
    const list = await call('GET', '/cases', pTok);
    check('My Cases lists it with its 2 files', list.body.cases.find((c) => c.id === id).fileCount, 2);
  } catch (e) {
    fail++; console.log('FAIL  threw:', e.message);
  } finally {
    await prisma.report.deleteMany({ where: { caseId: { in: made.cases } } });
    await prisma.message.deleteMany({ where: { patientUhid: { in: made.patients } } });
    await prisma.notification.deleteMany({ where: { recipient: { in: made.patients } } });
    await prisma.secondOpinion.deleteMany({ where: { id: { in: made.cases } } });
    await prisma.patient.deleteMany({ where: { uhid: { in: made.patients } } });
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
