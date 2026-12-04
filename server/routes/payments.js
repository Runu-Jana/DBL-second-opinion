// Razorpay payments for patient cases.
//   POST /api/payments/cases/:id/order   -> creates a Razorpay order for the server-side price
//   POST /api/payments/cases/:id/verify  -> checks Razorpay's signature, marks the case paid
//   POST /api/payments/webhook           -> Razorpay's server-to-server backup (raw body, signed)
//   POST /api/payments/cases/:id/test-pay -> dev only, when no Razorpay keys are set
// Env: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET. Uses Razorpay's REST API
// directly (no SDK dependency).
const crypto = require('crypto');
const express = require('express');
const prisma = require('../db');
const { requirePatient } = require('./auth');
const { logActivity } = require('../lib/audit');
const { notifyPatient, notifyCounsellors } = require('../lib/notify');
const { sendCaseConfirmation } = require('../lib/email');
const { getService, SERVICES, addWorkingDays } = require('../lib/services');

const router = express.Router();
const IS_PROD = process.env.NODE_ENV === 'production';
const keyId = () => process.env.RAZORPAY_KEY_ID || '';
const keySecret = () => process.env.RAZORPAY_KEY_SECRET || '';
const configured = () => !!(keyId() && keySecret());
const testPayAllowed = () => !configured() && !IS_PROD;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shortDate = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const METHOD = { upi: 'UPI', card: 'Card', netbanking: 'Bank Transfer', wallet: 'UPI', emi: 'Card', test: 'Card' };

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const sameHex = (a, b) => {
  const x = Buffer.from(String(a || ''), 'utf8'); const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

async function ownCase(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !req.patient.uhid) return null;
  const c = await prisma.secondOpinion.findUnique({ where: { id } });
  return c && c.patientUhid === req.patient.uhid ? c : null;
}

// The one place a case becomes paid. Safe to call twice (verify + webhook both arrive):
// only the call that flips paidAt from null does the follow-up work.
async function markPaid(kase, { paymentId, method, orderId = null }) {
  const svc = getService(kase.service) || SERVICES.so;
  const paidAt = new Date();
  const dueAt = addWorkingDays(paidAt, svc.workingDays);
  const claimed = await prisma.secondOpinion.updateMany({
    where: { id: kase.id, paidAt: null },
    data: { paidAt, dueAt, status: 'Awaiting Review', amount: svc.price, razorpayPaymentId: paymentId, ...(orderId ? { razorpayOrderId: orderId } : {}) },
  });
  const fresh = await prisma.secondOpinion.findUnique({ where: { id: kase.id } });
  if (!claimed.count) return { already: true, kase: fresh };

  // Its reports now join the counsellor queue.
  await prisma.report.updateMany({ where: { caseId: kase.id, status: 'Draft' }, data: { status: 'Pending Review' } });
  const exists = paymentId ? await prisma.invoice.findFirst({ where: { razorpayPaymentId: paymentId } }) : null;
  if (!exists) {
    await prisma.invoice.create({
      data: {
        patientName: kase.patientName, patientUhid: kase.patientUhid, caseId: kase.id,
        service: svc.name, amount: svc.price, date: `${paidAt.getDate()} ${MONTHS[paidAt.getMonth()]} ${paidAt.getFullYear()}`,
        method: METHOD[method] || 'UPI', status: 'Paid', razorpayPaymentId: paymentId,
        notes: `Online payment for ${kase.caseNo || 'case ' + kase.id}${paymentId ? ` (${paymentId})` : ''}`,
      },
    });
  }
  await notifyPatient(kase.patientUhid, { kind: 'case', title: 'Payment received. Your case is with DBL.',
    body: `${svc.name} · ${kase.caseNo}. Your report is due by ${shortDate(dueAt)}.`, link: `/dashboard/cases/${kase.id}` });
  await notifyCounsellors({ kind: 'case', title: `New paid case: ${kase.patientName}`,
    body: `${svc.name} · ${kase.caseNo} · due ${shortDate(dueAt)}. Please check the reports.`, link: null });
  logActivity(null, { kind: 'activity', actor: kase.patientName, action: `Paid ₹${svc.price} for ${svc.name}`, target: kase.caseNo, category: 'Payment' });
  const patient = await prisma.patient.findFirst({ where: { uhid: kase.patientUhid } });
  const base = process.env.PUBLIC_URL || 'https://www.dblhealthcare.com';
  sendCaseConfirmation({ to: patient && patient.email, name: kase.patientName, caseNo: kase.caseNo, service: svc.name, amount: svc.price, due: shortDate(dueAt), url: `${base}/dashboard/cases/${kase.id}` })
    .catch((e) => console.error('case confirmation email failed:', e.message));
  return { already: false, kase: fresh };
}

const paidView = (k) => ({ ok: true, caseId: k.id, caseNo: k.caseNo, status: k.status, paidAt: k.paidAt, dueAt: k.dueAt, amount: k.amount });

// GET /api/payments/config — what the pay page needs to know.
router.get('/config', (_req, res) => res.json({ provider: 'razorpay', live: configured(), keyId: keyId() || null, testPay: testPayAllowed() }));

// POST /api/payments/cases/:id/order
router.post('/cases/:id/order', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (c.paidAt) return res.status(409).json({ error: 'This case is already paid for.', ...paidView(c) });
    if (c.status !== 'Awaiting Payment') return res.status(409).json({ error: 'Please finish your case details first.' });
    if (!configured()) return res.status(503).json({ error: 'Online payment is not set up yet. Please contact us on WhatsApp.', testPay: testPayAllowed() });
    const svc = getService(c.service) || SERVICES.so;
    const resp = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${keyId()}:${keySecret()}`).toString('base64'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: svc.price * 100, currency: 'INR', receipt: c.caseNo || `case-${c.id}`, notes: { caseId: String(c.id), caseNo: c.caseNo || '', service: svc.key } }),
    });
    const order = await resp.json().catch(() => ({}));
    if (!resp.ok || !order.id) { console.error('razorpay order failed:', resp.status, JSON.stringify(order).slice(0, 300)); return res.status(502).json({ error: 'Could not start the payment. Please try again.' }); }
    await prisma.secondOpinion.update({ where: { id: c.id }, data: { razorpayOrderId: order.id, amount: svc.price } });
    const patient = await prisma.patient.findUnique({ where: { id: req.patient.id } });
    res.json({ keyId: keyId(), orderId: order.id, amount: order.amount, currency: 'INR', name: 'DBL International', description: `${svc.name} · ${c.caseNo}`,
      prefill: { name: c.patientName, contact: patient && patient.phone ? `+${patient.phone}` : undefined, email: (patient && patient.email) || undefined } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not start the payment.' }); }
});

// POST /api/payments/cases/:id/verify { razorpay_order_id, razorpay_payment_id, razorpay_signature }
router.post('/cases/:id/verify', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (c.paidAt) return res.json(paidView(c));
    const b = req.body || {};
    if (!configured()) return res.status(503).json({ error: 'Online payment is not set up.' });
    if (!c.razorpayOrderId || b.razorpay_order_id !== c.razorpayOrderId) return res.status(400).json({ error: 'This payment does not match your case.' });
    const expected = hmac(keySecret(), `${b.razorpay_order_id}|${b.razorpay_payment_id}`);
    if (!sameHex(expected, b.razorpay_signature)) return res.status(400).json({ error: 'We could not confirm this payment. If money was taken, it will be matched shortly; please message us.' });
    const { kase } = await markPaid(c, { paymentId: String(b.razorpay_payment_id), method: b.method || 'upi', orderId: c.razorpayOrderId });
    res.json(paidView(kase));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not confirm the payment.' }); }
});

// POST /api/payments/cases/:id/test-pay — development only (no keys, not production).
router.post('/cases/:id/test-pay', requirePatient, async (req, res) => {
  try {
    if (!testPayAllowed()) return res.status(404).json({ error: 'Not found.' });
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (c.paidAt) return res.json(paidView(c));
    if (c.status !== 'Awaiting Payment') return res.status(409).json({ error: 'Please finish your case details first.' });
    const { kase } = await markPaid(c, { paymentId: `test_${c.id}_${Date.now()}`, method: (req.body && req.body.method) || 'upi' });
    res.json(paidView(kase));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not record the test payment.' }); }
});

// POST /api/payments/webhook — Razorpay calls this (payment.captured / order.paid).
router.post('/webhook', async (req, res) => {
  try {
    const secret = process.env.RAZORPAY_WEBHOOK_SECRET || '';
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!secret || !sameHex(hmac(secret, raw), req.headers['x-razorpay-signature'])) return res.status(400).json({ error: 'Bad signature.' });
    let event; try { event = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'Bad body.' }); }
    const pay = event && event.payload && event.payload.payment && event.payload.payment.entity;
    if (!pay || !['payment.captured', 'order.paid'].includes(event.event)) return res.json({ ok: true, ignored: true });
    const kase = await prisma.secondOpinion.findFirst({ where: { razorpayOrderId: pay.order_id } });
    if (!kase) return res.json({ ok: true, unknownOrder: true });
    const r = await markPaid(kase, { paymentId: pay.id, method: pay.method, orderId: pay.order_id });
    res.json({ ok: true, already: r.already });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Webhook failed.' }); }
});

module.exports = router;
module.exports.markPaid = markPaid;
