import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Header from '../components/Header.jsx';
import { api } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useCatalog, rupee, Ic } from '../lib/journey.jsx';

// Sign in with mobile number + one-time code. No password. Every "Get a Second Opinion" button
// lands here when signed out; afterwards the patient carries on to where they were going.
export default function Login() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { session, finishLogin, setAuthOpen } = useAuth();
  const { byKey } = useCatalog();
  const svcKey = params.get('service') || '';
  const svc = svcKey ? byKey(svcKey) : null;
  // Only a path on this site: "//evil.com", "/\evil.com" or a full URL would send the patient
  // away after signing in (an open redirect someone could use in a fake login link).
  const asked = params.get('next') || '';
  const safeNext = /^\/(?![/\\])[^\s\\]*$/.test(asked) ? asked : '';
  const next = safeNext || (svc ? `/start?service=${svc.key}` : '/dashboard');

  const [target, setTarget] = useState('phone');   // what the server sends the code to: phone or email
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState('');
  const [sentOwner, setSentOwner] = useState('');   // the account's own email, when the number is already registered
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => { if (session) navigate(next, { replace: true }); }, [session, next, navigate]);
  useEffect(() => { api('/contact/otp/channel', { auth: false }).then((r) => setTarget(r.target || 'phone')).catch(() => {}); }, []);
  useEffect(() => { if (wait <= 0) return undefined; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const phoneOk = /^[6-9]\d{9}$/.test(phone);
  const emailOk = target !== 'email' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  const send = async () => {
    setTried(true); setErr('');
    if (!phoneOk || !emailOk) return;
    setBusy(true);
    try {
      const r = await api('/contact/otp/send', { method: 'POST', auth: false, body: JSON.stringify({ purpose: 'login', phone, email: target === 'email' ? email : undefined }) });
      setSent(true); setWait(30); setCode(''); setDevCode(r.devCode || ''); setSentOwner(r.sentTo || '');
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const verify = async () => {
    setErr('');
    if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code.'); return; }
    setBusy(true);
    try {
      const r = await api('/contact/otp/verify', { method: 'POST', auth: false, body: JSON.stringify({ phone, code }) });
      finishLogin(r.token, r.patient);
      navigate(next, { replace: true });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const sentTo = sentOwner ? `${sentOwner}, the email on your account` : target === 'email' ? email : `+91 ${phone}`;

  return (
    <>
      <Header />
      <main className="pj-page">
        <div className="pj-wrap pj-narrow">
          <div className="pj-stack" style={{ gap: 22 }}>
            <Link className="pj-back" to={svc ? `/services/${svc.slug}` : '/'}>{Ic.back}Back</Link>
            <div className="pj-stack-s">
              {svc && <span className="pj-eyebrow">{svc.name}</span>}
              <h1 className="pj-h1">{svc ? 'Sign in to start your case' : 'Sign in'}</h1>
              <p className="pj-soft" style={{ margin: 0 }}>We save your case as you go, so you can come back to it any time. No password needed.</p>
            </div>

            {svc && (
              <div className="pj-card mint pj-row pj-between">
                <span className="pj-stack-s" style={{ gap: 0 }}><strong>{svc.name}</strong><span className="pj-soft pj-small">Written report in {svc.time}</span></span>
                <strong style={{ fontSize: 24 }}>{rupee(svc.price)}</strong>
              </div>
            )}

            <form className="pj-card pj-stack" onSubmit={(e) => { e.preventDefault(); if (sent) verify(); else send(); }} noValidate>
              <div className="pj-field">
                <label htmlFor="phone">Mobile number</label>
                <div className="pj-prefix">
                  <span>+91</span>
                  <input id="phone" className={'pj-input' + (tried && !phoneOk ? ' err' : '')} type="tel" inputMode="numeric" maxLength={10} autoComplete="tel-national"
                    value={phone} onChange={(e) => { setPhone(e.target.value.replace(/\D/g, '').slice(0, 10)); setSent(false); }} />
                </div>
                {tried && !phoneOk && <span className="pj-err">Enter a 10-digit Indian mobile number.</span>}
                <span className="pj-hint">Use the number you want case updates on. Outside India? Message us and we will set you up.</span>
              </div>

              {target === 'email' && (
                <div className="pj-field">
                  <label htmlFor="em">Email for the code</label>
                  <input id="em" className={'pj-input' + (tried && !emailOk ? ' err' : '')} type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value.trim()); setSent(false); }} />
                  {tried && !emailOk && <span className="pj-err">Please enter a valid email address.</span>}
                  <span className="pj-hint">For now we send the code by email. Text messages are coming soon.</span>
                </div>
              )}

              {sent && (
                <div className="pj-field">
                  <label htmlFor="otp">Enter the 6-digit code sent to {sentTo}</label>
                  <input id="otp" className="pj-input pj-otp" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
                  <span className="pj-hint">
                    {wait > 0 ? `Resend in 0:${String(wait).padStart(2, '0')}` : <button type="button" className="pj-link" style={{ padding: 0, minHeight: 0 }} onClick={send}>Resend code</button>}
                    {devCode && <> · Test code: <strong>{devCode}</strong></>}
                  </span>
                </div>
              )}

              {err && <div className="pj-alert bad" role="alert">{err}</div>}
              <button className="pj-btn primary block" disabled={busy}>{busy ? 'Please wait…' : sent ? 'Verify and continue' : target === 'email' ? 'Send code' : 'Send code by SMS'}</button>
            </form>

            <p className="pj-muted pj-small" style={{ margin: 0 }}>
              By continuing you agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.
              {' '}Signed up with email before? <button type="button" className="pj-link" style={{ padding: 0, minHeight: 0, fontSize: 'inherit' }} onClick={() => setAuthOpen(true)}>Use email instead</button>
            </p>
          </div>
        </div>
      </main>
    </>
  );
}
