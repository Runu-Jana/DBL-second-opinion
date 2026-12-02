import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import Header from '../components/Header.jsx';
import OpinionReport from '../components/OpinionReport.jsx';
import { api, patientApi, getPatientToken } from '../api.js';
import { Ic, rupee, useCatalog } from '../lib/journey.jsx';

// The report itself, in the reference layout (OpinionReport carries its own heading, sections,
// signature and disclaimer). An older opinion written as plain text, with no structured report
// behind it, is shown as the summary inside the same layout.
function ReportBody({ r }) {
  const data = r.reportData || { summary: r.opinion || '', reportsReviewed: r.files || [] };
  return (
    <OpinionReport data={data} service={r.service || 'so'} question={r.question}
      patient={{ name: r.patientName, age: r.patientAge ? `${r.patientAge} yrs` : '', gender: r.patientSex }}
      caseId={r.caseNo} doctor={r.doctor} date={r.deliveredAt} />
  );
}

// Fetch the server-built PDF and hand it to the browser as a download. The patient link needs the
// sign-in token in a header, so it can't be a plain <a href>; the shared link can.
async function downloadPdf(path, token) {
  const res = await fetch('/api' + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  if (!res.ok) { let m = 'Could not download the PDF.'; try { m = (await res.json()).error || m; } catch { /* not JSON */ } throw new Error(m); }
  const name = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'DBL-report.pdf';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function CaseReport() {
  const { id } = useParams();
  const { byKey } = useCatalog();
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [share, setShare] = useState('');
  const [busy, setBusy] = useState(false);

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

  const getPdf = async () => {
    setBusy(true); setErr('');
    try { await downloadPdf(`/cases/${id}/report.pdf`, getPatientToken()); }
    catch (e) { setErr(e.message); }
    finally { setBusy(false); }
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
              <ReportBody r={r} />
            </>
          )}
        </div>
        {r && (
          <aside className="pj-stack pj-sticky pj-noprint">
            <div className="pj-card lift pj-stack">
              <button type="button" className="pj-btn primary block" onClick={getPdf} disabled={busy}>{Ic.down}{busy ? 'Preparing PDF…' : 'Download PDF'}</button>
              <button type="button" className="pj-btn ghost block" onClick={() => window.print()}>Print</button>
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
                <span className="pj-muted pj-small pj-noprint">Shared by the patient. Read-only.</span>
                <ReportBody r={r} />
                <div className="pj-row pj-noprint">
                  <a className="pj-btn primary" href={`/api/cases/shared/${token}/pdf`} download>{Ic.down}Download PDF</a>
                  <button type="button" className="pj-btn ghost" onClick={() => window.print()}>Print</button>
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
