import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import { patientApi } from '../api.js';
import { Chip, shortDate, dayMonth } from '../lib/journey.jsx';
import { nextAction } from './Dashboard.jsx';

// Every case, newest first. Each keeps its own reports, messages and final report together.
export default function MyCases() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { patientApi('/cases').then(setData).catch((e) => setErr(e.message)); }, []);
  const cases = (data && data.cases) || [];

  return (
    <DashboardLayout active="cases">
      <div className="pj-stack" style={{ gap: 20, maxWidth: 860 }}>
        <div className="pj-row pj-between" style={{ alignItems: 'flex-end' }}>
          <h1 className="pj-h1">My Cases</h1>
          <Link className="pj-btn ghost" to="/start?service=so">Start a new case</Link>
        </div>
        {err && <div className="pj-alert bad">{err}</div>}
        {data === null && !err && <div className="pj-card"><p className="pj-muted" style={{ margin: 0 }}>Loading…</p></div>}
        {data && cases.length === 0 && (
          <div className="pj-card pj-stack pj-empty">
            <p className="pj-soft" style={{ margin: 0 }}>No cases yet.</p>
            <Link className="pj-btn primary" to="/start?service=so">Start a Second Opinion</Link>
          </div>
        )}
        {cases.map((c) => {
          const act = nextAction(c);
          const when = c.progress.state === 'done' ? `Report delivered ${dayMonth(c.deliveredAt)}`
            : c.dueAt ? `Report due ${shortDate(c.dueAt)}`
              : c.progress.state === 'draft' ? 'Not submitted yet' : c.progress.state === 'unpaid' ? 'Waiting for payment'
                : c.progress.state === 'details' ? "Paid · add the patient's details and reports" : `Started ${dayMonth(c.createdAt)}`;
          return (
            <Link key={c.id} className="pj-card pj-stack-s pj-shortcut" style={{ display: 'flex', alignItems: 'stretch' }} to={act[1]}>
              <div className="pj-row pj-between"><strong style={{ fontSize: 18 }}>{c.caseNo}</strong><Chip progress={c.progress} /></div>
              <span className="pj-soft pj-small">{[c.serviceName, c.cancerType, `${c.fileCount} report${c.fileCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span>
              <span className="pj-soft pj-small">{when}</span>
              <span style={{ fontWeight: 700, color: 'var(--teal-dark)' }}>{act[0]} →</span>
            </Link>
          );
        })}
        {cases.length > 0 && <p className="pj-muted pj-small" style={{ margin: 0 }}>Each case keeps its own reports, messages and final report together.</p>}
      </div>
    </DashboardLayout>
  );
}
