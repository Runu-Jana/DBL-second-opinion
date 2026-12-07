import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../components/Header.jsx';
import { api, patientApi, getPatientToken } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import Picker from '../components/Picker.jsx';
import { useCatalog, rupee, Ic, CANCERS } from '../lib/journey.jsx';

const isPlaceholder = (n) => /^Patient \d{4}$/.test(String(n || ''));
const last10 = (p) => String(p || '').replace(/\D/g, '').slice(-10);
const PHONE_OK = /^[6-9]\d{9}$/;
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The short form before payment (client flow, 2026-12): only what we need to take the payment and
// reach the patient. The full details and reports are asked for after payment.
// Signed out, the number is confirmed with a one-time code before paying; that also signs them in,
// so the case is saved to their account and they can come back to it.
export default function QuickStart() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session, loading, finishLogin } = useAuth();
  const { byKey } = useCatalog();
  const svcKey = params.get('service') || 'so';
  const svc = byKey(svcKey);

  const [f, setF] = useState({ name: '', phone: '', email: '', cancerType: '' });
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState({});
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState('phone');   // where the code goes: phone (SMS/WhatsApp) or email
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState('');
  const [sentOwner, setSentOwner] = useState('');   // the account's own email, when the number is already registered
  const [wait, setWait] = useState(0);
  const [kase, setKase] = useState(null);
  // Set while signing in from this form: checkout opens the case itself, so the sign-in must not
  // open a second one at the same moment.
  const justSignedIn = useRef(false);

  useEffect(() => { api('/contact/otp/channel', { auth: false }).then((r) => setTarget(r.target || 'phone')).catch(() => {}); }, []);
  useEffect(() => { if (wait <= 0) return undefined; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  // Signed in: open (or resume) this service's unpaid case and fill in what we already know.
  useEffect(() => {
    if (!session || justSignedIn.current) return;
    setF((x) => ({
      ...x,
      name: x.name || (isPlaceholder(session.name) ? '' : session.name || ''),
      phone: last10(session.phone) || x.phone,
      email: x.email || session.email || '',
    }));
    patientApi('/cases', { method: 'POST', body: JSON.stringify({ service: svcKey }) })
      .then((c) => {
        // Already paid (e.g. back button after paying): go to the next step instead.
        if (c.paidAt) { navigate(c.status === 'Details Needed' ? `/dashboard/cases/${c.id}/details` : `/dashboard/cases/${c.id}`, { replace: true }); return; }
        setKase(c);
        if (c.termsAccepted) setTerms(true);
        setF((x) => ({ ...x, name: x.name || c.patientName || '', cancerType: x.cancerType || c.cancerType || '' }));
      })
      .catch((e) => setErr(e.message));
  }, [session, svcKey, navigate]);

  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); if (k === 'phone' || k === 'email') setSent(false); };

  // After the first Continue, errors follow the fields live: fixing a field clears its message
  // (browser autofill included), instead of staying red until the next press.
  const rules = () => {
    const e = {};
    if (f.name.trim().length < 2) e.name = "Please enter the patient's name.";
    if (!PHONE_OK.test(f.phone)) e.phone = 'Enter a 10-digit Indian mobile number.';
    if (!EMAIL_OK.test(f.email.trim())) e.email = 'Please enter a valid email address.';
    if (!f.cancerType) e.cancer = 'Choose the cancer type. Pick “Other / not sure” if unsure.';
    if (!terms) e.terms = 'Please accept the Terms and Refund policy.';
    return e;
  };
  useEffect(() => { if (tried) setErrors(rules()); }, [f, terms, tried]); // eslint-disable-line react-hooks/exhaustive-deps
  const check = () => {
    const e = rules();
    setTried(true); setErrors(e);
    return !Object.keys(e).length;
  };

  // Save the short form on the case and go to payment.
  const checkout = async (existing) => {
    const c = existing || await patientApi('/cases', { method: 'POST', body: JSON.stringify({ service: svcKey }) });
    if (c.paidAt) { navigate(`/dashboard/cases/${c.id}/details`, { replace: true }); return; }
    await patientApi(`/cases/${c.id}/checkout`, { method: 'POST', body: JSON.stringify({ name: f.name.trim(), email: f.email.trim(), cancerType: f.cancerType, terms: true }) });
    navigate(`/pay/${c.id}`);
  };

  const sendCode = async () => {
    const r = await api('/contact/otp/send', { method: 'POST', auth: false, body: JSON.stringify({ purpose: 'login', name: f.name.trim(), phone: f.phone, email: f.email.trim() }) });
    setSent(true); setWait(30); setCode(''); setDevCode(r.devCode || ''); setSentOwner(r.sentTo || '');
  };

  const submit = async (e) => {
    e.preventDefault();
    setErr('');
    if (!check()) return;
    setBusy(true);
    try {
      if (session) { await checkout(kase); return; }
      if (!sent) { await sendCode(); return; }
      if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code.'); return; }
      const r = await api('/contact/otp/verify', { method: 'POST', auth: false, body: JSON.stringify({ phone: f.phone, code }) });
      justSignedIn.current = true;
      finishLogin(r.token, r.patient);
      await checkout(null);
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const resend = async () => { setErr(''); try { await sendCode(); } catch (ex) { setErr(ex.message); } };

  if (loading && getPatientToken() && !session) return (<><Header /><main className="pj-page"><div className="route-loading" role="status" aria-label="Loading"><span className="route-spinner" /></div></main></>);

  const E = (k) => (errors[k] ? <span className="pj-err">{errors[k]}</span> : null);
  const cls = (k, base) => base + (errors[k] ? ' err' : '');
  const sentTo = sentOwner ? `${sentOwner}, the email on your existing account` : target === 'email' ? f.email.trim() : `+91 ${f.phone}`;
  const label = busy ? 'Please wait…'
    : session ? `Continue to payment · ${rupee(svc.price)}`
      : sent ? `Verify and pay ${rupee(svc.price)}`
        : 'Continue';

  return (
    <>
      <Header />
      <main className="pj-page">
        <div className="pj-wrap pj-narrow">
          <div className="pj-stack" style={{ gap: 22 }}>
            <Link className="pj-back" to={`/services/${svc.slug}`}>{Ic.back}Back</Link>
            <div className="pj-stack-s">
              <span className="pj-eyebrow">{svc.name}</span>
              <h1 className="pj-h1">Start your case</h1>
              <p className="pj-soft" style={{ margin: 0 }}>Just the basics now. After payment, you add the patient&apos;s full details and upload the reports.</p>
            </div>

            <div className="pj-card mint pj-row pj-between">
              <span className="pj-stack-s" style={{ gap: 0 }}><strong>{svc.name}</strong><span className="pj-soft pj-small">Written report in {svc.time}</span></span>
              <strong style={{ fontSize: 24 }}>{rupee(svc.price)}</strong>
            </div>

            <form className="pj-card pj-stack" onSubmit={submit} noValidate>
              <div className="pj-field"><label htmlFor="q-name">Patient&apos;s full name</label>
                <input id="q-name" className={cls('name', 'pj-input')} autoComplete="name" value={f.name} onChange={set('name')} />
                {E('name') || <span className="pj-hint">Asking for a family member? Enter the patient&apos;s name.</span>}</div>

              <div className="pj-field"><label htmlFor="q-phone">WhatsApp number</label>
                <div className="pj-prefix"><span>+91</span>
                  <input id="q-phone" className={cls('phone', 'pj-input')} type="tel" inputMode="numeric" maxLength={10} autoComplete="tel-national"
                    value={f.phone} readOnly={!!session} onChange={(e) => { setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) }); setSent(false); }} />
                </div>
                {E('phone') || <span className="pj-hint">{session ? 'The number you signed in with. Case updates come here.' : 'We send case updates here.'}</span>}</div>

              <div className="pj-field"><label htmlFor="q-email">Email</label>
                <input id="q-email" className={cls('email', 'pj-input')} type="email" autoComplete="email" value={f.email} onChange={set('email')} />
                {E('email') || <span className="pj-hint">For your receipt and the final report.</span>}</div>

              <div className="pj-field"><label htmlFor="q-cancer">Cancer type</label>
                <Picker id="q-cancer" value={f.cancerType} onChange={set('cancerType')} options={CANCERS} placeholder="Choose cancer type" invalid={!!errors.cancer} searchable />{E('cancer')}</div>

              <label className="pj-check">
                <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
                <span>I agree to the <Link to="/terms" target="_blank">Terms</Link>, the <Link to="/refund-policy" target="_blank">Refund policy</Link> and the <Link to="/privacy" target="_blank">Privacy policy</Link>.</span>
              </label>
              {E('terms')}

              {!session && sent && (
                <div className="pj-field">
                  <label htmlFor="q-otp">Enter the 6-digit code sent to {sentTo}</label>
                  <input id="q-otp" className="pj-input pj-otp" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                  <span className="pj-hint">
                    {wait > 0 ? `Resend in 0:${String(wait).padStart(2, '0')}` : <button type="button" className="pj-link" style={{ padding: 0, minHeight: 0 }} onClick={resend}>Resend code</button>}
                    {devCode && <> · Test code: <strong>{devCode}</strong></>}
                  </span>
                </div>
              )}

              {err && <div className="pj-alert bad" role="alert">{err}</div>}
              <button className="pj-btn primary block" disabled={busy}>{label}</button>
              {!session && !sent && <span className="pj-muted pj-small" style={{ textAlign: 'center' }}>We will send a code to {target === 'email' ? 'your email' : 'your number'} to confirm it&apos;s you.</span>}
            </form>

            <ol className="pj-stack-s pj-soft pj-small" style={{ margin: 0, paddingLeft: 20 }}>
              <li>Your details (this page)</li>
              <li>Pay {rupee(svc.price)}</li>
              <li>Add the patient&apos;s full details and upload the reports</li>
              <li>Your written report within {svc.time} of that</li>
            </ol>
          </div>
        </div>
      </main>
    </>
  );
}
