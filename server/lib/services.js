// The services a patient can buy through the self-serve journey. One place for price, turnaround and
// the intake checklist, so the server never trusts a price sent by the browser.
// `visible: false` services are built and payable but not shown on the site (client decision 2026-11).

const SERVICES = {
  so: {
    key: 'so', slug: 'second-opinion', prefix: 'SO', visible: true,
    name: 'Cancer Second Opinion', short: 'Second Opinion',
    price: 7999, workingDays: 5, time: '5 working days',
    minDocs: 1, maxQuestion: 1000,
    docs: [
      { type: 'biopsy', label: 'Biopsy / histopathology report' },
      { type: 'scan', label: 'Scan reports (CT, PET-CT, MRI)' },
      { type: 'blood', label: 'Recent blood reports' },
      { type: 'plan', label: 'Current treatment plan or prescription' },
      { type: 'genetic', label: 'Genetic or molecular tests (if done)' },
    ],
    qLabel: 'What would you like the oncologist to look at?',
    qHint: 'e.g. Is chemotherapy needed for this report? Are there other options?',
  },
  tpr: {
    key: 'tpr', slug: 'plan-review', prefix: 'TPR', visible: false,
    name: 'Treatment Plan Review', short: 'Plan Review',
    price: 2999, workingDays: 2, time: '48 hours',
    minDocs: 1, maxQuestion: 1000,
    docs: [
      { type: 'plan', label: 'Treatment plan or prescription' },
      { type: 'biopsy', label: 'Biopsy / histopathology report' },
      { type: 'scan', label: 'Scan reports the plan is based on' },
    ],
    qLabel: 'What worries you about this plan?',
    qHint: 'e.g. Is this much chemotherapy needed for this stage?',
  },
  cmd: {
    key: 'cmd', slug: 'clear-my-doubt', prefix: 'CMD', visible: false,
    name: 'Clear My Doubt', short: 'Clear My Doubt',
    price: 499, workingDays: 1, time: '24 hours',
    minDocs: 0, maxQuestion: 500,
    docs: [{ type: 'prescription', label: 'Prescription or report (optional)' }],
    qLabel: 'Your question',
    qHint: 'One specific question works best.',
  },
};

const DOC_TYPES = ['biopsy', 'scan', 'blood', 'plan', 'genetic', 'prescription', 'other'];

const getService = (key) => SERVICES[key] || null;

// Add n working days (Mon-Fri) to a date. Public holidays are not counted yet.
function addWorkingDays(from, n) {
  const d = new Date(from);
  let left = n;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay();
    if (day !== 0 && day !== 6) left -= 1;
  }
  return d;
}

module.exports = { SERVICES, DOC_TYPES, getService, addWorkingDays };
