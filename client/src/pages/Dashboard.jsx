import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import { patientApi } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Chip, Bar, Ic, shortDate } from '../lib/journey.jsx';

// The one button on the case card changes with where the case stands.
export function nextAction(c) {
  if (!c) return null;
  const st = c.progress.state;
  if (st === 'draft') return ['Finish your case', `/start?service=${c.service}`];
  if (st === 'unpaid') return ['Continue to payment', `/pay/${c.id}`];
  if (st === 'details') return ['Add details and reports', `/dashboard/cases/${c.id}/details`];
  if (st === 'action') return ['Upload the missing report', `/dashboard/cases/${c.id}?tab=docs`];
  if (st === 'done') return ['Read your report', `/dashboard/cases/${c.id}/report`];
  return ['View case progress', `/dashboard/cases/${c.id}`];
}

// Dashboard home shows one thing: the current case — status in plain words, progress, due date
// and one button. "Action needed" sits on top when the team is waiting on the patient.
export default function Dashboard() {
  const { session } = useAuth();
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => { patientApi('/cases').then(setData).catch((e) => setErr(e.message)); }, []);

  const first = String((session && session.name) || '').split(' ')[0];
  const hello = /^Patient$/.test(first) || !first ? 'Hello' : `Hello, ${first}`;
  const cases = (data && data.cases) || [];
  // The case that matters now: the newest one still in progress, else the newest one.
  const current = cases.find((c) => c.progress.state !== 'done') || cases[0] || null;
  const act = nextAction(current);

  return (
    <DashboardLayout active="dashboard">
      <div className="pj-stack" style={{ gap: 22, maxWidth: 860 }}>
        {err && <div className="pj-alert bad">{err}</div>}
        {current && current.progress.state === 'action' && (
          <div className="pj-alert warn" role="status">
            <strong style={{ fontSize: 18 }}>Action needed</strong>
            <span>{current.actionNeeded}</span>
            <Link className="pj-btn primary" style={{ alignSelf: 'flex-start' }} to={`/dashboard/cases/${current.id}?tab=docs`}>Upload now</Link>
          </div>
        )}
        <div className="pj-stack-s">
          <h1 className="pj-h1">{hello}</h1>
          <span className="pj-soft">{current ? 'Here is where your case stands.' : 'You have no case with us yet.'}</span>
        </div>

        {data === null && !err ? (
          <div className="pj-card"><p className="pj-muted" style={{ margin: 0 }}>Loading…</p></div>
        ) : current ? (
          <section className="pj-card lift pj-stack" aria-label="Current case">
            <div className="pj-row pj-between" style={{ alignItems: 'flex-start' }}>
              <div className="pj-stack-s" style={{ gap: 2 }}>
                <span className="pj-muted pj-small">{current.serviceName} · {current.caseNo}</span>
                <strong style={{ fontSize: 22 }}>{current.progress.headline}</strong>
              </div>
              <Chip progress={current.progress} />
            </div>
            {!['draft', 'unpaid'].includes(current.progress.state) && (
              <div className="pj-stack-s">
                <Bar progress={current.progress} />
                <span className="pj-soft pj-small">
                  Step {Math.min(current.progress.stepsDone + 1, 6)} of 6 · {current.progress.steps[Math.min(current.progress.stepsDone, 5)].label}
                </span>
              </div>
            )}
            <dl className="pj-kv">
              {current.dueAt && <div><dt>Report due</dt><dd style={{ fontSize: 20 }}>{current.progress.state === 'done' ? 'Delivered' : shortDate(current.dueAt)}</dd></div>}
              <div><dt>Patient</dt><dd>{[current.patientName || '—', current.cancerType].filter(Boolean).join(' · ')}</dd></div>
            </dl>
            <Link className="pj-btn primary block" to={act[1]}>{act[0]}</Link>
            {current.progress.state === 'done' && <Link className="pj-btn ghost block" to="/dashboard/appointments">{Ic.video}Book a call to discuss the report</Link>}
          </section>
        ) : (
          <section className="pj-card pj-stack pj-empty">
            <span className="pj-icon-round">{Ic.doc}</span>
            <strong style={{ fontSize: 20 }}>Start your Second Opinion</strong>
            <p className="pj-soft" style={{ margin: 0 }}>Upload your reports in 4 short steps. A specialist oncologist reviews them and writes to you.</p>
            <Link className="pj-btn primary" to="/start?service=so">Start a case</Link>
          </section>
        )}

        {current && !['draft', 'unpaid'].includes(current.progress.state) && (
          <div className="pj-grid2">
            <Link className="pj-card pj-shortcut" to={`/dashboard/cases/${current.id}?tab=messages`}>
              <span className="pj-icon-round">{Ic.chat}</span>
              <span className="pj-stack-s" style={{ gap: 2 }}><strong>Messages{data.unread ? ` · ${data.unread} new` : ''}</strong><span className="pj-soft pj-small">Talk to the DBL care team about your case</span></span>
            </Link>
            <Link className="pj-card pj-shortcut" to={`/dashboard/cases/${current.id}?tab=docs`}>
              <span className="pj-icon-round">{Ic.doc}</span>
              <span className="pj-stack-s" style={{ gap: 2 }}><strong>Reports and documents</strong><span className="pj-soft pj-small">{current.fileCount} uploaded · add more any time</span></span>
            </Link>
          </div>
        )}
        {current && <Link className="pj-btn ghost block" to="/start?service=so">Start a new case</Link>}
        <p className="pj-muted pj-small" style={{ margin: 0 }}>Not an emergency service. In an emergency, go to the nearest hospital.</p>
      </div>
    </DashboardLayout>
  );
}
