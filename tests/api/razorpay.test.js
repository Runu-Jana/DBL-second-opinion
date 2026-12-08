// Razorpay payment confirmation. The server must run with the test keys below
// (RAZORPAY_KEY_ID=rzp_test_suite RAZORPAY_KEY_SECRET=suite_secret RAZORPAY_WEBHOOK_SECRET=suite_whsec);
// without them this suite skips. No call goes to Razorpay: the order id is set directly and the
// signatures are computed here exactly as Razorpay computes them.
(async () => {
  const ROOT = process.cwd();
  const crypto = require('crypto');
  const jwt = require(ROOT + '/node_modules/jsonwebtoken');
  const { PrismaClient } = require(ROOT + '/node_modules/@prisma/client');
  const prisma = new PrismaClient();
  const B = 'http://localhost:5500/api';
  const SECRET = 'suite_secret';
  const WH = 'suite_whsec';

  let pass = 0, fail = 0;
  const check = (n, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
  };
  const call = async (m, p, token, body, headers = {}) => {
    const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const sign = (s, d) => crypto.createHmac('sha256', s).update(d).digest('hex');

  const cfg = await call('GET', '/payments/config');
  if (!cfg.body.live || cfg.body.keyId !== 'rzp_test_suite') {
    console.log('SKIP  server not started with the suite Razorpay keys');
    console.log('\n0 passed, 0 failed'); await prisma.$disconnect(); process.exit(0);
  }

  const stamp = Date.now();
  const uhid = `DBL${String(stamp).slice(-6)}`;
  const patient = await prisma.patient.create({ data: { name: `Pay Patient ${stamp}`, uhid, phone: '91' + '7' + String(stamp).slice(-9), status: 'New Patient' } });
  const tok = jwt.sign({ id: patient.id, uhid, name: patient.name, role: 'patient' }, 't', { expiresIn: '1d' });
  const mk = (status, orderId) => prisma.secondOpinion.create({ data: { patientName: patient.name, patientUhid: uhid, service: 'so', status, caseNo: `DBL-SO-T${stamp}${orderId}`, razorpayOrderId: orderId, submittedDate: 'today' } });
  const a = await mk('Awaiting Payment', `order_A${stamp}`);
  const w = await mk('Awaiting Payment', `order_W${stamp}`);
  const d = await mk('Draft', null);
  const c = await mk('Awaiting Payment', `order_C${stamp}`);
  await prisma.secondOpinion.update({ where: { id: c.id }, data: { consentAt: new Date() } });
  await prisma.report.create({ data: { patientName: patient.name, patientUhid: uhid, caseId: c.id, status: 'Draft', type: 'Biopsy', docType: 'biopsy' } });
  await prisma.report.create({ data: { patientName: patient.name, patientUhid: uhid, caseId: a.id, status: 'Draft', type: 'Biopsy', docType: 'biopsy' } });

  try {
    console.log('\n--- order ---');
    check('a draft cannot be paid for', (await call('POST', `/payments/cases/${d.id}/order`, tok)).status, 409);
    check('test-pay is off when keys are set', (await call('POST', `/payments/cases/${a.id}/test-pay`, tok)).status, 404);

    console.log('\n--- verify ---');
    const payId = `pay_A${stamp}`;
    const forged = await call('POST', `/payments/cases/${a.id}/verify`, tok, { razorpay_order_id: a.razorpayOrderId, razorpay_payment_id: payId, razorpay_signature: sign('wrong', `${a.razorpayOrderId}|${payId}`) });
    check('forged signature rejected', forged.status, 400);
    const wrongOrder = await call('POST', `/payments/cases/${a.id}/verify`, tok, { razorpay_order_id: w.razorpayOrderId, razorpay_payment_id: payId, razorpay_signature: sign(SECRET, `${w.razorpayOrderId}|${payId}`) });
    check("another case's order rejected", wrongOrder.status, 400);
    const ok = await call('POST', `/payments/cases/${a.id}/verify`, tok, { razorpay_order_id: a.razorpayOrderId, razorpay_payment_id: payId, razorpay_signature: sign(SECRET, `${a.razorpayOrderId}|${payId}`), method: 'upi' });
    check('valid signature accepted', ok.status, 200);
    // Paid after the short form: the full details and reports come next (client flow, 2026-12).
    check('  case now Details Needed', ok.body.status, 'Details Needed');
    const paid = await prisma.secondOpinion.findUnique({ where: { id: a.id } });
    check('  no due date until the details are in', paid.dueAt, null);
    check('  amount ₹7,999', paid.amount, 7999);
    const inv = await prisma.invoice.findMany({ where: { caseId: a.id } });
    check('  one Paid invoice', inv.map((i) => [i.status, i.amount, i.method]), [['Paid', 7999, 'UPI']]);
    check('  reports stay off the desk until the details are sent', (await prisma.report.findFirst({ where: { caseId: a.id } })).status, 'Draft');
    const twice = await call('POST', `/payments/cases/${a.id}/verify`, tok, { razorpay_order_id: a.razorpayOrderId, razorpay_payment_id: payId, razorpay_signature: sign(SECRET, `${a.razorpayOrderId}|${payId}`) });
    check('verifying again is harmless', twice.status, 200);

    console.log('\n--- webhook ---');
    const evt = (orderId, pay, amount = 799900) => JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: pay, order_id: orderId, method: 'card', amount, currency: 'INR' } } } });
    const cheap = evt(w.razorpayOrderId, `pay_X${stamp}`, 100);
    const under = await call('POST', '/payments/webhook', null, cheap, { 'x-razorpay-signature': sign(WH, cheap) });
    check('underpaid webhook does not mark paid', [under.body.amountMismatch, !!(await prisma.secondOpinion.findUnique({ where: { id: w.id } })).paidAt], [true, false]);
    const body = evt(w.razorpayOrderId, `pay_W${stamp}`);
    check('unsigned webhook rejected', (await call('POST', '/payments/webhook', null, body, { 'x-razorpay-signature': 'nope' })).status, 400);
    const hook = await call('POST', '/payments/webhook', null, body, { 'x-razorpay-signature': sign(WH, body) });
    check('signed webhook marks the case paid', [hook.status, hook.body.already], [200, false]);
    const again = await call('POST', '/payments/webhook', null, body, { 'x-razorpay-signature': sign(WH, body) });
    check('  repeated webhook is idempotent', again.body.already, true);
    check('  still one invoice', await prisma.invoice.count({ where: { caseId: w.id } }), 1);
    check('  method recorded as Card', (await prisma.invoice.findFirst({ where: { caseId: w.id } })).method, 'Card');
    const late = evt(a.razorpayOrderId, payId);
    const dup = await call('POST', '/payments/webhook', null, late, { 'x-razorpay-signature': sign(WH, late) });
    console.log('\n--- a case paid with everything already filled in starts at once ---');
    const cBody = evt(c.razorpayOrderId, `pay_C${stamp}`);
    await call('POST', '/payments/webhook', null, cBody, { 'x-razorpay-signature': sign(WH, cBody) });
    const cPaid = await prisma.secondOpinion.findUnique({ where: { id: c.id } });
    check('  Awaiting Review', cPaid.status, 'Awaiting Review');
    const days = Math.round((new Date(cPaid.dueAt) - new Date(cPaid.paidAt)) / 86400000);
    check('  due in 5 working days (5-7 calendar days)', days >= 5 && days <= 7, true);
    check('  due date not on a weekend', [0, 6].includes(new Date(cPaid.dueAt).getDay()), false);
    check('  reports released to the desk', (await prisma.report.findFirst({ where: { caseId: c.id } })).status, 'Pending Review');

    check('webhook after verify does not double-charge', [dup.body.already, await prisma.invoice.count({ where: { caseId: a.id } })], [true, 1]);

    console.log('\n--- admin billing keeps online payments as a record ---');
    const adminTok = jwt.sign({ id: 1, email: 'a@b.com', name: 'Admin', role: 'admin' }, 't', { expiresIn: '1d' });
    const binv = await prisma.invoice.findFirst({ where: { caseId: w.id } });
    const listed = (await call('GET', `/invoices?q=${encodeURIComponent(binv.razorpayPaymentId)}`, adminTok)).body;
    check('  found by payment ID, with case number', [listed.length, listed[0] && listed[0].caseNo, listed[0] && listed[0].source], [1, w.caseNo, 'Online']);
    const edit = await call('PUT', `/invoices/${binv.id}`, adminTok, { patientName: 'Someone Else', amount: 1, method: 'Cash', status: 'Paid', notes: 'checked' });
    const after = await prisma.invoice.findUnique({ where: { id: binv.id } });
    check('  amount / patient / method cannot be edited, notes can', [edit.status, after.amount, after.patientName, after.method, after.notes], [200, 7999, binv.patientName, 'Card', 'checked']);
    check('  cannot be deleted', (await call('DELETE', `/invoices/${binv.id}`, adminTok)).status, 409);
    check('  patients cannot read billing', (await call('GET', '/invoices', tok)).status, 403);

    console.log('\n--- refunds made in the Razorpay dashboard ---');
    const refund = (amt, rid) => JSON.stringify({ event: 'refund.processed', payload: {
      refund: { entity: { id: rid, payment_id: binv.razorpayPaymentId, amount: amt, currency: 'INR' } },
      payment: { entity: { id: binv.razorpayPaymentId, amount: 799900, amount_refunded: amt, currency: 'INR' } } } });
    const part = refund(100000, `rfnd_P${stamp}`);
    check('  unsigned refund rejected', (await call('POST', '/payments/webhook', null, part, { 'x-razorpay-signature': 'x' })).status, 400);
    const pr = await call('POST', '/payments/webhook', null, part, { 'x-razorpay-signature': sign(WH, part) });
    check('  part refund is noted, still Paid', [pr.body.refunded, (await prisma.invoice.findUnique({ where: { id: binv.id } })).status], ['partial', 'Paid']);
    const whole = refund(799900, `rfnd_F${stamp}`);
    await call('POST', '/payments/webhook', null, whole, { 'x-razorpay-signature': sign(WH, whole) });
    await call('POST', '/payments/webhook', null, whole, { 'x-razorpay-signature': sign(WH, whole) });
    const ref = await prisma.invoice.findUnique({ where: { id: binv.id } });
    check('  full refund marks it Refunded, noted once', [ref.status, (ref.notes.match(/rfnd_F/g) || []).length], ['Refunded', 1]);
  } catch (e) {
    fail++; console.log('FAIL  threw:', e.message);
  } finally {
    const ids = [a.id, w.id, d.id, c.id];
    await prisma.invoice.deleteMany({ where: { caseId: { in: ids } } });
    await prisma.report.deleteMany({ where: { caseId: { in: ids } } });
    await prisma.notification.deleteMany({ where: { recipient: uhid } });
    await prisma.secondOpinion.deleteMany({ where: { id: { in: ids } } });
    await prisma.patient.delete({ where: { id: patient.id } });
    await prisma.$disconnect();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
  }
})();
