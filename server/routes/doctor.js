// Doctor Portal API — a logged-in doctor sees ONLY their own patients & reports.
const express = require('express');
const prisma = require('../db');
const { LIVE_CASE } = require('../lib/caseProgress');
const { requireDoctor } = require('./auth');
const { logActivity } = require('../lib/audit');
const { draftOpinion, configured: aiConfigured } = require('../lib/opinionAI');
const { composeReport, toPlainText, normalise: normaliseReport } = require('../lib/reportComposer');
const { analyzeReport } = require('../lib/reportAI');
const { sendOpinionReady } = require('../lib/email');
const { notifyPatient, notifyCounsellor } = require('../lib/notify');

const router = express.Router();
const REPORT_STATUSES = ['Pending Review', 'Reviewed', 'Uploaded', 'Archived'];

// JSON columns (reportForm / reportData) are stored as text; a bad or empty value must never
// crash the handover, so a parse failure just reads as "nothing there yet".
const safeParse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// Every case route below goes through this. A specialist may only touch a case they were
// actually assigned — the id in the URL is never trusted on its own.
async function ownCase(req) {
  const uhid = String(req.params.uhid || '').trim();
  const kase = await prisma.secondOpinion.findFirst({ where: { patientUhid: uhid, ...LIVE_CASE }, orderBy: [{ createdAt: 'desc' }] });
  if (!kase || kase.expert !== req.doctor.name) return null;
  return kase;
}

// GET /api/doctor/me -> profile + quick counts
router.get('/me', requireDoctor, async (req, res) => {
  try {
    const name = req.doctor.name;
    const [patients, pending, total] = await Promise.all([
      prisma.patient.count({ where: { doctor: name } }),
      prisma.report.count({ where: { doctor: name, status: 'Pending Review' } }),
      prisma.report.count({ where: { doctor: name } }),
    ]);
    res.json({ doctor: req.doctor, stats: { patients, pendingReports: pending, totalReports: total } });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your profile.' }); }
});

// GET /api/doctor/reports  (?status=) -> only this doctor's reports
router.get('/reports', requireDoctor, async (req, res) => {
  try {
    const where = { doctor: req.doctor.name };
    if (req.query.status && REPORT_STATUSES.includes(req.query.status)) where.status = req.query.status;
    const list = await prisma.report.findMany({ where, orderBy: [{ updatedAt: 'desc' }] });
    res.json(list);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your reports.' }); }
});

// PUT /api/doctor/reports/:id  -> update status/notes on one of THEIR reports only
router.put('/reports/:id', requireDoctor, async (req, res) => {
  try {
    const report = await prisma.report.findUnique({ where: { id: +req.params.id } });
    if (!report || report.doctor !== req.doctor.name) return res.status(404).json({ error: 'Report not found.' });
    const data = {};
    if (REPORT_STATUSES.includes(req.body.status)) data.status = req.body.status;
    if (req.body.notes !== undefined) data.notes = req.body.notes ? String(req.body.notes).trim() : null;
    const updated = await prisma.report.update({ where: { id: report.id }, data });
    if (data.status) {
      logActivity(req, { kind: 'audit', action: `Report marked ${data.status}`, target: `Report · ${updated.patientName}`, category: 'Report' });
      logActivity(req, { kind: 'activity', action: `${req.doctor.name} marked ${updated.patientName}'s report ${data.status}`, category: 'Report' });
    }
    res.json(updated);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not update the report.' }); }
});

// GET /api/doctor/patients -> only this doctor's patients
// GET /api/doctor/cases -> the work list, one entry per PATIENT.
//
// A patient who uploads a scan, a discharge summary and a photo creates three Report rows,
// and listing those directly showed the same person three times as if they were three
// separate jobs. A case is the unit of work here, so the rows are grouped by patient and the
// files are counted rather than enumerated.
router.get('/cases', requireDoctor, async (req, res) => {
  try {
    const mine = await prisma.report.findMany({
      where: { doctor: req.doctor.name },
      orderBy: [{ updatedAt: 'desc' }],
    });
    const uhids = [...new Set(mine.map((r) => r.patientUhid).filter(Boolean))];
    const cases = uhids.length
      ? await prisma.secondOpinion.findMany({ where: { patientUhid: { in: uhids }, ...LIVE_CASE }, orderBy: [{ createdAt: 'desc' }] })
      : [];

    const byPatient = new Map();
    for (const r of mine) {
      const key = r.patientUhid || `name:${(r.patientName || '').toLowerCase()}`;
      if (!byPatient.has(key)) {
        byPatient.set(key, {
          key,
          uhid: r.patientUhid || null,
          patientName: r.patientName,
          documents: 0,
          pending: 0,
          category: r.category || null,
          lastUpdated: r.updatedAt,
          types: [],
        });
      }
      const c = byPatient.get(key);
      c.documents += 1;
      if (r.status === 'Pending Review') c.pending += 1;
      if (!c.category && r.category) c.category = r.category;
      if (r.type && !c.types.includes(r.type)) c.types.push(r.type);
      if (r.updatedAt > c.lastUpdated) c.lastUpdated = r.updatedAt;
    }

    const list = [...byPatient.values()].map((c) => {
      const kase = cases.find((k) => k.patientUhid && k.patientUhid === c.uhid) || null;
      return {
        ...c,
        priority: kase ? kase.priority : null,
        caseStatus: kase ? kase.status : null,
        counsellor: kase ? kase.counsellor : null,
        hasOpinion: !!(kase && kase.doctorOpinion),
        delivered: !!(kase && kase.status === 'Delivered'),
      };
    });
    list.sort((a, b) => (b.pending - a.pending) || (new Date(b.lastUpdated) - new Date(a.lastUpdated)));
    res.json(list);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your cases.' }); }
});

// GET /api/doctor/cases/:uhid -> the counsellor's handover for one of THEIR patients:
// the assessment they wrote, plus every document the patient uploaded. A specialist should
// not have to hunt for the reasoning behind an assignment.
router.get('/cases/:uhid', requireDoctor, async (req, res) => {
  try {
    const uhid = String(req.params.uhid || '').trim();
    const kase = await prisma.secondOpinion.findFirst({ where: { patientUhid: uhid, ...LIVE_CASE }, orderBy: [{ createdAt: 'desc' }] });
    if (!kase || kase.expert !== req.doctor.name) return res.status(404).json({ error: 'Case not found.' });
    const [patient, documents] = await Promise.all([
      prisma.patient.findFirst({ where: { uhid } }),
      prisma.report.findMany({ where: { patientUhid: uhid, doctor: req.doctor.name }, orderBy: [{ createdAt: 'desc' }] }),
    ]);
    // Opening the case is the moment review actually starts. Stamped once, so the patient is
    // told when it begins rather than every time the specialist revisits the page. An admin
    // preview must not trigger it — the patient should not hear "review started" from a look.
    if (!req.doctor.imp) {
      // First open stamps when review began (kept for the record).
      if (!kase.reviewStartedAt) {
        await prisma.secondOpinion.update({ where: { id: kase.id }, data: { reviewStartedAt: new Date() } }).catch(() => {});
      }
      // Reviewing a case is seeing its documents. Mark this doctor's still-pending reports reviewed
      // — that clears them from "reports pending review" and from the case's "new" badge — and tell
      // the patient once, when reports actually move from pending to reviewed. The opinion is a
      // separate step: the case stays in the review queue until the opinion is sent.
      const marked = await prisma.report.updateMany({
        where: { patientUhid: uhid, doctor: req.doctor.name, status: 'Pending Review' },
        data: { status: 'Reviewed' },
      }).catch(() => ({ count: 0 }));
      if (marked.count > 0) {
        documents.forEach((d) => { if (d.status === 'Pending Review') d.status = 'Reviewed'; });
        await notifyPatient(uhid, { kind: 'case', title: 'Your reports have been reviewed',
          body: `${req.doctor.name} has reviewed your ${marked.count === 1 ? 'report' : 'reports'} and is preparing your second opinion.`, link: '/dashboard/cases' });
      }
    }
    res.json({
      patient,
      documents,
      counsellor: kase.counsellor,
      patientQuestions: kase.patientQuestions,
      service: kase.service || 'so',   // which report layout the patient will get
      caseNo: kase.caseNo,
      counsellorReport: kase.counsellorReport,
      cancerType: kase.cancerType,
      priority: kase.priority,
      assignedAt: kase.assignedAt,
      doctorOpinion: kase.doctorOpinion,
      doctorAiDraft: kase.doctorAiDraft,
      reportForm: safeParse(kase.reportForm),
      reportData: safeParse(kase.reportData),
      status: kase.status,
      deliveredAt: kase.deliveredAt,
      ai: aiConfigured(),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the case.' }); }
});

router.get('/patients', requireDoctor, async (req, res) => {
  try {
    const list = await prisma.patient.findMany({ where: { doctor: req.doctor.name }, orderBy: [{ updatedAt: 'desc' }] });
    res.json(list);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load your patients.' }); }
});

// POST /api/doctor/cases/:uhid/draft -> an AI first draft of the opinion, from the counsellor's
// assessment and the readings of the documents. Not saved as the opinion: the doctor edits it.
router.post('/cases/:uhid/draft', requireDoctor, async (req, res) => {
  try {
    const kase = await ownCase(req);
    if (!kase) return res.status(404).json({ error: 'Case not found.' });
    if (!aiConfigured()) return res.status(503).json({ error: 'AI drafting is not configured on this server.' });
    const documents = await prisma.report.findMany({ where: { patientUhid: kase.patientUhid } });
    const readings = documents.filter((d) => d.aiSummary);
    const draft = await draftOpinion({
      patientName: kase.patientName,
      cancerType: kase.cancerType,
      counsellorReport: kase.counsellorReport,
      patientQuestions: kase.patientQuestions,
      readings,
    });
    const saved = await prisma.secondOpinion.update({ where: { id: kase.id }, data: { doctorAiDraft: draft } });
    res.json({ ok: true, draft, case: saved });
  } catch (e) {
    if (e.code === 'NO_AI') return res.status(503).json({ error: e.message });
    console.error(e);
    res.status(502).json({ error: 'The AI could not draft this right now.' });
  }
});

// POST /api/doctor/cases/:uhid/generate-report -> the heart of the new flow. Takes the doctor's
// short tick-box intake and composes the FULL structured report from it plus the counsellor's
// assessment, the AI readings of the documents and the patient's questions. Saved as a draft
// (reportForm + reportData + a plain-text flattening in doctorOpinion) — not sent to anyone.
router.post('/cases/:uhid/generate-report', requireDoctor, async (req, res) => {
  try {
    const kase = await ownCase(req);
    if (!kase) return res.status(404).json({ error: 'Case not found.' });
    if (req.doctor.imp) return res.status(403).json({ error: 'Preview is read-only.' });
    if (!aiConfigured()) return res.status(503).json({ error: 'AI report generation is not configured on this server.' });
    const form = (req.body && req.body.form && typeof req.body.form === 'object') ? req.body.form : {};
    const documents = await prisma.report.findMany({ where: { patientUhid: kase.patientUhid } });
    const readings = documents.filter((d) => d.aiSummary);
    const reportData = await composeReport({
      patientName: kase.patientName,
      cancerType: kase.cancerType,
      counsellorReport: kase.counsellorReport,
      patientQuestions: kase.patientQuestions,
      readings,
      form,
    });
    const plain = toPlainText(reportData, kase.patientName);
    const saved = await prisma.secondOpinion.update({
      where: { id: kase.id },
      data: {
        reportForm: JSON.stringify(form),
        reportData: JSON.stringify(reportData),
        doctorOpinion: plain || null,
        status: kase.status === 'Delivered' ? 'Delivered' : 'Under Review',
      },
    });
    res.json({ ok: true, reportData, reportForm: form, status: saved.status });
  } catch (e) {
    if (e.code === 'NO_AI') return res.status(503).json({ error: e.message });
    if (e.code === 'BAD_JSON') return res.status(502).json({ error: e.message });
    console.error(e);
    res.status(502).json({ error: 'The AI could not build this report right now. Please try again.' });
  }
});

// PUT /api/doctor/cases/:uhid/report -> save the doctor's edits to the generated report (and the
// intake behind it). Kept in draft state; submitting it for review is a separate step.
router.put('/cases/:uhid/report', requireDoctor, async (req, res) => {
  try {
    const kase = await ownCase(req);
    if (!kase) return res.status(404).json({ error: 'Case not found.' });
    if (req.doctor.imp) return res.status(403).json({ error: 'Preview is read-only.' });
    if (!req.body || typeof req.body.reportData !== 'object' || !req.body.reportData) {
      return res.status(400).json({ error: 'No report to save.' });
    }
    const reportData = normaliseReport(req.body.reportData);
    const form = (req.body.form && typeof req.body.form === 'object') ? req.body.form : safeParse(kase.reportForm);
    const plain = toPlainText(reportData, kase.patientName);
    const updated = await prisma.secondOpinion.update({
      where: { id: kase.id },
      data: {
        reportData: JSON.stringify(reportData),
        ...(form ? { reportForm: JSON.stringify(form) } : {}),
        doctorOpinion: plain || null,
        status: kase.status === 'Delivered' ? 'Delivered' : 'Under Review',
      },
    });
    res.json({ ok: true, reportData, status: updated.status });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save the report.' }); }
});

// DELETE /api/doctor/cases/:uhid/report -> discard the generated report so the doctor can start
// again. The tick-box intake is kept, so they can regenerate without re-answering; a report already
// sent to the patient cannot be deleted here.
router.delete('/cases/:uhid/report', requireDoctor, async (req, res) => {
  try {
    const kase = await ownCase(req);
    if (!kase) return res.status(404).json({ error: 'Case not found.' });
    if (req.doctor.imp) return res.status(403).json({ error: 'Preview is read-only.' });
    if (kase.status === 'Delivered') return res.status(400).json({ error: 'This report has already been sent to the patient and cannot be deleted.' });
    const updated = await prisma.secondOpinion.update({
      where: { id: kase.id },
      data: { reportData: null, doctorOpinion: null, status: 'Under Review' },
    });
    res.json({ ok: true, status: updated.status });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not delete the report.' }); }
});

// PUT /api/doctor/cases/:uhid/opinion -> save the doctor's own text (draft state, not sent yet)
router.put('/cases/:uhid/opinion', requireDoctor, async (req, res) => {
  try {
    const kase = await ownCase(req);
    if (!kase) return res.status(404).json({ error: 'Case not found.' });
    const opinion = req.body.opinion == null ? '' : String(req.body.opinion).trim();
    const updated = await prisma.secondOpinion.update({
      where: { id: kase.id },
      data: { doctorOpinion: opinion || null, status: kase.status === 'Delivered' ? 'Delivered' : 'Under Review' },
    });
    res.json({ ok: true, case: updated });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save your opinion.' }); }
});

// POST /api/doctor/cases/:uhid/submit -> hand the finished opinion to the admin team for review.
// The doctor no longer reaches the patient directly: an admin checks the opinion, edits it if
// needed, and only then sends it. So this marks the case awaiting approval and notifies the admin
// team through the activity feed — it does not email or notify the patient.
router.post('/cases/:uhid/submit', requireDoctor, async (req, res) => {
  try {
    const kase = await ownCase(req);
    if (!kase) return res.status(404).json({ error: 'Case not found.' });
    if (req.doctor.imp) return res.status(403).json({ error: 'Preview is read-only.' });
    // The doctor sends the report that is on their screen with the submission, so the admin reviews
    // exactly that — not an earlier saved draft. If it is present we persist it here, atomically
    // with flipping the status, which also means inline edits can never be lost by forgetting to
    // "Save draft" first.
    const persist = {};
    let opinionText = kase.doctorOpinion;
    if (req.body && req.body.reportData && typeof req.body.reportData === 'object') {
      const reportData = normaliseReport(req.body.reportData);
      opinionText = toPlainText(reportData, kase.patientName) || null;
      persist.reportData = JSON.stringify(reportData);
      persist.doctorOpinion = opinionText;
      if (req.body.form && typeof req.body.form === 'object') persist.reportForm = JSON.stringify(req.body.form);
    }
    if (!opinionText) {
      return res.status(400).json({ error: 'Build the report before submitting it.' });
    }
    const updated = await prisma.secondOpinion.update({
      where: { id: kase.id },
      data: {
        ...persist,
        status: 'Pending Approval',
        summary: opinionText.slice(0, 500),
        submittedDate: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      },
    });
    logActivity(req, { kind: 'activity', actor: req.doctor.name,
      action: `Second opinion submitted for review — ${kase.patientName}`, target: kase.patientUhid, category: 'Report' });
    res.json({ ok: true, case: updated });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not submit the opinion.' }); }
});

// POST /api/doctor/documents/:id/analyse -> AI reading of one document on their own case.
// The counsellor may already have run this; a specialist re-reading a scan themselves, or
// reading one that arrived after triage, should not have to ask them to do it.
router.post('/documents/:id/analyse', requireDoctor, async (req, res) => {
  try {
    const report = await prisma.report.findUnique({ where: { id: +req.params.id } });
    if (!report || report.doctor !== req.doctor.name) return res.status(404).json({ error: 'Document not found.' });
    if (!aiConfigured()) return res.status(503).json({ error: 'AI is not configured on this server.' });
    const summary = await analyzeReport(report);
    const saved = await prisma.report.update({ where: { id: report.id }, data: { aiSummary: summary } });
    res.json({ ok: true, aiSummary: saved.aiSummary });
  } catch (e) {
    if (e.code === 'UNSUPPORTED' || e.code === 'NO_FILE' || e.code === 'NO_AI') return res.status(400).json({ error: e.message });
    console.error(e);
    res.status(502).json({ error: 'The AI could not read this document right now.' });
  }
});

// PUT /api/doctor/documents/:id/note -> the doctor's own note on one document, written by hand.
router.put('/documents/:id/note', requireDoctor, async (req, res) => {
  try {
    const report = await prisma.report.findUnique({ where: { id: +req.params.id } });
    if (!report || report.doctor !== req.doctor.name) return res.status(404).json({ error: 'Document not found.' });
    const note = req.body.note == null ? '' : String(req.body.note).trim();
    const saved = await prisma.report.update({ where: { id: report.id }, data: { notes: note || null } });
    res.json({ ok: true, notes: saved.notes });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not save your note.' }); }
});

// Messages between a specialist and one of THEIR patients.
//
// One thread per patient rather than a separate doctor-only channel: the patient should not
// have to work out which of two inboxes to write in, and the care team needs to see what was
// said. Each message records its author, so "Dr Jack" and "Care team" are distinguishable.
router.get('/messages/:uhid', requireDoctor, async (req, res) => {
  try {
    const uhid = String(req.params.uhid || '').trim();
    const patient = await prisma.patient.findFirst({ where: { uhid, doctor: req.doctor.name } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const list = await prisma.message.findMany({ where: { patientUhid: uhid }, orderBy: [{ createdAt: 'asc' }] });
    // Opening the thread is reading it — but an admin preview reading it must not mark the
    // patient's messages read on the doctor's behalf.
    if (!req.doctor.imp) {
      await prisma.message.updateMany({ where: { patientUhid: uhid, sender: 'patient', readByCare: false }, data: { readByCare: true } });
    }
    res.json({ patient: { name: patient.name, uhid: patient.uhid }, messages: list });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the conversation.' }); }
});

router.post('/messages/:uhid', requireDoctor, async (req, res) => {
  try {
    const uhid = String(req.params.uhid || '').trim();
    const patient = await prisma.patient.findFirst({ where: { uhid, doctor: req.doctor.name } });
    if (!patient) return res.status(404).json({ error: 'Patient not found.' });
    const body = String((req.body || {}).body || '').trim();
    if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });
    if (body.length > 4000) return res.status(400).json({ error: 'Message is too long.' });
    const msg = await prisma.message.create({
      data: { patientUhid: uhid, patientName: patient.name, sender: 'care', author: req.doctor.name, body, readByCare: true, readByPatient: false },
    });
    await notifyPatient(uhid, { kind: 'message', title: `New message from ${req.doctor.name}`,
      body: body.length > 120 ? body.slice(0, 117) + '…' : body, link: '/dashboard/messages' });
    logActivity(req, { kind: 'activity', actor: req.doctor.name, action: `Messaged ${patient.name}`, target: uhid, category: 'Message' });
    res.status(201).json(msg);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not send your message.' }); }
});

module.exports = router;
