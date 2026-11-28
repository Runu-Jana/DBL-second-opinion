// Shared bits for the patient journey pages: the service catalog, formatting, status chip,
// tracker and the small icon set the reference design uses.
import { useEffect, useState } from 'react';
import { api } from '../api.js';

export const rupee = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDate = (d) => { if (!d) return ''; const x = new Date(d); return `${DAYS[x.getDay()]} ${x.getDate()} ${MONTHS[x.getMonth()]}`; };
export const dayMonth = (d) => { if (!d) return ''; const x = new Date(d); return `${x.getDate()} ${MONTHS[x.getMonth()]}`; };
export const timeStamp = (d) => { const x = new Date(d); return `${shortDate(x)}, ${x.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`; };

// Fallback so the page can render before (or without) the API. Server prices always win.
const FALLBACK = [{ key: 'so', slug: 'second-opinion', name: 'Cancer Second Opinion', short: 'Second Opinion', price: 7999, time: '5 working days', minDocs: 1, maxQuestion: 1000, visible: true,
  docs: [{ type: 'biopsy', label: 'Biopsy / histopathology report' }, { type: 'scan', label: 'Scan reports (CT, PET-CT, MRI)' }, { type: 'blood', label: 'Recent blood reports' }, { type: 'plan', label: 'Current treatment plan or prescription' }, { type: 'genetic', label: 'Genetic or molecular tests (if done)' }],
  qLabel: 'What would you like the oncologist to look at?', qHint: 'e.g. Is chemotherapy needed for this report? Are there other options?' }];
let catalogCache = null;
export function useCatalog() {
  const [list, setList] = useState(catalogCache || FALLBACK);
  useEffect(() => {
    if (catalogCache) return;
    api('/cases/catalog', { auth: false }).then((r) => { catalogCache = r; setList(r); }).catch(() => {});
  }, []);
  const byKey = (k) => list.find((s) => s.key === k) || list[0];
  return { list, byKey };
}

export const CANCERS = ['Breast', 'Lung', 'Head and neck (mouth, throat)', 'Colorectal (colon, rectum)', 'Cervical', 'Ovarian', 'Uterine', 'Prostate', 'Stomach', 'Oesophageal (food pipe)', 'Liver', 'Gallbladder', 'Pancreatic', 'Kidney', 'Bladder', 'Thyroid', 'Brain', 'Leukaemia', 'Lymphoma', 'Myeloma', 'Other / not sure'];
export const STAGES = ['Not sure', 'Stage 1', 'Stage 2', 'Stage 3', 'Stage 4'];

export function Chip({ progress }) {
  if (!progress) return null;
  return <span className={'pj-chip ' + progress.state}>{progress.chip}</span>;
}

export function Bar({ progress }) {
  const done = progress ? progress.stepsDone : 0;
  return (
    <div className="pj-bar" style={{ gridTemplateColumns: 'repeat(6,minmax(0,1fr))' }} aria-hidden="true">
      {Array.from({ length: 6 }, (_, i) => <span key={i} className={i < done ? 'on' : ''} />)}
    </div>
  );
}

// The vertical six-step tracker. `limit` shows only the first n steps (the "what happens next" list).
export function Tracker({ progress, limit, actionNeeded }) {
  if (!progress) return null;
  const steps = limit ? progress.steps.slice(0, limit) : progress.steps;
  return (
    <ol className="pj-tracker">
      {steps.map((s) => {
        const warn = s.current && progress.state === 'action';
        return (
          <li key={s.key} className={(s.done ? 'done' : s.current ? 'cur' : '') + (warn ? ' warn' : '')}>
            <div className="pj-rail"><span className="pj-dot">{s.done ? '✓' : ''}</span><span className="pj-ln" /></div>
            <div className="pj-txt">
              <strong>{s.label}</strong>
              <span className="pj-muted pj-small">{warn && actionNeeded ? 'Waiting for something from you' : s.sub}</span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const st = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
export const Ic = {
  upload: <svg viewBox="0 0 24 24" {...st}><path d="M12 16V4" /><path d="M7 9l5-5 5 5" /><path d="M4 20h16" /></svg>,
  doc: <svg viewBox="0 0 24 24" {...st}><path d="M14 3H6v18h12V7z" /><path d="M14 3v4h4" /><path d="M9 13h6" /><path d="M9 17h4" /></svg>,
  shield: <svg viewBox="0 0 24 24" {...st}><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" /><path d="M9 12l2 2 4-4" /></svg>,
  user: <svg viewBox="0 0 24 24" {...st}><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6" /></svg>,
  clip: <svg viewBox="0 0 24 24" {...st}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1" /><path d="M9 12l2 2 4-4" /></svg>,
  chat: <svg viewBox="0 0 24 24" {...st}><path d="M4 12a8 8 0 1 1 3 6.2L4 20l1-3.5A8 8 0 0 1 4 12z" /></svg>,
  q: <svg viewBox="0 0 24 24" {...st}><path d="M4 12a8 8 0 1 1 3 6.2L4 20l1-3.5A8 8 0 0 1 4 12z" /><path d="M10 9.5a2 2 0 1 1 2.5 2c-.5.2-.5.6-.5 1.2" /><path d="M12 15.5v.01" /></svg>,
  back: <svg viewBox="0 0 24 24" {...st}><path d="M15 6l-6 6 6 6" /></svg>,
  down: <svg viewBox="0 0 24 24" {...st}><path d="M12 4v12" /><path d="M7 11l5 5 5-5" /><path d="M4 20h16" /></svg>,
  lock: <svg viewBox="0 0 24 24" {...st}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>,
  check: <svg viewBox="0 0 24 24" {...st}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>,
  video: <svg viewBox="0 0 24 24" {...st}><rect x="3" y="6" width="13" height="12" rx="2" /><path d="M16 10l5-3v10l-5-3" /></svg>,
  clock: <svg viewBox="0 0 24 24" {...st}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>,
  share: <svg viewBox="0 0 24 24" {...st}><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" /></svg>,
};
