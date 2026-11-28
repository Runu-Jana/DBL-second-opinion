import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import Header from '../components/Header.jsx';
import OpinionReport from '../components/OpinionReport.jsx';
import { api, patientApi } from '../api.js';
import { Ic, rupee, shortDate, useCatalog } from '../lib/journey.jsx';

// The report body. The structured report the specialist and DBL approved when there is one;
// otherwise the plain-text opinion in fixed sections.
function ReportBody({ r }) {
  if (r.reportData) {
    return (
      <div className="opinion-report-wrap">
        <OpinionReport data={r.reportData} patient={{ name: r.patientName }} caseId={r.caseNo} doctor={r.doctor} date={r.deliveredAt} />
      </div>
    );
  }
  return (
    <article className="pj-stack pj-report">
      {r.question && <section className="pj-card pj-stack-s"><h3>What you asked</h3><p className="pj-soft" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{r.question}</p></section>}
      {r.files && r.files.length > 0 && <section className="pj-card pj-stack-s"><h3>Reports reviewed</h3><p className="pj-soft" style={{ margin: 0 }}>{r.files.join(', ')}</p></section>}
      <section className="pj-card pj-stack-s"><h3>The specialist&apos;s opinion</h3><div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{r.opinion || 'The written opinion will appear here.'}</div></section>
      <section className="pj-card pj-row" style={{ flexWrap: 'nowrap' }}>
        <span className="pj-icon-round">{Ic.user}</span>
        <div className="pj-stack-s" style={{ gap: 2 }}><strong>{r.doctor || 'DBL specialist'}</strong><span className="pj-soft pj-small">Reviewing specialist, DBL International</span><span className="pj-muted pj-small">Checked and released by DBL</span></div>
      </section>
    </article>
  );
}

const Disclaimer = () => <p className="pj-muted pj-small" style={{ margin: 0 }}>This opinion is based on the reports shared with us. The treating doctor stays in charge of treatment.</p>;

export default function CaseReport() {
  const { id } = useParams();
  const { byKey } = useCatalog();
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [share, setShare] = useState('');

  useEffect(() => { patientApi(`/cases/${id}/report`).then(setR).catch((e) => setErr(e.message)); }, [id]);

  const doShare = async () => {
    try {
      const s = await patientApi(`/cases/${id}/share`, { method: 'POST' });
      const url = window.location.origin + s.path;
      if (navigator.share) { await navigator.share({ title: 'My second opinion report', url }).catch(() => {}); }
      else { await navigator.clipboard.writeText(url).catch(() => {}); }
      setShare(url);
    } catch (e) { setErr(e.message); }
  };

  const so = byKey('so');
  return (
    <DashboardLayout active="cases">
      <div className="pj-split">
        <div className="pj-stack" style={{ gap: 18 }}>
          <Link className="pj-back pj-noprint" to={`/dashboard/cases/${id}`}>{Ic.back}Back to my case</Link>
          {err && <div className="pj-alert bad">{err}</div>}
          {!r && !err && <div className="pj-card"><p className="pj-muted" style={{ margin: 0 }}>Loading…</p></div>}
          {r && (
            <>
              <div className="pj-row pj-noprint"><span className="pj-chip done">Report ready</span></div>
              <div className="pj-stack-s"><span className="pj-eyebrow">{r.serviceName} report</span><h1 className="pj-h1">{r.patientName}</h1><span className="pj-muted">Released {shortDate(r.deliveredAt)} · {r.caseNo}</span></div>
              <ReportBody r={r} />
              <Disclaimer />
            </>
          )}
        </div>
        {r && (
          <aside className="pj-stack pj-sticky pj-noprint">
            <div className="pj-card lift pj-stack">
              <button type="button" className="pj-btn primary block" onClick={() => window.print()}>{Ic.down}Download PDF</button>
              <button type="button" className="pj-btn ghost block" onClick={doShare}>{Ic.share}Share with your doctor</button>
              {share && <span className="pj-small pj-soft" style={{ overflowWrap: 'anywhere' }}>Link copied. It works for 30 days: {share}</span>}
            </div>
            <div className="pj-card pj-stack">
              <div className="pj-row" style={{ flexWrap: 'nowrap' }}><span className="pj-icon-round">{Ic.video}</span>
                <div className="pj-stack-s" style={{ gap: 2 }}><strong>Discuss your report</strong><span className="pj-soft pj-small">Book a video consultation with our team.</span></div></div>
              <Link className="pj-btn ghost block" to="/dashboard/appointments">Book a consultation</Link>
            </div>
            {r.service !== 'so' && (
              <div className="pj-card pj-stack" style={{ border: '2px solid var(--teal)' }}>
                <strong style={{ fontSize: 18 }}>Want your whole case reviewed?</strong>
                <span className="pj-soft pj-small">Upgrade to the full Second Opinion and pay only the difference: <strong>{rupee(so.price - (byKey(r.service).price || 0))}</strong>. Message us and we will move your reports across.</span>
                <Link className="pj-btn primary block" to={`/dashboard/cases/${id}?tab=messages`}>Ask about upgrading</Link>
              </div>
            )}
          </aside>
        )}
      </div>
    </DashboardLayout>
  );
}

// What the treating doctor sees from a shared link: the report, read-only, no account needed.
export function SharedReport() {
  const { token } = useParams();
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { api(`/cases/shared/${token}`, { auth: false }).then(setR).catch((e) => setErr(e.message)); }, [token]);
  return (
    <>
      <Header />
      <main className="pj-page">
        <div className="pj-wrap" style={{ maxWidth: 900 }}>
          <div className="pj-stack" style={{ gap: 18 }}>
            {err && <div className="pj-alert bad">{err}</div>}
            {!r && !err && <div className="pj-card"><p className="pj-muted" style={{ margin: 0 }}>Loading…</p></div>}
            {r && (
              <>
                <div className="pj-stack-s"><span className="pj-eyebrow">{r.serviceName} report · shared by the patient</span><h1 className="pj-h1">{r.patientName}</h1>
                  <span className="pj-muted">{[r.patientAge, r.patientSex, r.cancerType, r.stage].filter(Boolean).join(' · ')} · Released {shortDate(r.deliveredAt)} · {r.caseNo}</span></div>
                <ReportBody r={r} />
                <Disclaimer />
                <button type="button" className="pj-btn ghost pj-noprint" style={{ alignSelf: 'flex-start' }} onClick={() => window.print()}>{Ic.down}Print or save as PDF</button>
              </>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
