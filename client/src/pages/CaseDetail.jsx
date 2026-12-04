import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import { patientApi } from '../api.js';
import { Chip, Tracker, Ic, rupee, shortDate, timeStamp, useCatalog } from '../lib/journey.jsx';

const TABS = [['progress', 'Progress'], ['docs', 'Documents'], ['messages', 'Messages']];

// One page per case with three tabs. The tracker matches the staff workflow step for step.
export default function CaseDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'progress';
  const setTab = (t) => setParams(t === 'progress' ? {} : { tab: t }, { replace: true });
  const sentNow = params.get('sent') === '1';   // just sent the full details from the form
  const { byKey } = useCatalog();
  const byKeyTime = (k) => byKey(k.service).time;

  const [kase, setKase] = useState(null);
  const [err, setErr] = useState('');
  const [msgs, setMsgs] = useState(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const endRef = useRef(null);

  const load = useCallback(() => patientApi(`/cases/${id}`).then(setKase).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (tab !== 'messages') return;
    patientApi(`/cases/${id}/messages`).then((m) => { setMsgs(m); setKase((k) => (k ? { ...k, unread: 0 } : k)); }).catch((e) => setErr(e.message));
  }, [tab, id]);
  useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: 'nearest' }); }, [msgs]);

  const send = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try { const m = await patientApi(`/cases/${id}/messages`, { method: 'POST', body: JSON.stringify({ text }) }); setMsgs((l) => [...(l || []), m]); setText(''); }
    catch (ex) { setErr(ex.message); } finally { setSending(false); }
  };
  const onFiles = async (e) => {
    const files = [...(e.target.files || [])];
    if (!files.length) return;
    setUploading(true); setErr('');
    try {
      const fd = new FormData(); fd.append('docType', 'other'); files.forEach((f) => fd.append('reports', f));
      await patientApi(`/cases/${id}/files`, { method: 'POST', body: fd });
      await load();
    } catch (ex) { setErr(ex.message); } finally { setUploading(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  if (!kase) {
    return (
      <DashboardLayout active="cases">
        {err ? <div className="pj-alert bad">{err}</div> : <div className="pj-card"><p className="pj-muted" style={{ margin: 0 }}>Loading…</p></div>}
      </DashboardLayout>
    );
  }

  const p = kase.progress;
  const done = p.state === 'done';
  const unpaid = p.state === 'draft' || p.state === 'unpaid';
  let body = null;
  if (tab === 'progress') {
    body = (
      <>
        {p.state === 'details' && (
          <div className="pj-alert warn">
            <strong>Payment received. Now add the patient&apos;s details and reports.</strong>
            <span>The oncologist starts once we have them, and your report is due {byKeyTime(kase)} after that.</span>
            <Link className="pj-btn primary" style={{ alignSelf: 'flex-start' }} to={`/dashboard/cases/${kase.id}/details`}>Add details and reports</Link>
          </div>
        )}
        {sentNow && p.state !== 'details' && <div className="pj-alert ok" role="status"><strong>Thank you. Your case is with DBL.</strong>{kase.dueAt && <span>Your report is due by {shortDate(kase.dueAt)}.</span>}</div>}
        {unpaid ? (
          <div className="pj-alert warn">
            <strong>{p.state === 'draft' ? 'Your case is not submitted yet.' : 'Your case is waiting for payment.'}</strong>
            <Link className="pj-btn primary" style={{ alignSelf: 'flex-start' }} to={p.state === 'draft' ? `/start?service=${kase.service}` : `/pay/${kase.id}`}>{p.state === 'draft' ? 'Finish your case' : 'Continue to payment'}</Link>
          </div>
        ) : <Tracker progress={p} actionNeeded={kase.actionNeeded} />}
        {done && <Link className="pj-btn primary block" to={`/dashboard/cases/${kase.id}/report`}>Read your report</Link>}
        {p.state === 'late' && <div className="pj-alert bad">Your report is taking longer than promised. We will message you here with the new time.</div>}
      </>
    );
  } else if (tab === 'docs') {
    body = (
      <>
        <div className="pj-stack-s">
          {kase.files.length ? kase.files.map((x) => (
            <div className="pj-file" key={x.id}><span>{Ic.doc}{x.name}</span><span className="pj-muted pj-small">{x.label}</span></div>
          )) : <p className="pj-soft" style={{ margin: 0 }}>No files yet.</p>}
          {done && <div className="pj-file" style={{ borderColor: 'var(--teal)' }}><span>{Ic.doc}DBL {kase.serviceName} report</span><Link to={`/dashboard/cases/${kase.id}/report`} style={{ fontWeight: 700, color: 'var(--teal-dark)' }}>Open</Link></div>}
        </div>
        {!done && (
          <>
            <button type="button" className="pj-drop" onClick={() => fileRef.current && fileRef.current.click()} disabled={uploading}>{Ic.upload}{uploading ? 'Uploading…' : 'Add a report'}</button>
            <input ref={fileRef} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,image/*,application/pdf" onChange={onFiles} />
            <span className="pj-hint">Photos or PDFs. The team is told as soon as you add something.</span>
          </>
        )}
      </>
    );
  } else {
    body = (
      <>
        <div className="pj-msgs" aria-live="polite">
          {msgs === null ? <p className="pj-muted">Loading…</p>
            : msgs.length === 0 ? <p className="pj-soft" style={{ margin: 0 }}>No messages yet. Ask the care team anything about this case.</p>
              : msgs.map((m) => (
                <div key={m.id} className={'pj-msg ' + m.who}>{m.text}<small>{m.who === 'them' ? `${m.author} · ` : ''}{timeStamp(m.at)}</small></div>
              ))}
          <span ref={endRef} />
        </div>
        <form className="pj-send" onSubmit={send}>
          <label htmlFor="msg" style={{ position: 'absolute', left: -9999 }}>Message</label>
          <input id="msg" className="pj-input" placeholder="Write a message" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
          <button className="pj-btn primary" disabled={sending || !text.trim()}>Send</button>
        </form>
        <span className="pj-muted pj-small">For medical emergencies, do not use messages. Go to the nearest hospital.</span>
      </>
    );
  }

  return (
    <DashboardLayout active={tab === 'messages' ? 'messages' : 'cases'}>
      <div className="pj-split">
        <div className="pj-stack" style={{ gap: 20 }}>
          <Link className="pj-back" to="/dashboard/cases">{Ic.back}My Cases</Link>
          <div className="pj-stack-s">
            <div className="pj-row"><Chip progress={p} /><span className="pj-muted">{kase.caseNo}</span></div>
            <h1 className="pj-h1">{p.headline}</h1>
          </div>
          {err && <div className="pj-alert bad">{err}</div>}
          {p.state === 'action' && (
            <div className="pj-alert warn">
              <strong>Something is missing</strong>
              <span>“{kase.actionNeeded}”</span>
              <button type="button" className="pj-btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => setTab('docs')}>Upload report</button>
            </div>
          )}
          <div className="pj-card pj-stack">
            <div className="pj-tabs" role="tablist">
              {TABS.map(([k, l]) => (
                <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)}>
                  {l}{k === 'messages' && kase.unread > 0 && <span className="pj-badge">{kase.unread}</span>}
                </button>
              ))}
            </div>
            {body}
          </div>
        </div>
        <aside className="pj-card lift pj-stack pj-sticky">
          <span className="pj-muted pj-small" style={{ fontWeight: 700, color: 'var(--teal-dark)' }}>Your service</span>
          <strong style={{ fontSize: 21 }}>{kase.serviceName}</strong>
          <dl className="pj-kv">
            <div><dt>Patient</dt><dd>{kase.patientName || '—'}</dd></div>
            {kase.cancerType && <div><dt>Cancer type</dt><dd>{kase.cancerType}</dd></div>}
            {kase.paidAt && <div><dt>Paid</dt><dd>{rupee(kase.price)}</dd></div>}
            {kase.dueAt && <div><dt>{done ? 'Delivered' : 'Report due'}</dt><dd>{shortDate(done ? kase.deliveredAt : kase.dueAt)}</dd></div>}
            {kase.expert && <div><dt>Specialist</dt><dd>{kase.expert}</dd></div>}
          </dl>
        </aside>
      </div>
    </DashboardLayout>
  );
}
