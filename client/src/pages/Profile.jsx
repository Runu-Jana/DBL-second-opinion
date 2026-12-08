import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import DashboardLayout from '../components/DashboardLayout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { patientApi } from '../api.js';
import { rupee, Ic } from '../lib/journey.jsx';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// A printable receipt in a new window — the patient saves it as PDF from the print dialog.
function openReceipt(inv, who) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt INV-${inv.id}</title>
  <style>body{font-family:Arial,Helvetica,sans-serif;color:#0f1b2d;max-width:620px;margin:40px auto;padding:0 20px}
  h1{color:#0b5952;font-size:22px}table{width:100%;border-collapse:collapse;margin:18px 0}td{padding:10px 0;border-bottom:1px solid #e6ecf1}
  td:last-child{text-align:right;font-weight:700}.muted{color:#6b7891;font-size:13px}</style></head><body>
  <h1>DBL International — Payment receipt</h1>
  <p class="muted">Receipt INV-${inv.id} · ${esc(inv.date)}</p>
  <table><tr><td>Received from</td><td>${esc(who)}</td></tr><tr><td>Service</td><td>${esc(inv.service)}</td></tr>
  <tr><td>Paid by</td><td>${esc(inv.method)}</td></tr><tr><td>Status</td><td>${esc(inv.status)}</td></tr>
  <tr><td>Amount</td><td>₹${Number(inv.amount || 0).toLocaleString('en-IN')}</td></tr></table>
  <p class="muted">${esc(inv.notes || '')}</p><p class="muted">GST and refund terms: to be added.</p>
  </body></html>`);
  w.document.close();
  // Printed from here, not by a script inside the receipt: the site's security policy blocks inline scripts.
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* window closed */ } }, 250);
}

// Contact details, receipts, help and log out. Nothing medical here.
export default function Profile() {
  const navigate = useNavigate();
  const { session, setSession, logout } = useAuth();
  const [f, setF] = useState({ name: '', email: '', city: '' });
  const [editing, setEditing] = useState(false);
  const [invoices, setInvoices] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => { setF({ name: session?.name || '', email: session?.email || '', city: session?.city || '' }); }, [session]);
  useEffect(() => { patientApi('/portal/invoices').then(setInvoices).catch(() => setInvoices([])); }, []);
  useEffect(() => { if (window.location.hash) document.querySelector(window.location.hash)?.scrollIntoView(); }, [invoices]);

  const save = async (e) => {
    e.preventDefault();
    if (f.name.trim().length < 2) { setErr('Please enter your name.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await patientApi('/portal/me', { method: 'PUT', body: JSON.stringify({ name: f.name, email: f.email, city: f.city }) });
      setSession(r.patient); setEditing(false); setSaved(true);
    } catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };

  const phone = session?.phone ? `+${String(session.phone).replace(/^91(\d{10})$/, '91 $1')}` : '—';
  return (
    <DashboardLayout active="profile">
      <div className="pj-stack" style={{ gap: 20, maxWidth: 820 }}>
        <h1 className="pj-h1">Profile</h1>

        <section className="pj-card pj-stack">
          <div className="pj-row pj-between"><h2>Your details</h2>{!editing && <button type="button" className="pj-btn ghost" style={{ minHeight: 44 }} onClick={() => { setEditing(true); setSaved(false); }}>Edit details</button>}</div>
          {editing ? (
            <form className="pj-stack" onSubmit={save} noValidate>
              <div className="pj-field"><label htmlFor="p-name">Name</label><input id="p-name" className="pj-input" autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
              <div className="pj-field"><label htmlFor="p-email">Email <span className="pj-opt">(for receipts and report alerts)</span></label><input id="p-email" className="pj-input" type="email" autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
              <div className="pj-field"><label htmlFor="p-city">City <span className="pj-opt">(optional)</span></label><input id="p-city" className="pj-input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></div>
              {err && <div className="pj-alert bad">{err}</div>}
              <div className="pj-row"><button className="pj-btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="pj-btn plain" onClick={() => setEditing(false)}>Cancel</button></div>
            </form>
          ) : (
            <dl className="pj-kv">
              <div><dt>Name</dt><dd>{session?.name || '—'}</dd></div>
              <div><dt>Mobile</dt><dd>{phone}</dd></div>
              <div><dt>Email</dt><dd>{session?.email || 'Add an email for receipts'}</dd></div>
              <div><dt>Updates</dt><dd>On your dashboard{session?.email ? ' and by email' : ''}</dd></div>
              <div><dt>Language</dt><dd>Change it from the menu at the top</dd></div>
            </dl>
          )}
          {saved && <span className="pj-done">✓ Saved</span>}
        </section>

        <section className="pj-card pj-stack" id="payments">
          <h2>Payments and receipts</h2>
          {invoices === null ? <p className="pj-muted" style={{ margin: 0 }}>Loading…</p>
            : invoices.length === 0 ? <p className="pj-soft" style={{ margin: 0 }}>No payments yet.</p>
              : invoices.map((inv) => (
                <div className="pj-file" key={inv.id}>
                  <span>{inv.service || 'Payment'} · {rupee(inv.amount)} · {inv.date}</span>
                  {inv.status === 'Paid' ? <button type="button" className="pj-link" onClick={() => openReceipt(inv, session?.name)}>{Ic.down} Receipt</button> : <span className="pj-muted pj-small">{inv.status}</span>}
                </div>
              ))}
        </section>

        <section className="pj-card pj-stack-s" id="help">
          <h2>Help</h2>
          <Link to="/#faq" style={{ fontWeight: 700, color: 'var(--teal-dark)', padding: '8px 0' }}>Questions people ask</Link>
          <Link to="/dashboard/messages" style={{ fontWeight: 700, color: 'var(--teal-dark)', padding: '8px 0' }}>Message the care team</Link>
          <span className="pj-soft pj-small">Not an emergency service. In an emergency, go to the nearest hospital.</span>
        </section>

        <button type="button" className="pj-btn plain" style={{ alignSelf: 'flex-start' }} onClick={() => { logout(); navigate('/'); }}>Log out</button>
      </div>
    </DashboardLayout>
  );
}
