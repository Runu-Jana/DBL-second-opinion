// Attacks found in the December 2026 security review, each tried against the running server.
// Every check here must stay refused.
(async () => {
  const ROOT = process.cwd();
  const jwt = require(ROOT + '/node_modules/jsonwebtoken');
  const bcrypt = require(ROOT + '/node_modules/bcryptjs');
  const { PrismaClient } = require(ROOT + '/node_modules/@prisma/client');
  const prisma = new PrismaClient();
  const B = 'http://localhost:5500/api';
  const S = 't';

  let pass = 0, fail = 0;
  const check = (n, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : `  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`}`);
  };
  const call = async (m, p, token, body, headers = {}) => {
    const r = await fetch(B + p, { method: m, headers: { 'Content-Type': 'application/json', ...headers, ...(token ? { Authorization: 'Bearer ' + token } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const stamp = Date.now();
  const made = { patients: [], invoices: [] };
  try {
    console.log('--- a report-share link is not an admin login ---');
    const share = jwt.sign({ kind: 'report-share', caseId: 1 }, S, { expiresIn: '1h' });
    check('share link refused on admin patient list', (await call('GET', '/patients', share)).status, 403);
    check('share link refused on admin billing', (await call('GET', '/invoices', share)).status, 403);
    check('share link cannot read the admin notification feed', (await call('GET', '/notifications/mine', share)).status, 403);
    const reset = jwt.sign({ id: 1, email: 'x@y.z', purpose: 'pwreset' }, S, { expiresIn: '1h' });
    check('reset link refused as admin', (await call('GET', '/patients', reset)).status, 403);

    console.log('\n--- signing up with someone else\'s email does not take over their account ---');
    const victimEmail = `victim${stamp}@example.com`;
    const victim = await prisma.patient.create({ data: { name: `Victim ${stamp}`, email: victimEmail, uhid: `DBLV${String(stamp).slice(-6)}`, status: 'New Patient' } });
    made.patients.push(victim.id);
    const take = await call('POST', '/auth/patient-signup', null, { name: 'Attacker', email: victimEmail, password: 'attacker-pass' });
    check('signup with a password-less account\'s email is refused', [take.status, !!take.body.token], [409, false]);
    check('  no password was set on the account', (await prisma.patient.findUnique({ where: { id: victim.id } })).password, null);

    console.log('\n--- a password-reset link works once ---');
    const forgot = await call('POST', '/auth/patient-forgot', null, { email: victimEmail }, { Origin: 'https://evil.example' });
    if (forgot.body.devResetUrl) {
      check('reset link does not point at the requester\'s Origin', forgot.body.devResetUrl.startsWith('https://evil.example'), false);
      const token = new URL(forgot.body.devResetUrl, 'http://x').searchParams.get('token');
      const first = await call('POST', '/auth/patient-reset', null, { token, password: 'first-pass-1' });
      const second = await call('POST', '/auth/patient-reset', null, { token, password: 'second-pass-2' });
      check('first use sets the password', first.status, 200);
      check('second use of the same link refused', second.status, 400);
    } else {
      console.log('SKIP  reset link checks (email is configured, no dev link returned)');
    }

    console.log('\n--- the patient portal never matches records by name ---');
    const shared = `Same Name ${stamp}`;
    const owner = await prisma.patient.create({ data: { name: shared, uhid: `DBLO${String(stamp).slice(-6)}`, status: 'New Patient' } });
    const other = await prisma.patient.create({ data: { name: shared, uhid: `DBLN${String(stamp).slice(-6)}`, status: 'New Patient' } });
    made.patients.push(owner.id, other.id);
    const inv = await prisma.invoice.create({ data: { patientName: shared, patientUhid: owner.uhid, service: 'Test', amount: 1, status: 'Paid' } });
    made.invoices.push(inv.id);
    const otherTok = jwt.sign({ id: other.id, uhid: other.uhid, name: shared, role: 'patient' }, S, { expiresIn: '1h' });
    const seen = (await call('GET', '/portal/invoices', otherTok)).body;
    check('a namesake does not see another patient\'s invoice', Array.isArray(seen) && seen.some((x) => x.id === inv.id), false);
    const ownerTok = jwt.sign({ id: owner.id, uhid: owner.uhid, name: shared, role: 'patient' }, S, { expiresIn: '1h' });
    const mine = (await call('GET', '/portal/invoices', ownerTok)).body;
    check('  the owner still sees it', Array.isArray(mine) && mine.some((x) => x.id === inv.id), true);

    console.log('\n--- browser security headers ---');
    const page = await fetch('http://localhost:5500/');
    const csp = page.headers.get('content-security-policy') || '';
    check('CSP limits scripts to this site and Razorpay', /script-src 'self' https:\/\/checkout\.razorpay\.com/.test(csp), true);
    check('CSP blocks plugins', csp.includes("object-src 'none'"), true);
  } catch (e) {
    fail++; console.log('FAIL  threw:', e.message);
  } finally {
    await prisma.invoice.deleteMany({ where: { id: { in: made.invoices } } });
    await prisma.patient.deleteMany({ where: { id: { in: made.patients } } });
    await prisma.$disconnect();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
