// Patient cases (/api/cases) — the self-serve journey (client flow, 2026-12):
//   short form (name, WhatsApp number, email, cancer type; number confirmed by code)
//   -> POST / (Draft) -> POST /:id/checkout (Awaiting Payment) -> payment (routes/payments.js)
//   -> Details Needed -> PATCH step by step + files -> POST /:id/submit (Awaiting Review, due date set)
//   -> the staff pipeline -> Delivered.
// A patient only ever sees and touches cases carrying their own uhid.
const express = require('express');
const prisma = require('../db');
const jwt = require('jsonwebtoken');
const { requirePatient, JWT_SECRET } = require('./auth');
const { logActivity } = require('../lib/audit');
const { notifyDoctor, notifyCounsellors } = require('../lib/notify');
const { SERVICES, DOC_TYPES, getService } = require('../lib/services');
const { progress, PRE_PAYMENT, DETAILS_NEEDED, NOT_STARTED } = require('../lib/caseProgress');
const { startReview } = require('../lib/caseStart');
const { reportUploader } = require('./upload');
const { isPlaceholderName } = require('./contact');
const { buildReportPdf, pdfFileName } = require('../lib/reportPdf');

const router = express.Router();
const str = (v) => (v == null ? '' : String(v).trim());
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const today = () => { const n = new Date(); return `${n.getDate()} ${MONTHS[n.getMonth()]} ${n.getFullYear()}`; };
const SEXES = ['Female', 'Male', 'Other'];
const DOC_LABEL = { biopsy: 'Biopsy / Histopathology', scan: 'Scan report', blood: 'Blood report', plan: 'Treatment plan', genetic: 'Genetic test', prescription: 'Prescription', other: 'Other document' };

// The patient can still change details and reports until the case goes to the DBL team.
const editable = (c) => NOT_STARTED.includes(c.status);
const looksEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

// Load a case and make sure it belongs to the signed-in patient.
async function ownCase(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || !req.patient.uhid) return null;
  const c = await prisma.secondOpinion.findUnique({ where: { id } });
  return c && c.patientUhid === req.patient.uhid ? c : null;
}

// Every intake rule, in one place. `step` limits the check to one step of the form (1-4);
// step 4 (and submit) checks everything. Returns { field: message }.
function validate(c, files, step = 4) {
  const svc = getService(c.service) || SERVICES.so;
  const e = {};
  const all = step >= 4;
  if (step === 1 || all) {
    if (str(c.patientName).length < 2 || isPlaceholderName(c.patientName)) e.name = "Please enter the patient's name.";
    if (!(Number.isInteger(c.patientAge) && c.patientAge >= 1 && c.patientAge <= 120)) e.age = 'Enter age in years (1–120).';
    if (!SEXES.includes(c.patientSex)) e.sex = 'Please choose one.';
    if (!str(c.cancerType)) e.cancer = 'Choose the cancer type. Pick “Other / not sure” if unsure.';
  }
  if ((step === 2 || all) && files.length < svc.minDocs) e.files = 'Please add at least one report.';
  if (step === 3 || all) {
    const q = str(c.patientQuestions);
    if (q.length < 20) e.question = 'Please write a little more (at least 20 characters).';
    else if (q.length > svc.maxQuestion) e.question = `Please keep it under ${svc.maxQuestion} characters.`;
  }
  if (all && !c.consentAt) e.consent = 'Please tick all three boxes.';
  return e;
}

const caseFiles = (c) => prisma.report.findMany({ where: { caseId: c.id }, orderBy: [{ createdAt: 'asc' }] });

// What the patient sees for one case. Staff-only fields (counsellor report, AI drafts, history) stay out.
function view(c, files = [], extra = {}) {
  const svc = getService(c.service) || SERVICES.so;
  return {
    id: c.id,
    caseNo: c.caseNo || `DBL-${c.id}`,
    service: svc.key,
    serviceName: c.service ? svc.name : 'Second Opinion',
    price: c.amount || svc.price,
    status: c.status,
    patientName: isPlaceholderName(c.patientName) ? '' : c.patientName,
    patientAge: c.patientAge, patientSex: c.patientSex,
    cancerType: c.cancerType, stage: c.stage, hospital: c.hospital, treatment: c.treatment,
    question: c.patientQuestions || '',
    consented: !!c.consentAt,
    termsAccepted: !!c.termsAt,
    expert: c.expert || null,
    actionNeeded: c.actionNeeded || null,
    dueAt: c.dueAt, paidAt: c.paidAt, deliveredAt: c.deliveredAt, createdAt: c.createdAt,
    hasReport: c.status === 'Delivered',
    progress: progress(c),
    files: files.map((r) => ({ id: r.id, name: (r.notes || '').replace(/^Original file: /, '') || r.type, docType: r.docType || 'other', label: r.type, url: r.fileUrl, at: r.createdAt })),
    ...extra,
  };
}

// GET /api/cases — every case of this patient, newest first (drafts included).
router.get('/', requirePatient, async (req, res) => {
  try {
    if (!req.patient.uhid) return res.json([]);
    const cases = await prisma.secondOpinion.findMany({ where: { patientUhid: req.patient.uhid }, orderBy: [{ createdAt: 'desc' }] });
    const ids = cases.map((c) => c.id);
    const [files, unread] = await Promise.all([
      ids.length ? prisma.report.findMany({ where: { caseId: { in: ids } } }) : [],
      prisma.message.count({ where: { patientUhid: req.patient.uhid, sender: 'care', readByPatient: false } }),
    ]);
    // Older cases (from the free upload) have files linked only by uhid; count those on the oldest legacy case.
    const legacyFiles = await prisma.report.count({ where: { patientUhid: req.patient.uhid, caseId: null } });
    const oldestLegacy = [...cases].reverse().find((c) => !c.service);
    res.json({
      unread,
      cases: cases.map((c) => {
        const mine = files.filter((f) => f.caseId === c.id);
        const v = view(c, mine);
        v.fileCount = mine.length + (oldestLegacy && oldestLegacy.id === c.id ? legacyFiles : 0);
        delete v.files;
        return v;
      }),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your cases.' }); }
});

// GET /api/cases/catalog — services and their intake checklist (public-safe).
router.get('/catalog', (_req, res) => {
  res.json(Object.values(SERVICES).map(({ key, slug, name, short, price, time, minDocs, maxQuestion, docs, qLabel, qHint, visible }) => ({ key, slug, name, short, price, time, minDocs, maxQuestion, docs, qLabel, qHint, visible })));
});

// POST /api/cases { service } — open a draft (or return the one already open for that service).
router.post('/', requirePatient, async (req, res) => {
  try {
    if (!req.patient.uhid) return res.status(400).json({ error: 'Please sign in with your mobile number to start a case.' });
    const svc = getService(str(req.body && req.body.service) || 'so');
    if (!svc) return res.status(400).json({ error: 'Unknown service.' });
    const open = await prisma.secondOpinion.findFirst({
      where: { patientUhid: req.patient.uhid, service: svc.key, status: { in: PRE_PAYMENT } },
      orderBy: [{ createdAt: 'desc' }],
    });
    if (open) return res.json(view(open, await caseFiles(open)));

    const patient = await prisma.patient.findUnique({ where: { id: req.patient.id } });
    const created = await prisma.secondOpinion.create({
      data: {
        patientName: patient ? patient.name : req.patient.name,
        patientUhid: req.patient.uhid,
        service: svc.key,
        status: 'Draft',
        priority: 'Normal',
        submittedDate: today(),
        // Prefill from what we already know about this patient.
        patientAge: patient && patient.age ? patient.age : null,
        patientSex: patient && SEXES.includes(patient.gender) ? patient.gender : null,
        cancerType: patient ? patient.cancerType : null,
        stage: patient ? patient.stage : null,
        hospital: patient ? patient.hospital : null,
      },
    });
    const kase = await prisma.secondOpinion.update({ where: { id: created.id }, data: { caseNo: `DBL-${svc.prefix}-${24000 + created.id}` } });
    res.status(201).json(view(kase, []));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not start your case.' }); }
});

// GET /api/cases/:id
router.get('/:id', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    let files = await caseFiles(c);
    if (!c.service) {
      // Legacy case: its files were linked by uhid only.
      files = await prisma.report.findMany({ where: { patientUhid: c.patientUhid, OR: [{ caseId: null }, { caseId: c.id }] }, orderBy: [{ createdAt: 'asc' }] });
    }
    const unread = await prisma.message.count({ where: { patientUhid: req.patient.uhid, sender: 'care', readByPatient: false, OR: [{ caseId: c.id }, { caseId: null }] } });
    res.json(view(c, files, { unread }));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the case.' }); }
});

// PATCH /api/cases/:id — save one step. Body may hold any of the intake fields, plus `step`
// (1-4) to get back that step's validation errors.
router.patch('/:id', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (!editable(c)) return res.status(409).json({ error: 'This case has been submitted and can no longer be edited.' });
    const b = req.body || {};
    const data = {};
    if ('name' in b) data.patientName = str(b.name).slice(0, 120);
    if ('age' in b) { const a = Number(b.age); data.patientAge = Number.isInteger(a) ? a : null; }
    if ('sex' in b) data.patientSex = SEXES.includes(b.sex) ? b.sex : null;
    if ('cancerType' in b) data.cancerType = str(b.cancerType).slice(0, 80) || null;
    if ('stage' in b) data.stage = str(b.stage).slice(0, 40) || null;
    if ('hospital' in b) data.hospital = str(b.hospital).slice(0, 160) || null;
    if ('treatment' in b) data.treatment = str(b.treatment).slice(0, 300) || null;
    if ('question' in b) data.patientQuestions = str(b.question).slice(0, 2000);
    if ('consent' in b) data.consentAt = b.consent === true ? (c.consentAt || new Date()) : null;
    // Going back to edit an unpaid case puts it back into draft.
    if (c.status === 'Awaiting Payment' && Object.keys(data).some((k) => k !== 'consentAt')) data.status = 'Draft';
    const saved = Object.keys(data).length ? await prisma.secondOpinion.update({ where: { id: c.id }, data }) : c;

    // Keep the patient record in step with the first case: fill gaps, and replace the
    // "Patient 1234" stand-in name given at mobile sign-in.
    const patient = await prisma.patient.findUnique({ where: { id: req.patient.id } });
    if (patient) {
      const pd = {};
      if (data.patientName && data.patientName.length >= 2 && isPlaceholderName(patient.name)) pd.name = data.patientName;
      if (data.patientAge && !patient.age) pd.age = data.patientAge;
      if (data.patientSex && !patient.gender) pd.gender = data.patientSex;
      if (data.cancerType && !patient.cancerType) pd.cancerType = data.cancerType;
      if (data.stage && !patient.stage) pd.stage = data.stage;
      if (data.hospital && !patient.hospital) pd.hospital = data.hospital;
      if (Object.keys(pd).length) await prisma.patient.update({ where: { id: patient.id }, data: pd });
    }
    const files = await caseFiles(saved);
    const step = Number(b.step) || 0;
    res.json({ ...view(saved, files), errors: step ? validate(saved, files, step) : {} });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save your details.' }); }
});

// POST /api/cases/:id/files (multipart: file(s) in "reports", docType) — add reports.
// Allowed while filling in the case, and later too (e.g. when the team asks for a missing report).
router.post('/:id/files', requirePatient, (req, res) => {
  const { uploadReport, store, VIDEO_MAX, DOC_MAX, REQUEST_MAX, ALLOWED_VIDEO } = reportUploader;
  // Browsers always declare the size; a streamed upload with no size could bypass the cap below.
  if (!req.headers['content-length']) return res.status(411).json({ error: 'Please upload the files from the website form.' });
  if (Number(req.headers['content-length'] || 0) > REQUEST_MAX) return res.status(413).json({ error: 'That upload is too large. Please send fewer or smaller files.' });
  uploadReport.array('reports', 10)(req, res, async (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? `Videos must be under ${Math.round(VIDEO_MAX / 1048576)} MB and other files under ${Math.round(DOC_MAX / 1048576)} MB.` : err.message;
      return res.status(400).json({ error: msg });
    }
    try {
      const c = await ownCase(req);
      if (!c) return res.status(404).json({ error: 'Case not found.' });
      if (c.status === 'Delivered') return res.status(409).json({ error: 'This case is complete. Start a new case to send more reports.' });
      const files = req.files || [];
      if (!files.length) return res.status(400).json({ error: 'Please choose a file.' });
      const tooBig = files.find((f) => !ALLOWED_VIDEO.includes(f.mimetype) && f.size > DOC_MAX);
      if (tooBig) return res.status(400).json({ error: `${tooBig.originalname} is over ${Math.round(DOC_MAX / 1048576)} MB.` });
      const docType = DOC_TYPES.includes(req.body.docType) ? req.body.docType : 'other';
      const unpaid = editable(c);
      const created = [];
      for (const f of files) {
        const url = await store(f);
        created.push(await prisma.report.create({
          data: {
            patientName: c.patientName, patientUhid: c.patientUhid, caseId: c.id, docType,
            type: DOC_LABEL[docType], fileUrl: url, date: today(),
            // Files in an unpaid case stay out of staff queues until payment (see payments.js).
            status: unpaid ? 'Draft' : 'Pending Review',
            notes: `Original file: ${f.originalname}`,
          },
        }));
      }
      if (!unpaid) {
        // A report sent after payment answers any "we need something from you" request, and the
        // people working the case should hear about it.
        if (c.actionNeeded) await prisma.secondOpinion.update({ where: { id: c.id }, data: { actionNeeded: null } });
        const note = { kind: 'report', title: `New report from ${c.patientName}`, body: `${created.length} file${created.length === 1 ? '' : 's'} added to case ${c.caseNo || c.id}.`, link: null };
        if (c.expert) await notifyDoctor(c.expert, note); else await notifyCounsellors(note);
        logActivity(req, { kind: 'activity', actor: c.patientName, action: `Added ${created.length} report(s) to ${c.caseNo || 'case'}`, target: c.patientUhid, category: 'Report' });
      }
      const all = await caseFiles(c);
      res.status(201).json(view({ ...c, actionNeeded: unpaid ? c.actionNeeded : null }, all));
    } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save your file.' }); }
  });
});

// DELETE /api/cases/:id/files/:fileId — only before the case is paid for.
router.delete('/:id/files/:fileId', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (!editable(c)) return res.status(409).json({ error: 'Reports cannot be removed once the case is submitted.' });
    const r = await prisma.report.findUnique({ where: { id: Number(req.params.fileId) } });
    if (!r || r.caseId !== c.id) return res.status(404).json({ error: 'File not found.' });
    await prisma.report.delete({ where: { id: r.id } });
    res.json(view(c, await caseFiles(c)));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not remove the file.' }); }
});

// POST /api/cases/:id/checkout { name, cancerType, email, terms } — the short form before payment.
// Only the basics are asked here; the full details and reports come after payment.
router.post('/:id/checkout', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (!PRE_PAYMENT.includes(c.status)) return res.status(409).json({ error: 'This case is already paid for.' });
    const b = req.body || {};
    const name = str(b.name).slice(0, 120);
    const cancerType = str(b.cancerType).slice(0, 80);
    const email = str(b.email).toLowerCase().slice(0, 160);
    const errors = {};
    if (name.length < 2 || isPlaceholderName(name)) errors.name = "Please enter the patient's name.";
    if (!looksEmail(email)) errors.email = 'Please enter a valid email address.';
    if (!cancerType) errors.cancer = 'Choose the cancer type. Pick “Other / not sure” if unsure.';
    if (b.terms !== true) errors.terms = 'Please accept the Terms and Refund policy.';
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Please fix the highlighted details.', errors });

    const svc = getService(c.service) || SERVICES.so;
    const saved = await prisma.secondOpinion.update({
      where: { id: c.id },
      data: { patientName: name, cancerType, termsAt: c.termsAt || new Date(), status: 'Awaiting Payment', amount: svc.price },
    });
    // The account gets the real name (sign-in may have left "Patient 1234") and an email for receipts.
    const patient = await prisma.patient.findUnique({ where: { id: req.patient.id } });
    if (patient) {
      const pd = {};
      if (isPlaceholderName(patient.name)) pd.name = name;
      if (!patient.email) pd.email = email;
      if (!patient.cancerType) pd.cancerType = cancerType;
      if (Object.keys(pd).length) await prisma.patient.update({ where: { id: patient.id }, data: pd });
    }
    res.json(view(saved, await caseFiles(saved)));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save your details.' }); }
});

// POST /api/cases/:id/submit — after payment, the full details and reports are in -> the case
// goes to the DBL team and its due date is set.
router.post('/:id/submit', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (PRE_PAYMENT.includes(c.status)) return res.status(409).json({ error: 'Please complete the payment first.' });
    if (c.status !== DETAILS_NEEDED) return res.json(view(c, await caseFiles(c)));
    const files = await caseFiles(c);
    const errors = validate(c, files, 4);
    if (Object.keys(errors).length) return res.status(400).json({ error: 'Please fix the highlighted details.', errors });
    const started = await startReview(c);
    res.json(view(started, await caseFiles(started)));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not submit your case.' }); }
});

// ---- Messages that belong to a case ----
// Older messages carry no case; they show on the patient's most recent live case.
async function messageWhere(req, c) {
  const latest = await prisma.secondOpinion.findFirst({ where: { patientUhid: req.patient.uhid, status: { notIn: PRE_PAYMENT } }, orderBy: [{ createdAt: 'desc' }] });
  const or = [{ caseId: c.id }];
  if (latest && latest.id === c.id) or.push({ caseId: null });
  return { patientUhid: req.patient.uhid, OR: or };
}

router.get('/:id/messages', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    const where = await messageWhere(req, c);
    const list = await prisma.message.findMany({ where, orderBy: [{ createdAt: 'asc' }] });
    await prisma.message.updateMany({ where: { ...where, sender: 'care', readByPatient: false }, data: { readByPatient: true } });
    res.json(list.map((m) => ({ id: m.id, who: m.sender === 'patient' ? 'me' : 'them', author: m.sender === 'patient' ? null : (m.author || 'DBL care team'), text: m.body, at: m.createdAt })));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load messages.' }); }
});

router.post('/:id/messages', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    const body = str(req.body && req.body.text).slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Please write a message.' });
    const m = await prisma.message.create({ data: { patientUhid: c.patientUhid, patientName: c.patientName, caseId: c.id, sender: 'patient', body, readByCare: false, readByPatient: true } });
    const note = { kind: 'message', title: `Message from ${c.patientName}`, body: body.slice(0, 140), link: null };
    if (c.expert) await notifyDoctor(c.expert, note); else await notifyCounsellors(note);
    res.status(201).json({ id: m.id, who: 'me', author: null, text: m.body, at: m.createdAt });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send your message.' }); }
});

// ---- The delivered report ----
const safeParse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
const reportView = (c) => ({
  id: c.id, caseNo: c.caseNo || `DBL-${c.id}`, service: c.service || 'so',
  serviceName: (getService(c.service) || SERVICES.so).name,
  patientName: c.patientName, patientAge: c.patientAge, patientSex: c.patientSex, cancerType: c.cancerType, stage: c.stage,
  doctor: c.expert, deliveredAt: c.deliveredAt, question: c.patientQuestions,
  opinion: c.doctorOpinion, reportData: safeParse(c.reportData),
});

const fileNames = async (c) => (await prisma.report.findMany({ where: { caseId: c.id }, orderBy: [{ createdAt: 'asc' }] }))
  .map((r) => (r.notes || '').replace(/^Original file: /, '') || r.type);

// Send the report as a PDF download.
async function sendPdf(res, c) {
  const view = { ...reportView(c), files: await fileNames(c) };
  const pdf = await buildReportPdf(view);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${pdfFileName(view)}"`, 'Content-Length': pdf.length, 'Cache-Control': 'private, no-store' });
  res.end(pdf);
}

// GET /api/cases/:id/report — only once released; opening it clears the "report ready" nudge.
router.get('/:id/report', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (c.status !== 'Delivered') return res.status(409).json({ error: 'Your report is not ready yet.' });
    if (!c.openedByPatientAt) await prisma.secondOpinion.update({ where: { id: c.id }, data: { openedByPatientAt: new Date() } });
    const files = await prisma.report.findMany({ where: { caseId: c.id }, orderBy: [{ createdAt: 'asc' }] });
    res.json({ ...reportView(c), files: files.map((r) => (r.notes || '').replace(/^Original file: /, '') || r.type) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your report.' }); }
});

// GET /api/cases/:id/report.pdf — the same report as a PDF file.
router.get('/:id/report.pdf', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (c.status !== 'Delivered') return res.status(409).json({ error: 'Your report is not ready yet.' });
    logActivity(req, { kind: 'activity', actor: c.patientName, action: 'Downloaded report PDF', target: c.caseNo, category: 'Case' });
    await sendPdf(res, c);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the PDF.' }); }
});

// POST /api/cases/:id/share — a read-only link to the report for the treating doctor (30 days).
router.post('/:id/share', requirePatient, async (req, res) => {
  try {
    const c = await ownCase(req);
    if (!c) return res.status(404).json({ error: 'Case not found.' });
    if (c.status !== 'Delivered') return res.status(409).json({ error: 'Your report is not ready yet.' });
    const token = jwt.sign({ kind: 'report-share', purpose: 'report-share', caseId: c.id }, JWT_SECRET, { expiresIn: '30d' });
    logActivity(req, { kind: 'activity', actor: c.patientName, action: 'Shared report link', target: c.caseNo, category: 'Case' });
    res.json({ path: `/shared-report/${token}`, expiresInDays: 30 });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not create a link.' }); }
});

// GET /api/cases/shared/:token — public, read-only, for whoever the patient sent the link to.
router.get('/shared/:token', async (req, res) => {
  try {
    let p; try { p = jwt.verify(req.params.token, JWT_SECRET); } catch { return res.status(410).json({ error: 'This link has expired. Ask the patient for a new one.' }); }
    if (p.kind !== 'report-share') return res.status(404).json({ error: 'Not found.' });
    const c = await prisma.secondOpinion.findUnique({ where: { id: p.caseId } });
    if (!c || c.status !== 'Delivered') return res.status(404).json({ error: 'Not found.' });
    res.json(reportView(c));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the report.' }); }
});

// GET /api/cases/shared/:token/pdf — the shared report as a PDF (same link rules).
router.get('/shared/:token/pdf', async (req, res) => {
  try {
    let p; try { p = jwt.verify(req.params.token, JWT_SECRET); } catch { return res.status(410).json({ error: 'This link has expired. Ask the patient for a new one.' }); }
    if (p.kind !== 'report-share') return res.status(404).json({ error: 'Not found.' });
    const c = await prisma.secondOpinion.findUnique({ where: { id: p.caseId } });
    if (!c || c.status !== 'Delivered') return res.status(404).json({ error: 'Not found.' });
    await sendPdf(res, c);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the PDF.' }); }
});

module.exports = router;
module.exports.view = view;
module.exports.validate = validate;
