import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Header from '../components/Header.jsx';
import { patientApi, getPatientToken } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import Picker from '../components/Picker.jsx';
import { useCatalog, Ic, CANCERS, STAGES } from '../lib/journey.jsx';

const LABELS = ['Patient', 'Reports', 'Concern', 'Review'];
const TITLES = ['About the patient', 'Your reports', 'Your concern', 'Review and send'];
const SEXES = ['Female', 'Male', 'Other'];

// After payment: the full details and reports, in four short steps. The case is saved on the
// server after every step, so the patient can close the tab and pick up where they left off.
// Sending it puts the case with the DBL team and starts the turnaround clock.
export default function CaseDetailsForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { session, loading, refreshSession } = useAuth();
  const { byKey } = useCatalog();
  const svcKey = 'so';

  const [kase, setKase] = useState(null);
  const [f, setF] = useState({ name: '', age: '', sex: '', cancerType: '', stage: 'Not sure', hospital: '', treatment: '', question: '' });
  const [consent, setConsent] = useState([false, false, false]);
  const [step, setStep] = useState(1);
  const [errors, setErrors] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState('');
  const fileRef = useRef(null);
  const pendingType = useRef('other');
  const topRef = useRef(null);

  const svc = byKey(kase ? kase.service : svcKey);

  // Signed out -> sign in first, then come back here.
  useEffect(() => {
    if (loading && getPatientToken()) return;
    if (!session) navigate(`/login?next=${encodeURIComponent(`/dashboard/cases/${id}/details`)}`, { replace: true });
  }, [session, loading, id, navigate]);

  // Load the paid case.
  useEffect(() => {
    if (!session) return;
    patientApi(`/cases/${id}`)
      .then((c) => {
        // Not paid yet -> the short form / payment; already sent -> its progress page.
        if (c.status === 'Draft') { navigate(`/start?service=${c.service}`, { replace: true }); return; }
        if (c.status === 'Awaiting Payment') { navigate(`/pay/${c.id}`, { replace: true }); return; }
        if (c.status !== 'Details Needed') { navigate(`/dashboard/cases/${c.id}`, { replace: true }); return; }
        setKase(c);
        setF({ name: c.patientName || '', age: c.patientAge ? String(c.patientAge) : '', sex: c.patientSex || '', cancerType: c.cancerType || '', stage: c.stage || 'Not sure', hospital: c.hospital || '', treatment: c.treatment || '', question: c.question || '' });
        if (c.consented) setConsent([true, true, true]);
        // Coming back later: open the first step that still needs something.
        const minDocs = c.service === 'cmd' ? 0 : 1;
        if (!c.patientName || !c.patientAge || !c.patientSex || !c.cancerType) setStep(1);
        else if (c.files.length < minDocs) setStep(2);
        else if ((c.question || '').trim().length < 20) setStep(3);
        else setStep(4);
      })
      .catch((e) => setErr(e.message));
  }, [session, id, navigate]);

  // Editing a field clears its message (they come from the server, so they cannot re-check live).
  const unerr = (k) => setErrors((x) => { if (!x[k]) return x; const y = { ...x }; delete y[k]; return y; });
  const set = (k) => (e) => { setF({ ...f, [k]: e.target ? e.target.value : e }); unerr(k === 'cancerType' ? 'cancer' : k); };
  const go = (n) => { setStep(n); setErrors({}); setErr(''); };
  // Each step starts at the top, where the progress bar and heading are.
  useEffect(() => { window.scrollTo(0, 0); }, [step]);

  const payload = () => {
    if (step === 1) return { name: f.name, age: f.age === '' ? null : Number(f.age), sex: f.sex, cancerType: f.cancerType, stage: f.stage, hospital: f.hospital, treatment: f.treatment };
    if (step === 3) return { question: f.question };
    return {};
  };

  const next = async () => {
    if (!kase) return;
    setBusy(true); setErr('');
    try {
      if (step < 4) {
        const r = await patientApi(`/cases/${kase.id}`, { method: 'PATCH', body: JSON.stringify({ step, ...payload() }) });
        setKase(r);
        if (Object.keys(r.errors || {}).length) { setErrors(r.errors); window.scrollTo(0, 0); return; }
        if (step === 1) refreshSession();   // the account may have just got its real name
        go(step + 1);
      } else {
        if (!consent.every(Boolean)) { setErrors({ consent: 'Please tick all three boxes.' }); return; }
        await patientApi(`/cases/${kase.id}`, { method: 'PATCH', body: JSON.stringify({ consent: true }) });
        try {
          await patientApi(`/cases/${kase.id}/submit`, { method: 'POST' });
          navigate(`/dashboard/cases/${kase.id}?sent=1`);
        } catch (e) {
          // Something earlier is incomplete: jump back to the first step with a problem.
          const r = await patientApi(`/cases/${kase.id}`, { method: 'PATCH', body: JSON.stringify({ step: 4 }) });
          const es = r.errors || {};
          setErrors(es);
          const back = (es.name || es.age || es.sex || es.cancer) ? 1 : es.files ? 2 : es.question ? 3 : 4;
          if (back !== 4) { setStep(back); setErr(e.message); } else setErr(e.message);
        }
      }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const pick = (type) => { pendingType.current = type; if (fileRef.current) { fileRef.current.value = ''; fileRef.current.click(); } };
  const onFiles = async (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length || !kase) return;
    setUploading(pendingType.current); setErr('');
    try {
      const fd = new FormData();
      fd.append('docType', pendingType.current);
      files.forEach((file) => fd.append('reports', file));
      const r = await patientApi(`/cases/${kase.id}/files`, { method: 'POST', body: fd });
      setKase(r); setErrors({});
    } catch (ex) { setErr(ex.message); } finally { setUploading(''); }
  };
  const removeFile = async (id) => {
    try { setKase(await patientApi(`/cases/${kase.id}/files/${id}`, { method: 'DELETE' })); } catch (ex) { setErr(ex.message); }
  };

  if (!session || (!kase && !err)) return (<><Header /><main className="pj-page"><div className="route-loading" role="status" aria-label="Loading"><span className="route-spinner" /></div></main></>);

  const files = kase ? kase.files : [];
  const n = Object.keys(errors).length;
  const E = (k) => errors[k] ? <span className="pj-err">{errors[k]}</span> : null;
  const cls = (k, base) => base + (errors[k] ? ' err' : '');

  let body = null;
  if (step === 1) {
    body = (
      <div className="pj-card pj-stack">
        <p className="pj-hint" style={{ margin: 0 }}>Asking for a family member? Enter the patient&apos;s details.</p>
        <div className="pj-field"><label htmlFor="f-name">Patient&apos;s full name</label>
          <input id="f-name" className={cls('name', 'pj-input')} autoComplete="name" value={f.name} onChange={set('name')} />{E('name')}</div>
        <div className="pj-grid2">
          <div className="pj-field"><label htmlFor="f-age">Age</label>
            <input id="f-age" className={cls('age', 'pj-input')} type="number" inputMode="numeric" min={1} max={120} value={f.age} onChange={set('age')} />{E('age')}</div>
          <div className="pj-field"><span className="pj-label" id="l-sex">Sex</span>
            <div className="pj-pills" role="group" aria-labelledby="l-sex">
              {SEXES.map((x) => <button type="button" key={x} className="pj-pill" aria-pressed={f.sex === x} onClick={() => { setF({ ...f, sex: x }); unerr('sex'); }}>{x}</button>)}
            </div>{E('sex')}</div>
        </div>
        <div className="pj-field"><label htmlFor="f-cancer">Cancer type</label>
          <Picker id="f-cancer" value={f.cancerType} onChange={set('cancerType')} options={CANCERS} placeholder="Choose cancer type" invalid={!!errors.cancer} searchable />{E('cancer')}</div>
        <div className="pj-grid2">
          <div className="pj-field"><label htmlFor="f-stage">Stage <span className="pj-opt">(optional)</span></label>
            <Picker id="f-stage" value={f.stage} onChange={set('stage')} options={STAGES} /></div>
          <div className="pj-field"><label htmlFor="f-hosp">Treating hospital <span className="pj-opt">(optional)</span></label>
            <input id="f-hosp" className="pj-input" value={f.hospital} onChange={set('hospital')} /></div>
        </div>
        <div className="pj-field"><label htmlFor="f-treat">Treatment advised so far <span className="pj-opt">(optional)</span></label>
          <input id="f-treat" className="pj-input" placeholder="e.g. surgery, then chemotherapy" value={f.treatment} onChange={set('treatment')} /></div>
      </div>
    );
  } else if (step === 2) {
    body = (
      <div className="pj-card pj-stack">
        <h2>{svc.minDocs ? 'Upload your reports' : 'Add a document (optional)'}</h2>
        <p className="pj-hint" style={{ margin: 0 }}>Photos or PDFs. Tap each type you have. Upload what you have; we will ask if anything is missing.</p>
        <div className="pj-doctypes">
          {svc.docs.map((d) => {
            const has = files.some((x) => x.docType === d.type);
            return (
              <div className="pj-doctype" key={d.type}>
                <span>{d.label}</span>
                {uploading === d.type ? <span className="pj-muted">Uploading…</span>
                  : has ? <span className="pj-row" style={{ gap: 4 }}><span className="pj-done">✓ Added</span><button type="button" className="pj-link" onClick={() => pick(d.type)}>Add more</button></span>
                    : <button type="button" className="pj-btn ghost" style={{ minHeight: 44, padding: '0 16px' }} onClick={() => pick(d.type)}>Add</button>}
              </div>
            );
          })}
        </div>
        {files.length > 0 && (
          <div className="pj-stack-s">
            {files.map((x) => (
              <div className="pj-file" key={x.id}><span>{Ic.doc}{x.name}</span><button type="button" className="pj-link" onClick={() => removeFile(x.id)}>Remove</button></div>
            ))}
          </div>
        )}
        <button type="button" className="pj-drop" onClick={() => pick('other')} disabled={!!uploading}>{Ic.upload}{uploading === 'other' ? 'Uploading…' : 'Add another file'}</button>
        <input ref={fileRef} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,image/*,application/pdf" onChange={onFiles} />
        {E('files')}
      </div>
    );
  } else if (step === 3) {
    body = (
      <div className="pj-card pj-stack">
        <div className="pj-field">
          <label htmlFor="f-q">{svc.qLabel}</label>
          <span className="pj-hint" id="q-hint">{svc.qHint}</span>
          <textarea id="f-q" className={cls('question', 'pj-textarea')} aria-describedby="q-hint" maxLength={svc.maxQuestion} value={f.question} onChange={set('question')} />
          <div className="pj-row pj-between">{E('question') || <span />}<span className="pj-muted pj-small">{f.question.length} / {svc.maxQuestion}</span></div>
        </div>
      </div>
    );
  } else {
    body = (
      <>
        <div className="pj-card pj-stack">
          <div className="pj-row pj-between"><h2>Check your details</h2><button type="button" className="pj-link" onClick={() => go(1)}>Edit</button></div>
          <dl className="pj-kv">
            <div><dt>Service</dt><dd>{svc.name}</dd></div>
            <div><dt>Patient</dt><dd>{[f.name || '—', f.age, f.sex].filter(Boolean).join(' · ')}</dd></div>
            <div><dt>Cancer type</dt><dd>{[f.cancerType || '—', f.stage !== 'Not sure' ? f.stage : ''].filter(Boolean).join(' · ')}</dd></div>
            <div><dt>Reports</dt><dd>{files.length} file{files.length === 1 ? '' : 's'}</dd></div>
          </dl>
          <div className="pj-stack-s"><span className="pj-muted pj-small">{svc.qLabel}</span><p style={{ margin: 0, padding: '12px 14px', borderRadius: 12, background: 'var(--bg)', overflowWrap: 'anywhere' }}>{f.question || '—'}</p></div>
        </div>
        <div className="pj-card pj-stack">
          <h2>Please confirm</h2>
          {[
            'I understand this is an expert opinion to help us decide. The treating doctor stays in charge of treatment.',
            'I will not start, stop or change any treatment without the treating doctor.',
            <>I agree that DBL may use the details and reports I share, including health information, for this case. <Link to="/privacy" target="_blank">Privacy policy</Link></>,
          ].map((label, i) => (
            <label className="pj-check" key={i}>
              <input type="checkbox" checked={consent[i]} onChange={(e) => { const c = [...consent]; c[i] = e.target.checked; setConsent(c); if (c.every(Boolean)) unerr('consent'); }} />
              <span>{label}</span>
            </label>
          ))}
          {E('consent')}
        </div>
      </>
    );
  }

  return (
    <>
      <Header />
      <main className="pj-page" ref={topRef}>
        <div className="pj-wrap">
          <div className="pj-split">
            <div className="pj-stack" style={{ gap: 20 }}>
              <div className="pj-row pj-between">
                {step > 1 ? <button type="button" className="pj-back" onClick={() => go(step - 1)}>{Ic.back}Back</button>
                  : <Link className="pj-back" to={`/dashboard/cases/${kase.id}`}>{Ic.back}Back</Link>}
                <span className="pj-muted pj-small">{kase && kase.caseNo}</span>
              </div>
              <div className="pj-stack-s">
                <div className="pj-bar" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>{LABELS.map((l, i) => <span key={l} className={i < step ? 'on' : ''} />)}</div>
                <div className="pj-bar-labels" style={{ gridTemplateColumns: 'repeat(4,minmax(0,1fr))' }}>{LABELS.map((l, i) => <span key={l} className={i + 1 === step ? 'on' : ''}>{i + 1}. {l}</span>)}</div>
              </div>
              {step === 1 && <div className="pj-alert ok" role="status">Payment received. Now tell us about the patient and upload the reports, so the oncologist can start.</div>}
              <h1 className="pj-h1">{TITLES[step - 1]}</h1>
              {n > 0 && <div className="pj-alert bad" role="alert"><strong>{n === 1 ? 'Please fix 1 thing' : `Please fix ${n} things`} before continuing.</strong></div>}
              {err && n === 0 && <div className="pj-alert bad" role="alert">{err}</div>}
              {body}
              <button type="button" className="pj-btn primary block" disabled={busy || !!uploading} onClick={next}>
                {busy ? 'Saving…' : step < 4 ? 'Continue' : 'Send to DBL'}
              </button>
              <span className="pj-muted pj-small" style={{ textAlign: 'center' }}>Your case is saved as you go.</span>
            </div>
            <aside className="pj-card pj-stack pj-sticky pj-hide-sm">
              <strong style={{ fontSize: 18 }}>What happens next</strong>
              <ol className="pj-stack-s pj-soft pj-small" style={{ margin: 0, paddingLeft: 20 }}>
                <li>Finish the 4 steps and send</li><li>DBL checks your reports and assigns an oncologist</li><li>Your written report arrives on your dashboard and by email within {svc.time}</li>
              </ol>
            </aside>
          </div>
        </div>
      </main>
    </>
  );
}
