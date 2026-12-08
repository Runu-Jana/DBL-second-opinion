// The self-serve patient journey (client flow, 2026-12): mobile OTP sign-in -> short form -> payment
// -> Details Needed -> 4-step full details -> sent (due date set) -> counsellor checks / asks for a
// document -> the 6-step tracker the patient sees. Razorpay itself is in razorpay.test.js.
(async () => {
  const ROOT = process.cwd();
  const jwt = require(ROOT + '/node_modules/jsonwebtoken');
  const { PrismaClient } = require(ROOT + '/node_modules/@prisma/client');
  const { progress } = require(ROOT + '/server/lib/caseProgress');
  const { addWorkingDays } = require(ROOT + '/server/lib/services');
  const { markPaid } = require(ROOT + '/server/routes/payments');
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
    check('paid, details not sent -> Details needed', progress({ status: 'Details Needed', paidAt: now }, now).chip, 'Details needed');
    check('  payment counts as step 1', progress({ status: 'Details Needed', paidAt: now }, now).stepsDone, 1);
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
    if (emailTarget) {
      // Codes go by email: with no email on the account, a typed email must not open it.
      const s0 = await call('POST', '/contact/otp/send', null, { purpose: 'login', phone: oldLast10, email: `intruder${stamp}@example.com` });
      check('no email on file: a typed email is refused', s0.status, 409);
      await prisma.patient.update({ where: { id: old.id }, data: { email: `old${stamp}@example.com` } });
    }
    const s2 = await call('POST', '/contact/otp/send', null, { purpose: 'login', phone: oldLast10, ...(emailTarget ? { email: `old${stamp}@example.com` } : {}) });
    const v2 = await call('POST', '/contact/otp/verify', null, { phone: oldLast10, code: s2.body.devCode });
    check('same uhid as the old record', v2.body.uhid, old.uhid);
    check('  keeps the real name', v2.body.name, old.name);

    step('1c. a registered number gets its code at the email on file, not a typed one');
    const ownLast10 = '7' + String(stamp).slice(-9);
    const owner = await prisma.patient.create({ data: { name: `Owner ${stamp}`, uhid: `OWN${String(stamp).slice(-6)}`, phone: '91' + ownLast10, email: `owner${stamp}@example.com`, status: 'New Patient' } });
    made.patients.push(owner.uhid);
    if (emailTarget) {
      const steal = await call('POST', '/contact/otp/send', null, { purpose: 'login', phone: ownLast10, email: `attacker${stamp}@example.com` });
      check('code goes to the owner, shown masked', steal.body.sentTo, `ow${'*'.repeat(`owner${stamp}`.length - 2)}@example.com`);
      const same = await call('POST', '/contact/otp/send', null, { purpose: 'login', phone: '9' + String(stamp + 7).slice(-9), email: `fresh${stamp}@example.com` });
      check('a new number: code goes to the typed email', same.body.sentTo, undefined);
    }

    // ---------- 2. short form, then payment ----------
    step('2. short form before payment');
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

    const coBad = await call('POST', `/cases/${id}/checkout`, pTok, { name: 'A', email: 'nope' });
    check('short form errors: name, email, cancer, terms', Object.keys(coBad.body.errors || {}).sort(), ['cancer', 'email', 'name', 'terms']);
    const co = await call('POST', `/cases/${id}/checkout`, pTok, { name: `Meera Self ${stamp}`, email: `meera${stamp}@example.com`, cancerType: 'Breast', terms: true });
    check('short form -> Awaiting Payment', co.body.status, 'Awaiting Payment');
    check('  terms recorded', co.body.termsAccepted, true);
    check('  price set', co.body.price, 7999);
    const pRow = await prisma.patient.findUnique({ where: { uhid } });
    check('  account name replaces the placeholder', pRow.name, `Meera Self ${stamp}`);
    check('  email saved for receipts', pRow.email, emailTarget ? `ss${stamp}@example.com` : `meera${stamp}@example.com`);
    check('full details cannot be sent before payment', (await call('POST', `/cases/${id}/submit`, pTok)).status, 409);

    step('3. unpaid cases stay off the staff desks');
    const cns = jwt.sign({ id: 902, name: `Cns SS ${stamp}`, role: 'counsellor', jobRole: 'Counsellor' }, 't', { expiresIn: '1d' });
    let folders = await call('GET', `/counsellor/folders?q=${uhid}`, cns);
    let folder = folders.body.find((f) => f.uhid === uhid);
    check('counsellor sees no case yet', folder ? folder.caseStatus : null, null);

    step('4. someone else cannot read this case');
    const other = jwt.sign({ id: old.id, uhid: old.uhid, name: old.name, role: 'patient' }, 't', { expiresIn: '1d' });
    check('another patient gets 404', (await call('GET', `/cases/${id}`, other)).status, 404);

    step('5. paid -> full details and reports -> the case starts');
    const paid = await markPaid(await prisma.secondOpinion.findUnique({ where: { id } }), { paymentId: `pay_ss_${stamp}`, method: 'upi' });
    check('paid -> Details Needed', paid.kase.status, 'Details Needed');
    check('  no due date yet', paid.kase.dueAt, null);
    let mine = await call('GET', `/cases/${id}`, pTok);
    check('  patient sees Details needed', mine.body.progress.chip, 'Details needed');
    folders = await call('GET', `/counsellor/folders?q=${uhid}`, cns);
    folder = folders.body.find((f) => f.uhid === uhid);
    check('  still off the counsellor desk', folder ? folder.caseStatus : null, null);

    const s1bad = await call('PATCH', `/cases/${id}`, pTok, { step: 1, name: 'A', age: 200 });
    check('step 1 errors: name, age, sex', Object.keys(s1bad.body.errors).sort(), ['age', 'name', 'sex']);
    const s1 = await call('PATCH', `/cases/${id}`, pTok, { step: 1, name: `Meera Self ${stamp}`, age: 58, sex: 'Female', cancerType: 'Breast', stage: 'Stage 2', hospital: 'City Hospital', treatment: 'surgery then chemo' });
    check('step 1 saves clean', s1.body.errors, {});
    check('  still Details Needed while filling in', s1.body.status, 'Details Needed');

    const s2bad = await call('PATCH', `/cases/${id}`, pTok, { step: 2 });
    check('step 2 needs a report', Object.keys(s2bad.body.errors), ['files']);
    const up = await upload(pTok, id, 'biopsy');
    check('file uploads into the case', up.status, 201);
    check('  typed as biopsy', up.body.files[0].docType, 'biopsy');
    const draftFile = await prisma.report.findFirst({ where: { caseId: id } });
    check('  held as Draft until the details are sent', draftFile.status, 'Draft');
    const up2 = await upload(pTok, id, 'scan', 'ct.pdf');
    const del = await call('DELETE', `/cases/${id}/files/${up2.body.files[1].id}`, pTok);
    check('a file can be removed before sending', del.body.files.length, 1);

    const s3bad = await call('PATCH', `/cases/${id}`, pTok, { step: 3, question: 'too short' });
    check('step 3 needs 20+ characters', Object.keys(s3bad.body.errors), ['question']);
    await call('PATCH', `/cases/${id}`, pTok, { step: 3, question: 'Is chemotherapy needed after surgery for this stage?' });

    const early = await call('POST', `/cases/${id}/submit`, pTok);
    check('send without consent is refused', early.status, 400);
    check('  and says why', Object.keys(early.body.errors || {}), ['consent']);
    await call('PATCH', `/cases/${id}`, pTok, { consent: true });
    const sub = await call('POST', `/cases/${id}/submit`, pTok);
    check('send -> Awaiting Review', sub.body.status, 'Awaiting Review');
    const days = (new Date(sub.body.dueAt) - Date.now()) / 86400000;
    check('  due 5 working days from now (5-7 calendar days)', days > 4.9 && days < 7.1, true);
    check('  reports released to the desk', (await prisma.report.findFirst({ where: { caseId: id } })).status, 'Pending Review');
    check('  sending twice changes nothing', (await call('POST', `/cases/${id}/submit`, pTok)).body.dueAt, sub.body.dueAt);
    folders = await call('GET', `/counsellor/folders?q=${uhid}`, cns);
    folder = folders.body.find((f) => f.uhid === uhid);
    check('  now on the counsellor desk', folder ? folder.caseStatus : null, 'Awaiting Review');

    step('6. once sent: counsellor check, request, patient reply');
    const editPaid = await call('PATCH', `/cases/${id}`, pTok, { name: 'Changed' });
    check('a sent case cannot be edited', editPaid.status, 409);
    const pid = pRow.id;
    const reqd = await call('POST', `/counsellor/folders/${pid}/request`, cns, { text: 'Please upload the full PET-CT report (all pages).' });
    check('counsellor asks for a document', reqd.status, 200);
    mine = await call('GET', `/cases/${id}`, pTok);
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
    await prisma.invoice.deleteMany({ where: { caseId: { in: made.cases } } });
    await prisma.message.deleteMany({ where: { patientUhid: { in: made.patients } } });
    await prisma.notification.deleteMany({ where: { recipient: { in: made.patients } } });
    await prisma.secondOpinion.deleteMany({ where: { id: { in: made.cases } } });
    await prisma.patient.deleteMany({ where: { uhid: { in: made.patients } } });
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
