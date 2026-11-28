// Counsellor portal — the stage that comes BEFORE a doctor sees anything.
//
// The flow this serves: a patient uploads documents, those land here uncategorised, and a
// counsellor opens the patient's folder, reads everything, writes an assessment (with an AI
// first draft if they want one), then assigns the specialist. Only at that point does the case
// reach a doctor, and it arrives with the counsellor's report attached.
//
// A "folder" is not a new table. A patient's documents are their Report rows joined by uhid,
// and the case itself is the SecondOpinion row — which already carried the assigned expert and
// cancer type, and now carries the counsellor's report too.
const express = require('express');
const prisma = require('../db');
const { requireCounsellor } = require('./auth');
const { logActivity } = require('../lib/audit');
const { notifyPatient, notifyDoctor } = require('../lib/notify');
const { analyzeReport, configured: aiConfigured } = require('../lib/reportAI');
const { CATEGORIES, splitCategories } = require('../lib/categories');
const { LIVE_CASE } = require('../lib/caseProgress');

const router = express.Router();
const str = (v) => (v == null ? '' : String(v).trim());
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const today = () => { const n = new Date(); return `${n.getDate()} ${MONTHS[n.getMonth()]} ${n.getFullYear()}`; };

const sameName = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

// Documents belong to a patient by uhid where we have one, and by name for older rows created
// before uploads started linking properly.
// Files in a case the patient has not paid for yet are status 'Draft' and stay off the desk.
const docsWhere = (patient) => ({ AND: [{ status: { not: 'Draft' } }, patient.uhid
  ? { OR: [{ patientUhid: patient.uhid }, { patientName: { equals: patient.name, mode: 'insensitive' } }] }
  : { patientName: { equals: patient.name, mode: 'insensitive' } }] });

// A patient can now have several cases; staff always work the latest one that has been paid for
// (or came in through the old free upload). Drafts and unpaid cases never reach the desk.
const caseWhere = (patient) => ({ AND: [LIVE_CASE, patient.uhid
  ? { patientUhid: patient.uhid }
  : { patientName: { equals: patient.name, mode: 'insensitive' } }] });

// A case row may not exist the first time a counsellor works a folder.
async function upsertCase(patient, data) {
  const existing = await prisma.secondOpinion.findFirst({ where: caseWhere(patient), orderBy: [{ createdAt: 'desc' }] });
  if (existing) return prisma.secondOpinion.update({ where: { id: existing.id }, data });
  return prisma.secondOpinion.create({
    data: {
      patientName: patient.name,
      patientUhid: patient.uhid || null,
      submittedDate: today(),
      status: 'Awaiting Review',
      priority: 'Normal',
      ...data,
    },
  });
}

// ---- GET /api/counsellor/me — the signed-in counsellor's own current record ------------
// The token is minted at login and never changes, so reading the name/role from it goes stale
// the moment an admin edits this staff member. Reading the row fresh keeps the desk in step.
router.get('/me', requireCounsellor, async (req, res) => {
  try {
    const staff = await prisma.staff.findUnique({ where: { id: req.counsellor.id } });
    if (!staff) return res.status(404).json({ error: 'Account not found.' });
    res.json({ id: staff.id, name: staff.name, jobRole: staff.role, department: staff.department, email: staff.email });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your profile.' }); }
});

// ---- GET /api/counsellor/summary — dashboard counters ----------------------------------
router.get('/summary', requireCounsellor, async (_req, res) => {
  try {
    const [patients, awaitingTriage, assigned, totalDocs] = await Promise.all([
      prisma.patient.count(),
      prisma.report.count({ where: { category: null } }),
      prisma.report.count({ where: { doctor: { not: null } } }),
      prisma.report.count(),
    ]);
    res.json({ patients, awaitingTriage, assigned, totalDocs, ai: aiConfigured() });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the dashboard.' }); }
});

// ---- GET /api/counsellor/folders — one row per patient ---------------------------------
router.get('/folders', requireCounsellor, async (req, res) => {
  try {
    const q = str(req.query.q);
    const where = q
      ? { OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { uhid: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
      ] }
      : {};
    const patients = await prisma.patient.findMany({ where, orderBy: [{ updatedAt: 'desc' }], take: 200 });

    // One pass over reports and cases, rather than two queries per patient.
    const [reports, cases] = await Promise.all([prisma.report.findMany({ where: { status: { not: 'Draft' } } }), prisma.secondOpinion.findMany({ where: LIVE_CASE, orderBy: [{ createdAt: 'desc' }] })]);
    const folders = patients.map((p) => {
      const mine = reports.filter((r) => (p.uhid && r.patientUhid === p.uhid) || sameName(r.patientName, p.name));
      const kase = cases.find((c) => (p.uhid && c.patientUhid === p.uhid) || sameName(c.patientName, p.name)) || null;
      return {
        id: p.id,
        name: p.name,
        uhid: p.uhid,
        email: p.email,
        phone: p.phone,
        status: p.status,
        cancerType: p.cancerType,
        joined: p.createdAt,
        documents: mine.length,
        untriaged: mine.filter((r) => !r.category).length,
        assignedDoctor: (kase && kase.expert) || (mine.find((r) => r.doctor) || {}).doctor || null,
        hasReport: !!(kase && kase.counsellorReport),
        caseStatus: kase ? kase.status : null,
        caseNo: kase ? kase.caseNo : null,
        dueAt: kase ? kase.dueAt : null,
        late: !!(kase && kase.dueAt && kase.status !== 'Delivered' && new Date(kase.dueAt) < new Date()),
        actionNeeded: kase ? kase.actionNeeded : null,
      };
    });
    res.json(folders);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load patient folders.' }); }
});

// ---- GET /api/counsellor/folders/:id — one patient's whole folder ----------------------
router.get('/folders/:id', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const [documents, kase, staff] = await Promise.all([
      prisma.report.findMany({ where: docsWhere(patient), orderBy: [{ createdAt: 'desc' }] }),
      prisma.secondOpinion.findFirst({ where: caseWhere(patient), orderBy: [{ createdAt: 'desc' }] }),
      prisma.staff.findMany({ where: { status: 'Active', password: { not: null } } }),
    ]);
    res.json({
      patient,
      documents,
      case: kase,
      categories: CATEGORIES,
      ai: aiConfigured(),
      // Who this case could go to, and what each of them covers.
      doctors: staff
        .filter((d) => splitCategories(d.specialties).length)
        .map((d) => ({
          id: d.id, name: d.name, role: d.role, department: d.department,
          categories: splitCategories(d.specialties),
        })),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the folder.' }); }
});

// ---- POST /api/counsellor/documents/:id/analyse — AI reading of one document -----------
router.post('/documents/:id/analyse', requireCounsellor, async (req, res) => {
  try {
    const report = await prisma.report.findUnique({ where: { id: +req.params.id } });
    if (!report) return res.status(404).json({ error: 'Document not found.' });
    const summary = await analyzeReport(report);
    const saved = await prisma.report.update({ where: { id: report.id }, data: { aiSummary: summary } });
    res.json({ ok: true, aiSummary: saved.aiSummary });
  } catch (e) {
    if (e.code === 'UNSUPPORTED' || e.code === 'NO_FILE') return res.status(400).json({ error: e.message });
    console.error(e);
    res.status(502).json({ error: 'The AI could not read this document right now.' });
  }
});

// ---- POST /api/counsellor/folders/:id/draft — AI first draft of the case report --------
router.post('/folders/:id/draft', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const documents = await prisma.report.findMany({ where: docsWhere(patient) });
    const read = documents.filter((d) => d.aiSummary);
    if (!read.length) {
      return res.status(400).json({ error: 'Run the AI over at least one document first — the draft is built from those readings.' });
    }
    // Assembled from readings we already have rather than a second pass over the files: it keeps
    // the draft grounded in what was actually extracted, and costs nothing extra.
    const draft = [
      `Case summary for ${patient.name}${patient.uhid ? ` (${patient.uhid})` : ''}`,
      `Prepared ${today()} · ${read.length} of ${documents.length} document(s) read by AI`,
      '',
      ...read.map((d) => `— ${d.type || 'Document'} (${d.date || 'undated'})\n${d.aiSummary}`),
      '',
      'Counsellor assessment:',
      '(correct anything the AI got wrong and add your own assessment before assigning a specialist)',
    ].join('\n');
    const kase = await upsertCase(patient, { aiDraft: draft });
    res.json({ ok: true, draft, case: kase });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not build the draft.' }); }
});

// ---- PUT /api/counsellor/folders/:id/report — save the counsellor's assessment ---------
router.put('/folders/:id/report', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const kase = await upsertCase(patient, {
      counsellorReport: str(req.body.report) || null,
      counsellor: req.counsellor.name,
      ...(str(req.body.cancerType) ? { cancerType: str(req.body.cancerType) } : {}),
      ...(['Normal', 'High', 'Urgent'].includes(str(req.body.priority)) ? { priority: str(req.body.priority) } : {}),
    });
    logActivity(req, {
      kind: 'activity', actor: req.counsellor.name,
      action: `Case report saved for ${patient.name}`, target: patient.uhid, category: 'Report',
    });
    res.json({ ok: true, case: kase });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save the report.' }); }
});

// ---- POST /api/counsellor/folders/:id/assign — hand the case to a specialist -----------
router.post('/folders/:id/assign', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const doctor = str(req.body.doctor);
    const category = str(req.body.category);
    if (!doctor) return res.status(400).json({ error: 'Choose a specialist to assign.' });
    if (category && !CATEGORIES.includes(category)) return res.status(400).json({ error: 'That category is not valid.' });

    const staff = await prisma.staff.findFirst({ where: { name: doctor, status: 'Active' } });
    if (!staff) return res.status(400).json({ error: 'That specialist is not an active staff member.' });

    // The report is the point of this stage, so it has to exist before the case moves on.
    const kase = await prisma.secondOpinion.findFirst({ where: caseWhere(patient), orderBy: [{ createdAt: 'desc' }] });
    if (!kase || !kase.counsellorReport) {
      return res.status(400).json({ error: 'Write and save your case report before assigning a doctor — it is what the specialist receives.' });
    }

    const previous = kase.expert || null;
    const reassigning = previous && previous !== doctor;

    // Keep a record of every hand-over: who, when, the stage the case was at, and who moved it.
    // This is the maintained history behind "change assignment" — a case's doctor can change, and
    // when it does there is a dated trail rather than a silently overwritten name.
    const history = (() => { try { return JSON.parse(kase.assignmentHistory || '[]'); } catch { return []; } })();
    history.push({ doctor, from: previous, at: new Date().toISOString(), stage: kase.status || 'Awaiting Review', by: req.counsellor.name });

    // Stamp the assignment on the documents as well as the case, so the doctor's existing
    // "assigned to me" view picks the whole folder up unchanged.
    await prisma.report.updateMany({
      where: docsWhere(patient),
      data: { doctor, ...(category ? { category } : {}), status: 'Pending Review' },
    });
    const updated = await prisma.secondOpinion.update({
      where: { id: kase.id },
      data: {
        expert: doctor,
        assignedAt: new Date(),
        status: 'Under Review',
        assignmentHistory: JSON.stringify(history),
        ...(category ? { cancerType: category } : {}),
      },
    });
    await prisma.patient.update({
      where: { id: patient.id },
      data: { doctor, ...(category && !patient.cancerType ? { cancerType: category } : {}) },
    }).catch(() => {});

    logActivity(req, {
      kind: 'audit', actor: req.counsellor.name,
      action: reassigning
        ? `Reassigned ${patient.name} from ${previous} to ${doctor} (was ${kase.status})`
        : `Assigned ${patient.name} to ${doctor}`,
      target: patient.uhid, category: 'Report',
    });
    // Both ends of the handover hear about it: the patient gets a name, the specialist gets work.
    await notifyPatient(patient.uhid, { kind: 'case', title: 'A specialist has been assigned to your case',
      body: `${doctor} will review your reports${category ? ` for ${category}` : ''}.`, link: '/dashboard/cases' });
    await notifyDoctor(doctor, { kind: 'case', title: 'New case assigned to you',
      body: `${patient.name}${patient.uhid ? ` (${patient.uhid})` : ''} — reviewed and handed over by ${req.counsellor.name}.`, link: null });
    // If this moved the case off another specialist, tell them it is no longer theirs.
    if (reassigning) {
      await notifyDoctor(previous, { kind: 'case', title: 'A case was reassigned from you',
        body: `${patient.name}${patient.uhid ? ` (${patient.uhid})` : ''} has been reassigned to ${doctor} by ${req.counsellor.name}.`, link: null });
    }
    res.json({ ok: true, case: updated });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not assign the specialist.' }); }
});

// ---- POST /api/counsellor/folders/:id/checked — "the reports are complete" ------------------
// Moves the patient's tracker to step 2 ("Reports checked by DBL").
router.post('/folders/:id/checked', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const kase = await prisma.secondOpinion.findFirst({ where: caseWhere(patient), orderBy: [{ createdAt: 'desc' }] });
    if (!kase) return res.status(404).json({ error: 'This patient has no open case.' });
    const updated = await prisma.secondOpinion.update({ where: { id: kase.id }, data: { checkedAt: kase.checkedAt || new Date(), actionNeeded: null, counsellor: kase.counsellor || req.counsellor.name } });
    await notifyPatient(patient.uhid, { kind: 'case', title: 'Your reports have been checked', body: 'Everything we need is here. Next, a specialist is assigned to your case.', link: `/dashboard/cases/${kase.id}` });
    logActivity(req, { kind: 'activity', actor: req.counsellor.name, action: 'Marked reports checked', target: kase.caseNo || patient.uhid, category: 'Case' });
    res.json({ ok: true, case: updated });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not update the case.' }); }
});

// ---- POST /api/counsellor/folders/:id/request { text } — ask the patient for something -------
// Shows "Action needed" on the patient's dashboard until they upload (or the counsellor clears it
// by sending an empty text).
router.post('/folders/:id/request', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const kase = await prisma.secondOpinion.findFirst({ where: caseWhere(patient), orderBy: [{ createdAt: 'desc' }] });
    if (!kase) return res.status(404).json({ error: 'This patient has no open case.' });
    const text = str(req.body && req.body.text).slice(0, 500);
    const updated = await prisma.secondOpinion.update({ where: { id: kase.id }, data: { actionNeeded: text || null } });
    if (text) {
      await prisma.message.create({ data: { patientUhid: patient.uhid, patientName: kase.patientName, caseId: kase.id, sender: 'care', author: req.counsellor.name, body: text, readByCare: true, readByPatient: false } });
      await notifyPatient(patient.uhid, { kind: 'case', title: 'Action needed on your case', body: text.slice(0, 160), link: `/dashboard/cases/${kase.id}` });
    }
    logActivity(req, { kind: 'activity', actor: req.counsellor.name, action: text ? 'Asked patient for a document' : 'Cleared request to patient', target: kase.caseNo || patient.uhid, category: 'Case' });
    res.json({ ok: true, case: updated });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send the request.' }); }
});

// ---- Messages with the patient (counsellors can now answer them too) ----------------------
router.get('/folders/:id/messages', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient || !patient.uhid) return res.status(404).json({ error: 'Patient not found.' });
    const list = await prisma.message.findMany({ where: { patientUhid: patient.uhid }, orderBy: [{ createdAt: 'asc' }] });
    await prisma.message.updateMany({ where: { patientUhid: patient.uhid, sender: 'patient', readByCare: false }, data: { readByCare: true } });
    res.json(list);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load messages.' }); }
});

router.post('/folders/:id/messages', requireCounsellor, async (req, res) => {
  try {
    const patient = await prisma.patient.findUnique({ where: { id: +req.params.id } });
    if (!patient || !patient.uhid) return res.status(404).json({ error: 'Patient not found.' });
    const body = str(req.body && req.body.text).slice(0, 2000);
    if (!body) return res.status(400).json({ error: 'Please write a message.' });
    const kase = await prisma.secondOpinion.findFirst({ where: caseWhere(patient), orderBy: [{ createdAt: 'desc' }] });
    const m = await prisma.message.create({ data: { patientUhid: patient.uhid, patientName: patient.name, caseId: kase ? kase.id : null, sender: 'care', author: req.counsellor.name, body, readByCare: true, readByPatient: false } });
    await notifyPatient(patient.uhid, { kind: 'message', title: 'New message from the DBL care team', body: body.slice(0, 140), link: kase ? `/dashboard/cases/${kase.id}?tab=messages` : '/dashboard/messages' });
    res.status(201).json(m);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send the message.' }); }
});

module.exports = router;
