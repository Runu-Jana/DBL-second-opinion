import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Header from '../components/Header.jsx';
import { api, patientApi, getPatientToken } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { rupee, Ic, shortDate, Tracker, useCatalog } from '../lib/journey.jsx';

import { WHATSAPP_NUMBER } from '../components/JourneyBits.jsx';
const WHATSAPP = `https://wa.me/${WHATSAPP_NUMBER}`;
const METHODS = [
  ['upi', 'UPI', 'Google Pay, PhonePe, Paytm or any UPI app'],
  ['card', 'Debit or credit card', 'Visa, Mastercard, RuPay, international cards'],
  ['netbanking', 'Netbanking', 'All major Indian banks'],
];

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = resolve; s.onerror = () => reject(new Error('Could not load the payment window. Check your connection and try again.'));
    document.body.appendChild(s);
  });
}

function useCase(id) {
  const { session, loading } = useAuth();
  const navigate = useNavigate();
  const [kase, setKase] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (loading && getPatientToken()) return;
    if (!session) { navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`, { replace: true }); return; }
    patientApi(`/cases/${id}`).then(setKase).catch((e) => setErr(e.message));
  }, [id, session, loading, navigate]);
  return { kase, setKase, err };
}

const Loading = () => (<><Header /><main className="pj-page"><div className="route-loading" role="status" aria-label="Loading"><span className="route-spinner" /></div></main></>);

// Review and pay, straight after the short form (client flow, 2026-12); the full details and
// reports come after payment. UPI first (most patients), then card, then netbanking — via Razorpay.
export default function Pay() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { kase, err: loadErr } = useCase(id);
  const [cfg, setCfg] = useState(null);
  const [method, setMethod] = useState('upi');
  const [paying, setPaying] = useState(false);
  const [err, setErr] = useState('');
  const { byKey } = useCatalog();

  useEffect(() => { api('/payments/config', { auth: false }).then(setCfg).catch(() => setCfg({ live: false, testPay: false })); }, []);
  useEffect(() => {
    if (!kase) return;
    if (kase.paidAt) navigate(`/paid/${kase.id}`, { replace: true });
    else if (kase.status === 'Draft') navigate(`/start?service=${kase.service}`, { replace: true });
  }, [kase, navigate]);

  if (loadErr) return (<><Header /><main className="pj-page"><div className="pj-wrap pj-narrow"><div className="pj-alert bad">{loadErr}</div></div></main></>);
  if (!kase || !cfg) return <Loading />;

  const done = () => navigate(`/paid/${kase.id}`);

  const pay = async () => {
    setErr(''); setPaying(true);
    try {
      if (!cfg.live) {
        if (!cfg.testPay) throw new Error('Online payment is not set up yet. Please message us on WhatsApp and we will help you pay.');
        return;   // test mode: the "approve" button below completes it
      }
      const order = await patientApi(`/payments/cases/${kase.id}/order`, { method: 'POST' });
      await loadCheckout();
      const rz = new window.Razorpay({
        key: order.keyId, order_id: order.orderId, amount: order.amount, currency: order.currency,
        name: order.name, description: order.description, prefill: { ...order.prefill, method },
        theme: { color: '#0e9f8e' },
        handler: async (resp) => {
          try {
            await patientApi(`/payments/cases/${kase.id}/verify`, { method: 'POST', body: JSON.stringify({ ...resp, method }) });
            done();
          } catch (e) { setErr(e.message); setPaying(false); }
        },
        modal: { ondismiss: () => setPaying(false) },
      });
      rz.on('payment.failed', (r) => { setErr((r.error && r.error.description) || 'The payment did not go through. You have not been charged.'); setPaying(false); });
      rz.open();
    } catch (e) { setErr(e.message); setPaying(false); }
  };

  const approveTest = async () => {
    try { await patientApi(`/payments/cases/${kase.id}/test-pay`, { method: 'POST', body: JSON.stringify({ method }) }); done(); }
    catch (e) { setErr(e.message); }
  };

  const wait = { upi: `Approve ${rupee(kase.price)} in your UPI app…`, card: 'Completing card verification…', netbanking: 'Waiting for your bank…' }[method];
  return (
    <>
      <Header />
      <main className="pj-page">
        <div className="pj-wrap">
          <div className="pj-split">
            <div className="pj-stack" style={{ gap: 20 }}>
              <Link className="pj-back" to={`/start?service=${kase.service}`}>{Ic.back}Edit your details</Link>
              <div className="pj-stack-s"><span className="pj-eyebrow">{kase.serviceName}</span><h1 className="pj-h1">Review and pay</h1></div>
              <div className="pj-card pj-stack">
                <h2>Your case</h2>
                <dl className="pj-kv">
                  <div><dt>Case ID</dt><dd>{kase.caseNo}</dd></div>
                  <div><dt>Patient</dt><dd>{kase.patientName || '—'}</dd></div>
                  <div><dt>Cancer type</dt><dd>{kase.cancerType || '—'}</dd></div>
                </dl>
                <p className="pj-hint" style={{ margin: 0 }}>After payment you add the patient&apos;s full details and upload the reports.</p>
              </div>
            </div>
            <aside className="pj-card lift pj-stack pj-sticky">
              <div className="pj-stack-s">
                <div className="pj-sumline"><span className="pj-soft">{kase.serviceName}</span><span>{rupee(kase.price)}</span></div>
                <div className="pj-sumline"><span className="pj-soft">Report due</span><span>{byKey(kase.service).time} after your reports</span></div>
                <div style={{ height: 1, background: 'var(--line)', margin: '6px 0' }} />
                <div className="pj-sumline" style={{ alignItems: 'baseline' }}><strong>Total</strong><span className="pj-price">{rupee(kase.price)}</span></div>
              </div>
              <fieldset style={{ border: 0, margin: 0, padding: 0 }} className="pj-stack-s">
                <legend className="pj-label" style={{ paddingBottom: 8 }}>Pay with</legend>
                {METHODS.map(([k, t, d]) => (
                  <label className="pj-payopt" key={k}>
                    <input type="radio" name="pm" value={k} checked={method === k} onChange={() => setMethod(k)} />
                    <span className="pj-stack-s" style={{ gap: 0 }}><strong>{t}</strong><span className="pj-muted pj-small">{d}</span></span>
                  </label>
                ))}
              </fieldset>
              {err && <div className="pj-alert bad" role="alert">{err}</div>}
              {paying && !cfg.live && cfg.testPay ? (
                <div className="pj-alert warn" role="status">
                  <strong>{wait}</strong>
                  <span className="pj-small">Test mode: Razorpay keys are not set on this server.</span>
                  <button type="button" className="pj-btn primary block" onClick={approveTest}>Test: approve payment</button>
                </div>
              ) : (
                <button type="button" className="pj-btn primary block" onClick={pay} disabled={paying}>{paying ? 'Opening payment…' : `Pay ${rupee(kase.price)}`}</button>
              )}
              <span className="pj-row pj-muted pj-small" style={{ gap: 8, flexWrap: 'nowrap' }}>{Ic.lock}<span>Secure payment by Razorpay. See our <Link to="/refund-policy" target="_blank" style={{ color: 'var(--teal-dark)', fontWeight: 700 }}>refund policy</Link>.</span></span>
              <a className="pj-small" style={{ textAlign: 'center', fontWeight: 700, color: 'var(--teal-dark)' }} href={WHATSAPP} target="_blank" rel="noopener noreferrer">Need help? WhatsApp us</a>
            </aside>
          </div>
        </div>
      </main>
    </>
  );
}

// Payment received: case ID, due date, what happens next, one way forward.
export function Paid() {
  const { id } = useParams();
  const { kase, err } = useCase(id);
  const { byKey } = useCatalog();
  if (err) return (<><Header /><main className="pj-page"><div className="pj-wrap pj-narrow"><div className="pj-alert bad">{err}</div></div></main></>);
  if (!kase) return <Loading />;
  if (!kase.paidAt) return (<><Header /><main className="pj-page"><div className="pj-wrap pj-narrow"><div className="pj-card pj-stack pj-empty"><h1 className="pj-h1">Not paid yet</h1><Link className="pj-btn primary" to={`/pay/${kase.id}`}>Go to payment</Link></div></div></main></>);
  // Paid after the short form: the full details and reports come next.
  if (kase.status === 'Details Needed') return (
    <>
      <Header />
      <main className="pj-page">
        <div className="pj-wrap" style={{ maxWidth: 780 }}>
          <div className="pj-stack" style={{ gap: 22, alignItems: 'center', textAlign: 'center' }}>
            <span className="pj-icon-round big">{Ic.check}</span>
            <h1 className="pj-h1">Payment received. One more step.</h1>
            <p className="pj-soft" style={{ margin: 0, fontSize: '1.1rem' }}>Now add the patient&apos;s details and upload the reports. Your written report arrives within <strong style={{ color: 'var(--ink)' }}>{byKey(kase.service).time}</strong> of that.</p>
            <div className="pj-card" style={{ width: '100%', textAlign: 'left' }}>
              <dl className="pj-kv">
                <div><dt>Case ID</dt><dd>{kase.caseNo}</dd></div>
                <div><dt>Service</dt><dd>{kase.serviceName}</dd></div>
                <div><dt>Paid</dt><dd>{rupee(kase.price)}</dd></div>
                <div><dt>Receipt</dt><dd>By email and in your Profile</dd></div>
              </dl>
            </div>
            <Link className="pj-btn primary block" to={`/dashboard/cases/${kase.id}/details`}>Add details and reports</Link>
            <span className="pj-muted pj-small">You can also do this later from My Cases.</span>
          </div>
        </div>
      </main>
    </>
  );
  return (
    <>
      <Header />
      <main className="pj-page">
        <div className="pj-wrap" style={{ maxWidth: 780 }}>
          <div className="pj-stack" style={{ gap: 22, alignItems: 'center', textAlign: 'center' }}>
            <span className="pj-icon-round big">{Ic.check}</span>
            <h1 className="pj-h1">Payment received. Your case is with DBL.</h1>
            <p className="pj-soft" style={{ margin: 0, fontSize: '1.1rem' }}>Your {kase.serviceName} is due by <strong style={{ color: 'var(--ink)' }}>{shortDate(kase.dueAt)}</strong>. We will keep you updated here and by email.</p>
            <div className="pj-card" style={{ width: '100%', textAlign: 'left' }}>
              <dl className="pj-kv">
                <div><dt>Case ID</dt><dd>{kase.caseNo}</dd></div>
                <div><dt>Service</dt><dd>{kase.serviceName}</dd></div>
                <div><dt>Paid</dt><dd>{rupee(kase.price)}</dd></div>
                <div><dt>Receipt</dt><dd>In your Profile</dd></div>
              </dl>
            </div>
            <div className="pj-card pj-stack" style={{ width: '100%', textAlign: 'left' }}>
              <h2>What happens next</h2>
              <Tracker progress={kase.progress} limit={4} />
            </div>
            <Link className="pj-btn primary block" to={`/dashboard/cases/${kase.id}`}>Go to My Cases</Link>
          </div>
        </div>
      </main>
    </>
  );
}
