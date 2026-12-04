// A paid case enters the care pipeline once the patient has sent the full details and reports.
// That is when the turnaround clock starts (client decision 2026-12): the team cannot begin
// before the reports are in, so the due date counts from here, not from payment.
const prisma = require('../db');
const { logActivity } = require('./audit');
const { notifyPatient, notifyCounsellors } = require('./notify');
const { sendCaseConfirmation } = require('./email');
const { getService, SERVICES, addWorkingDays } = require('./services');

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shortDate = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
const siteUrl = () => process.env.PUBLIC_URL || 'https://www.dblhealthcare.com';

// Paid + details complete -> Awaiting Review. Safe to call twice: only the call that sets
// dueAt does the follow-up work. Returns the fresh row.
async function startReview(kase) {
  const svc = getService(kase.service) || SERVICES.so;
  const dueAt = addWorkingDays(new Date(), svc.workingDays);
  const claimed = await prisma.secondOpinion.updateMany({
    where: { id: kase.id, dueAt: null, paidAt: { not: null } },
    data: { status: 'Awaiting Review', dueAt },
  });
  const fresh = await prisma.secondOpinion.findUnique({ where: { id: kase.id } });
  if (!claimed.count) return fresh;

  // Its reports now join the counsellor queue.
  await prisma.report.updateMany({ where: { caseId: kase.id, status: 'Draft' }, data: { status: 'Pending Review' } });
  await notifyPatient(kase.patientUhid, { kind: 'case', title: 'Thank you. Your case is with DBL.',
    body: `${svc.name} · ${kase.caseNo}. Your report is due by ${shortDate(dueAt)}.`, link: `/dashboard/cases/${kase.id}` });
  await notifyCounsellors({ kind: 'case', title: `New case ready: ${fresh.patientName}`,
    body: `${svc.name} · ${kase.caseNo} · due ${shortDate(dueAt)}. Please check the reports.`, link: null });
  logActivity(null, { kind: 'activity', actor: fresh.patientName, action: `Sent full details for ${kase.caseNo}`, target: kase.caseNo, category: 'Case' });
  const patient = await prisma.patient.findFirst({ where: { uhid: kase.patientUhid } });
  sendCaseConfirmation({ to: patient && patient.email, name: fresh.patientName, caseNo: kase.caseNo, service: svc.name, amount: fresh.amount || svc.price,
    due: shortDate(dueAt), url: `${siteUrl()}/dashboard/cases/${kase.id}` })
    .catch((e) => console.error('case confirmation email failed:', e.message));
  return fresh;
}

module.exports = { startReview, shortDate, siteUrl };
