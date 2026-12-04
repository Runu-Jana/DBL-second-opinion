import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import { patientApi } from '../api.js';

// Messages belong to a case, so these older addresses open the right tab of the current case.
// `tab` is the case tab to land on (messages / docs). With no case yet, say so.
export default function Messages({ tab = 'messages' }) {
  const [target, setTarget] = useState(undefined);   // undefined = loading, null = no case
  useEffect(() => {
    patientApi('/cases')
      .then((r) => {
        const live = (r.cases || []).filter((c) => !['draft', 'unpaid'].includes(c.progress.state));
        const c = live.find((x) => x.progress.state !== 'done') || live[0] || null;
        setTarget(c ? `/dashboard/cases/${c.id}?tab=${tab}` : null);
      })
      .catch(() => setTarget(null));
  }, [tab]);
  if (target) return <Navigate to={target} replace />;
  return (
    <DashboardLayout active={tab === 'messages' ? 'messages' : 'cases'}>
      <div className="pj-card pj-stack pj-empty" style={{ maxWidth: 620 }}>
        {target === undefined ? <p className="pj-muted" style={{ margin: 0 }}>Loading…</p> : (
          <>
            <strong style={{ fontSize: 20 }}>No case yet</strong>
            <p className="pj-soft" style={{ margin: 0 }}>Messages and documents live inside each case. Start a case to talk to the care team.</p>
            <Link className="pj-btn primary" to="/start?service=so">Start a Second Opinion</Link>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
