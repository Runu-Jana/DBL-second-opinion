// Contact Us — public submit (from the website form) + admin read/manage.
const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../db');
const { requireAdmin, publicPatient, signPatient } = require('./auth');
const { logActivity } = require('../lib/audit');
const { sendContactNotification } = require('../lib/email');
const { notifyPatient, notifyCounsellors } = require('../lib/notify');
const { sendCode, otpChannel, otpTarget, otpConfigured, normalizePhone } = require('../lib/otp');

const router = express.Router();
const STATUSES = ['New', 'Read', 'Replied', 'Archived'];
const clean = (v) => (v && String(v).trim() ? String(v).trim() : '');
const looksEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || ''));
// "ra****@gmail.com": enough for the owner to recognise, not enough to learn someone's address.
const maskEmail = (e) => { const [u, d] = String(e).split('@'); return `${u.slice(0, 2)}${'*'.repeat(Math.max(2, u.length - 2))}@${d}`; };
const IS_PROD = process.env.NODE_ENV === 'production';

// --- OTP for the home-page registration pop-up ---
// The code goes out over whichever channel lib/otp.js is configured for (email, WhatsApp or
// SMS). Either way the lead is keyed by phone: that is the identity the Patient record uses and
// what the team calls back on, even when the code itself was emailed.
// Ephemeral, in-memory challenge store (short-lived codes; fine for a single instance).
const OTP_TTL_MS = 5 * 60 * 1000;      // code valid for 5 minutes
const OTP_MAX_ATTEMPTS = 5;            // wrong-code guesses before the code is burned
const OTP_RESEND_MS = 30 * 1000;      // cooldown between sends to one number
const otpStore = new Map();           // normalizedPhone -> { hash, name, email, expiresAt, attempts, lastSentAt }
const genOtp = () => String(require('crypto').randomInt(100000, 1000000));   // 6-digit, unpredictable
const genUhid = () => 'DBL' + require('crypto').randomInt(100000, 1000000);
const OTP_SENDS_PER_HOUR = 5;          // per number, on top of the per-IP limiter in server.js
const sendLog = new Map();            // normalizedPhone -> [timestamps of sends in the last hour]

// A number may have been typed into the admin panel as "98765 43210" or "+91-98765-43210" before
// OTP existed. Match on the last 10 digits so mobile sign-in finds that patient's old cases.
async function findPatientByPhone(phone) {
  const exact = await prisma.patient.findFirst({ where: { phone }, orderBy: [{ createdAt: 'asc' }] });
  if (exact) return exact;
  const last10 = phone.slice(-10);
  const maybe = await prisma.patient.findMany({ where: { phone: { contains: last10.slice(-4) } }, orderBy: [{ createdAt: 'asc' }], take: 50 });
  return maybe.find((p) => String(p.phone || '').replace(/\D/g, '').slice(-10) === last10) || null;
}
// Someone signing in with only a number has not told us a name yet; the case form asks for it.
const placeholderName = (phone) => `Patient ${phone.slice(-4)}`;
const isPlaceholderName = (name) => /^Patient \d{4}$/.test(String(name || ''));

// GET  /api/contact/otp/channel -> { channel, target } so the form knows which field to require
router.get('/otp/channel', (_req, res) => res.json({ channel: otpChannel(), target: otpTarget() }));

// POST /api/contact/otp/send  { name, phone, email } -> sends a verification code
router.post('/otp/send', async (req, res) => {
  try {
    const b = req.body || {};
    const login = b.purpose === 'login';           // mobile sign-in: no name needed
    const name = clean(b.name);
    const phone = normalizePhone(b.phone);
    const email = clean(b.email).toLowerCase();
    if (!name && !login) return res.status(400).json({ error: 'Please enter your name.' });
    if (!phone || phone.length < 10) return res.status(400).json({ error: 'Please enter a valid phone number.' });
    if (otpTarget() === 'email' && !looksEmail(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    // In production a real sender is required — never hand out codes with nothing to send them over.
    if (!otpConfigured() && IS_PROD) {
      return res.status(503).json({ error: 'Verification is temporarily unavailable. Please use our contact form and our team will reach out.' });
    }

    const existing = otpStore.get(phone);
    if (existing && Date.now() - existing.lastSentAt < OTP_RESEND_MS) {
      const wait = Math.ceil((OTP_RESEND_MS - (Date.now() - existing.lastSentAt)) / 1000);
      return res.status(429).json({ error: `Please wait ${wait}s before requesting another code.` });
    }

    const recent = (sendLog.get(phone) || []).filter((t) => Date.now() - t < 60 * 60 * 1000);
    if (recent.length >= OTP_SENDS_PER_HOUR) {
      return res.status(429).json({ error: 'Too many codes requested for this number. Please try again in an hour.' });
    }
    sendLog.set(phone, [...recent, Date.now()]);

    const code = genOtp();
    const hash = await bcrypt.hash(code, 8);
    otpStore.set(phone, { hash, name, email, expiresAt: Date.now() + OTP_TTL_MS, attempts: 0, lastSentAt: Date.now() });

    // While codes go by email, a number that already has an account must get its code at the
    // email on that account — otherwise anyone could type someone else's number with their own
    // email and open that patient's cases.
    let to = otpTarget() === 'email' ? email : phone;
    let sentTo = null;
    if (otpTarget() === 'email') {
      const owner = await findPatientByPhone(phone);
      if (owner && looksEmail(owner.email) && owner.email.toLowerCase() !== email) { to = owner.email; sentTo = maskEmail(owner.email); }
      // An account on this number with no email to send to: a code mailed to whatever address was
      // typed would sign the typist into that patient's account. Refuse; the team can help.
      if (owner && !looksEmail(owner.email)) {
        otpStore.delete(phone);
        return res.status(409).json({ error: 'This number already has an account. Please message us on WhatsApp and we will help you sign in.' });
      }
    }
    otpStore.get(phone).to = String(to).toLowerCase();

    let result;
    try { result = await sendCode({ to, name: name || 'there', code }); }
    catch (e) { console.error('otp send failed:', e.message); return res.status(502).json({ error: 'Could not send the code right now. Please try again shortly.' }); }

    // In DEV only (never production), return the code so the flow is testable without a live number.
    res.json({ ok: true, channel: result.channel, ...(sentTo ? { sentTo } : {}), ...(result.dev && !IS_PROD ? { devCode: code } : {}) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send the code. Please try again.' }); }
});

// POST /api/contact/otp/verify  { name, phone, code } -> verifies + registers the customer as a Patient
router.post('/otp/verify', async (req, res) => {
  try {
    const b = req.body || {};
    const phone = normalizePhone(b.phone);
    const code = clean(b.code);
    const rec = otpStore.get(phone);
    if (!rec) return res.status(400).json({ error: 'Please request a new code.' });
    if (Date.now() > rec.expiresAt) { otpStore.delete(phone); return res.status(400).json({ error: 'This code has expired. Please request a new one.' }); }
    if (rec.attempts >= OTP_MAX_ATTEMPTS) { otpStore.delete(phone); return res.status(429).json({ error: 'Too many attempts. Please request a new code.' }); }

    const ok = code && (await bcrypt.compare(code, rec.hash));
    if (!ok) { rec.attempts += 1; return res.status(401).json({ error: 'Incorrect code. Please try again.' }); }
    otpStore.delete(phone);

    // Verified — create the customer record (or claim an existing one with this phone).
    // The unique `uhid` is their code; future reports attach via Report.patientUhid.
    let patient = await findPatientByPhone(phone);
    // By email, the code proves the inbox, not the phone: it opens an existing account only if
    // it went to that account's own email (it may have been created after the code was sent).
    if (patient && otpTarget() === 'email' && (!looksEmail(patient.email) || patient.email.toLowerCase() !== rec.to)) {
      return res.status(409).json({ error: 'Please request a new code.' });
    }
    if (!patient) {
      if (!rec.name) rec.name = placeholderName(phone);
      let uhid = genUhid();
      for (let i = 0; i < 5 && (await prisma.patient.findUnique({ where: { uhid } })); i++) uhid = genUhid();
      // Only the channel that actually carried the code counts as verified.
      const verified = otpTarget() === 'email' ? { emailVerified: true } : { phoneVerified: true };
      patient = await prisma.patient.create({ data: { name: rec.name, phone, email: rec.email || null, uhid, status: 'New Patient', ...verified } });
      // They have just handed us their details; say so, and tell intake there is a new lead.
      await notifyPatient(uhid, { kind: 'account', title: 'Welcome to DBL International',
        body: `Your number is verified. Start your case to upload reports for review.`, link: '/start' });
      if (!isPlaceholderName(rec.name)) {
        await notifyCounsellors({ kind: 'case', title: 'New patient registered',
          body: `${rec.name} registered and may upload reports shortly.`, link: null });
      }
      logActivity(req, { kind: 'activity', actor: rec.name, action: `New verified customer (${otpChannel()} OTP)`, target: uhid, category: 'Patient' });
      sendContactNotification({ name: rec.name, email: rec.email || '', subject: 'New verified lead', message: `Verified via ${otpChannel()} OTP.
Phone: +${phone}
Email: ${rec.email || '(not given)'}
Code: ${uhid}` }).catch((e) => console.error('lead email failed:', e.message));
    } else {
      // Existing lead coming back — top up whatever we just proved, and any detail we lacked.
      const verified = otpTarget() === 'email' ? { emailVerified: true } : { phoneVerified: true };
      patient = await prisma.patient.update({
        where: { id: patient.id },
        data: { ...verified, phone, name: patient.name || rec.name || placeholderName(phone), email: patient.email || rec.email || null },
      });
    }

    // Hand back a session too. Without this the visitor is "registered" but still anonymous to
    // the app, so the first thing they are asked to do — upload a report — bounces them to a
    // login they have no password for.
    res.json({ ok: true, uhid: patient.uhid, name: patient.name, token: signPatient(patient), patient: publicPatient(patient) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not complete registration. Please try again.' }); }
});

// POST /api/contact  (PUBLIC — the Contact Us form) -> stores the message + notifies admins live
router.post('/', async (req, res) => {
  try {
    const b = req.body || {};
    const name = clean(b.name), email = clean(b.email), message = clean(b.message);
    const subject = clean(b.subject) || 'General Inquiry';
    if (!name || !email || !message) return res.status(400).json({ error: 'Name, email and message are required.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });

    const created = await prisma.contactMessage.create({ data: { name, email, subject, message, status: 'New' } });
    logActivity(req, { kind: 'activity', actor: name, action: `New contact message: ${subject}`, target: email, category: 'Contact' });
    // Email the team (best-effort — never block or fail the submission on an email hiccup).
    sendContactNotification({ name, email, subject, message }).catch((e) => console.error('contact email failed:', e.message));
    res.status(201).json({ ok: true, id: created.id });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send your message. Please try again.' }); }
});

// POST /api/contact/ask  (PUBLIC — the free "Ask us" box on the home page: question + WhatsApp number)
// The team only replies whether a second opinion would help; no case review happens here.
router.post('/ask', async (req, res) => {
  try {
    const b = req.body || {};
    const question = clean(b.question).slice(0, 300);
    const phone = clean(b.phone).replace(/\D/g, '').slice(-10);
    if (question.length < 10) return res.status(400).json({ error: 'Please write your question (a sentence is enough).' });
    if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ error: 'Enter a 10-digit Indian WhatsApp number.' });
    const created = await prisma.contactMessage.create({
      data: { name: `WhatsApp +91 ${phone}`, email: '', subject: 'Ask us (free question)', message: `${question}\n\nReply on WhatsApp: +91 ${phone}`, status: 'New' },
    });
    logActivity(req, { kind: 'activity', actor: `+91 ${phone}`, action: 'New free question (Ask us)', target: phone, category: 'Contact' });
    sendContactNotification({ name: `+91 ${phone}`, email: '', subject: 'Ask us (free question)', message: `${question}\n\nReply on WhatsApp: +91 ${phone}` }).catch((e) => console.error('ask email failed:', e.message));
    res.status(201).json({ ok: true, id: created.id });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send your question. Please try again.' }); }
});

// POST /api/contact/lead  (PUBLIC — the "Second Opinion" home-page pop-up: name + phone only)
router.post('/lead', async (req, res) => {
  try {
    const b = req.body || {};
    const name = clean(b.name), phone = clean(b.phone);
    if (!name || !phone) return res.status(400).json({ error: 'Name and phone number are required.' });
    const created = await prisma.contactMessage.create({
      data: { name, email: '', subject: 'Second Opinion Lead', message: `Second-opinion request via website pop-up.\nPhone: ${phone}`, status: 'New' },
    });
    logActivity(req, { kind: 'activity', actor: name, action: 'New second-opinion lead (pop-up)', target: phone, category: 'Contact' });
    sendContactNotification({ name, email: '', subject: 'Second Opinion Lead', message: `Phone: ${phone}` }).catch((e) => console.error('lead email failed:', e.message));
    res.status(201).json({ ok: true, id: created.id });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not submit. Please try again.' }); }
});

// GET /api/contact  (admin) — ?status, ?q
router.get('/', requireAdmin, async (req, res) => {
  try {
    const { q, status } = req.query;
    const where = {};
    if (status && STATUSES.includes(status)) where.status = status;
    if (q) where.OR = [
      { name: { contains: String(q), mode: 'insensitive' } },
      { email: { contains: String(q), mode: 'insensitive' } },
      { subject: { contains: String(q), mode: 'insensitive' } },
      { message: { contains: String(q), mode: 'insensitive' } },
    ];
    res.json(await prisma.contactMessage.findMany({ where, orderBy: [{ createdAt: 'desc' }] }));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load messages.' }); }
});

// PUT /api/contact/:id  (admin) — update status
router.put('/:id', requireAdmin, async (req, res) => {
  try {
    const data = {};
    if (STATUSES.includes(req.body.status)) data.status = req.body.status;
    const updated = await prisma.contactMessage.update({ where: { id: +req.params.id }, data });
    if (data.status) logActivity(req, { kind: 'audit', action: `Contact message marked ${data.status}`, target: updated.email, category: 'Contact' });
    res.json(updated);
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Not found.' });
    console.error(e); res.status(500).json({ error: 'Could not update the message.' });
  }
});

// DELETE /api/contact/:id  (admin)
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const deleted = await prisma.contactMessage.delete({ where: { id: +req.params.id } });
    logActivity(req, { kind: 'audit', action: 'Deleted contact message', target: deleted.email, category: 'Contact' });
    res.json({ ok: true });
  } catch (e) {
    if (e.code === 'P2025') return res.status(404).json({ error: 'Not found.' });
    console.error(e); res.status(500).json({ error: 'Could not delete the message.' });
  }
});

module.exports = router;
module.exports.isPlaceholderName = isPlaceholderName;
