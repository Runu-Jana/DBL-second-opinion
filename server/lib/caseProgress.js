// Where a case stands, in the patient's words. Derived from the SecondOpinion row; nothing extra is stored.
// The six steps match the staff workflow: paid -> counsellor checks reports -> doctor assigned ->
// doctor writing -> DBL final check (admin approval) -> released.

const STEPS = [
  { key: 'received', label: 'Case received', sub: 'Payment confirmed' },
  { key: 'checked', label: 'Reports checked by DBL', sub: 'We make sure nothing is missing' },
  { key: 'assigned', label: 'Specialist assigned', sub: 'An oncologist for your cancer type' },
  { key: 'writing', label: 'Report being written', sub: 'The oncologist is reviewing your case' },
  { key: 'final', label: 'Final check by DBL', sub: 'Every report is checked before release' },
  { key: 'released', label: 'Report released', sub: 'On your dashboard and by email' },
];

// Cases a patient is still filling in or has not paid for.
const PRE_PAYMENT = ['Draft', 'Awaiting Payment'];
// Paid, but the patient has not yet sent the full details and reports (asked for after payment).
const DETAILS_NEEDED = 'Details Needed';
// Staff screens never see these: nothing to work on yet.
const NOT_STARTED = [...PRE_PAYMENT, DETAILS_NEEDED];
// Prisma filter: only cases that have entered the care pipeline (legacy rows have no status issue).
const LIVE_CASE = { status: { notIn: NOT_STARTED } };

// How many steps are complete (0-6). The current step is index `done` (if < 6).
function stepsDone(c) {
  if (!c) return 0;
  if (c.status === 'Delivered') return 6;
  if (PRE_PAYMENT.includes(c.status)) return 0;
  if (c.status === DETAILS_NEEDED) return 1;   // paid: "Case received" is done
  if (c.status === 'Pending Approval' || c.status === 'Opinion Ready') return 4;
  // Legacy cases (uploaded before payments existed) count as received.
  // Once a doctor is on the case, "writing" is the current step until it goes to final check.
  if (c.expert || c.assignedAt) return 3;
  return c.checkedAt ? 2 : 1;
}

function progress(c, now = new Date()) {
  const done = stepsDone(c);
  const delivered = c && c.status === 'Delivered';
  const late = !!(c && c.dueAt && !delivered && new Date(c.dueAt) < now && !PRE_PAYMENT.includes(c.status));
  let state; let headline;
  if (!c || c.status === 'Draft') { state = 'draft'; headline = 'Finish your case details'; }
  else if (c.status === 'Awaiting Payment') { state = 'unpaid'; headline = 'Waiting for payment'; }
  else if (c.status === DETAILS_NEEDED) { state = 'details'; headline = "Add the patient's details and reports"; }
  else if (delivered) { state = 'done'; headline = 'Your report is ready'; }
  else if (c.actionNeeded) { state = 'action'; headline = 'We need something from you'; }
  else if (late) { state = 'late'; headline = 'Your report is delayed'; }
  else {
    state = 'track';
    headline = ['Your case is received', 'We are checking your reports', 'We are checking your reports',
      'Your report is being written', 'Your report is in final check'][done] || 'Your case is in progress';
  }
  const chip = { draft: 'Not submitted', unpaid: 'Payment pending', details: 'Details needed', done: 'Report ready', action: 'Action needed', late: 'Running late', track: 'On track' }[state];
  return {
    state, chip, headline, late,
    stepsDone: done,
    currentStep: done < 6 ? done : null,
    steps: STEPS.map((s, i) => ({ ...s, done: i < done, current: i === done })),
  };
}

module.exports = { STEPS, PRE_PAYMENT, DETAILS_NEEDED, NOT_STARTED, LIVE_CASE, stepsDone, progress };
