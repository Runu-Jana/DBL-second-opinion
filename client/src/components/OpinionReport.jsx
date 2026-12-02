// The second-opinion report, in the layout of the client's patient-journey reference:
// the same fixed sections for every doctor, read top to bottom like one document.
//
//   Second Opinion        Summary · Reports reviewed · Diagnosis and stage · Your treatment plan ·
//                         Options to discuss · Questions for your treating doctor
//   Treatment Plan Review Summary · Your plan · Points to clarify
//   Clear My Doubt        Your question · Answer · What to ask your doctor
//
// followed by the reviewing specialist's card ("Checked and released by DBL") and a one-line
// disclaimer.
//
// One component, two modes. Read-only (patient view, print) drops any empty section. Editable (the
// doctor building it, the admin approving it) turns every field into a growing textarea and every
// list into rows you can add to or remove.
//
// It renders from the structured `data` produced by server/lib/reportComposer.js. Older reports
// carry no `summary` / `doctorQuestions`; the summary then falls back to the overall opinion. The
// pharmacy, medication, side-effect, follow-up and cost fields are still stored but no longer shown.
//
// Note on structure: the section builders (field, section, editList) are plain FUNCTIONS called as
// `{field(...)}`, not `<Field/>` components. A component defined inside the render would be a new
// type every keystroke and remount its inputs, losing focus.
import { useRef, useEffect } from 'react';

const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' };
const Shield = (
  <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3 26.5 6.2V13.8C26.5 21.2 21.9 26.2 16 29 10.1 26.2 5.5 21.2 5.5 13.8V6.2Z" fill="currentColor" /><rect x="14.3" y="9.6" width="3.4" height="11" rx="1" fill="#fff" /><rect x="10.5" y="13.4" width="11" height="3.4" rx="1" fill="#fff" /></svg>
);
const Check = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4 10-10" /></svg>;
const UserIco = <svg viewBox="0 0 24 24" {...s} aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6" /></svg>;

const SERVICE_NAME = { so: 'Cancer Second Opinion', tpr: 'Treatment Plan Review', cmd: 'Clear My Doubt' };
const fmtDate = (iso) => (iso ? new Date(iso) : new Date()).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
const hasText = (v) => typeof v === 'string' && v.trim().length > 0;

const NATIVE_SIZING = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('field-sizing', 'content');

// A textarea that grows with its content. Top-level (stable type) so it keeps focus on re-render.
function Grow({ value, onChange, placeholder, rows = 2 }) {
  const ref = useRef(null);
  const size = () => { if (NATIVE_SIZING) return; const el = ref.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.max(34, el.scrollHeight)}px`; };
  useEffect(size, [value]);
  return <textarea ref={ref} className="orp-edit" rows={rows} value={value || ''} placeholder={placeholder}
    onChange={(e) => { onChange(e.target.value); size(); }} />;
}

export default function OpinionReport({ data, patient = {}, caseId, doctor, date, editable = false, onChange, service = 'so', question = '' }) {
  const d = data || {};
  const header = d.header || {};
  const so = d.secondOpinion || {};

  const set = (patch) => onChange && onChange({ ...d, ...patch });
  const setIn = (key, patch) => set({ [key]: { ...(d[key] || {}), ...patch } });
  const setList = (key, i, v) => { const a = [...(d[key] || [])]; a[i] = v; set({ [key]: a }); };
  const addItem = (key) => set({ [key]: [...(d[key] || []), ''] });
  const delItem = (key, i) => { const a = [...(d[key] || [])]; a.splice(i, 1); set({ [key]: a }); };
  const setAnswer = (i, patch) => { const a = [...(d.answers || [])]; a[i] = { ...a[i], ...patch }; set({ answers: a }); };

  const addBtn = (onClick, label) => <button type="button" className="orp-add no-print" onClick={onClick}>+ {label}</button>;
  const delBtn = (onClick) => <button type="button" className="orp-del no-print" title="Remove" onClick={onClick}>×</button>;

  // A narrative paragraph, optionally with a small label. Read mode hides it when empty.
  const field = (label, value, onEdit, placeholder) => {
    if (!editable && !hasText(value)) return null;
    return (
      <div className="orx-field" key={label || placeholder}>
        {label && <h4>{label}</h4>}
        {editable ? <Grow value={value} onChange={onEdit} placeholder={placeholder || `${label}…`} /> : <p>{value}</p>}
      </div>
    );
  };

  // A bulleted list bound to a top-level array (reportsReviewed, recommendations, doctorQuestions).
  const editList = (k, addLabel, { numbered = false } = {}) => {
    const items = (d[k] || []).filter((x) => editable || hasText(x));
    if (!editable && !items.length) return null;
    const Tag = numbered ? 'ol' : 'ul';
    return (
      <>
        <Tag className={'orx-list' + (numbered ? ' num' : '')}>
          {(editable ? d[k] || [] : items).map((x, i) => (
            <li key={i}>
              {!numbered && <span className="orx-tick">{Check}</span>}
              {editable ? <><Grow value={x} onChange={(v) => setList(k, i, v)} /> {delBtn(() => delItem(k, i))}</> : <span>{x}</span>}
            </li>
          ))}
        </Tag>
        {editable && addBtn(() => addItem(k), addLabel)}
      </>
    );
  };

  // One numbered section card. `show` is whether it has anything to say in read mode.
  const section = (n, title, show, children) => {
    if (!editable && !show) return null;
    return (
      <section className="orx-sec" key={title}>
        <h3><span className="orx-n">{n}</span>{title}</h3>
        {children}
      </section>
    );
  };

  // Small key facts in a row (diagnosis, stage, current treatment).
  const facts = (rows) => {
    const shown = rows.filter(([, v]) => editable || hasText(v));
    if (!shown.length) return null;
    return (
      <dl className="orx-facts">
        {shown.map(([label, v, onEdit]) => (
          <div key={label}><dt>{label}</dt><dd>{editable ? <Grow value={v} onChange={onEdit} placeholder={label} rows={1} /> : v}</dd></div>
        ))}
      </dl>
    );
  };

  const summary = hasText(d.summary) ? d.summary : (so.overallOpinion || '');
  const answers = (d.answers || []).filter((a) => editable || hasText(a.answer));
  const reviewed = (d.reportsReviewed || []).filter(hasText);
  const recs = (d.recommendations || []).filter(hasText);
  const qs = (d.doctorQuestions || []).filter(hasText);
  const asked = hasText(question) ? question : (answers[0] && answers[0].question) || '';

  const yourQuestions = (editable || answers.length > 0) && (
    <div className="orx-asked">
      <h4>You asked</h4>
      {(editable ? d.answers || [] : answers).map((a, i) => (
        <div className="orx-qa" key={i}>
          {editable ? (
            <>
              <Grow value={a.question} onChange={(v) => setAnswer(i, { question: v })} placeholder="The patient's question" rows={1} />
              <Grow value={a.answer} onChange={(v) => setAnswer(i, { answer: v })} placeholder="The answer" />
              {delBtn(() => { const x = [...(d.answers || [])]; x.splice(i, 1); set({ answers: x }); })}
            </>
          ) : <><strong>{a.question}</strong><p>{a.answer}</p></>}
        </div>
      ))}
      {editable && addBtn(() => set({ answers: [...(d.answers || []), { question: '', answer: '' }] }), 'Add a question')}
    </div>
  );

  const summaryField = field('', summary, (v) => set({ summary: v }), 'A short summary in plain language…');
  const treatmentFacts = facts([['Treatment advised', header.currentTreatment, (v) => setIn('header', { currentTreatment: v })]]);

  let body;
  if (service === 'cmd') {
    body = [
      section(1, 'Your question', hasText(asked), <p className="orx-quote">{asked}</p>),
      section(2, 'Answer', hasText(summary) || answers.length > 0, <>{summaryField}{answers.length > 0 && answers.map((a, i) => <p key={i}>{a.answer}</p>)}</>),
      section(3, 'What to ask your doctor', qs.length > 0, editList('doctorQuestions', 'Add a question', { numbered: true })),
    ];
  } else if (service === 'tpr') {
    body = [
      section(1, 'Summary', hasText(summary) || answers.length > 0, <>{summaryField}{yourQuestions}</>),
      section(2, 'Your plan', hasText(header.currentTreatment) || hasText(so.treatmentReview) || recs.length > 0, <>
        {treatmentFacts}
        {field('', so.treatmentReview, (v) => setIn('secondOpinion', { treatmentReview: v }), 'Does the plan fit the reports, cancer type and stage?')}
        {editList('recommendations', 'Add a recommendation')}
      </>),
      section(3, 'Points to clarify', qs.length > 0, editList('doctorQuestions', 'Add a point', { numbered: true })),
    ];
  } else {
    body = [
      section(1, 'Summary', hasText(summary) || answers.length > 0, <>{summaryField}{yourQuestions}</>),
      section(2, 'Reports reviewed', reviewed.length > 0, editList('reportsReviewed', 'Add a report')),
      section(3, 'Diagnosis and stage', [header.diagnosis, header.cancerType, header.stage, so.diagnosisReview, so.investigationsReview].some(hasText), <>
        {facts([
          ['Diagnosis', header.diagnosis, (v) => setIn('header', { diagnosis: v })],
          ['Cancer type', header.cancerType, (v) => setIn('header', { cancerType: v })],
          ['Stage', header.stage, (v) => setIn('header', { stage: v })],
        ])}
        {field('', so.diagnosisReview, (v) => setIn('secondOpinion', { diagnosisReview: v }), 'Is the diagnosis right? Is the stage right?')}
        {field('What the reports show', so.investigationsReview, (v) => setIn('secondOpinion', { investigationsReview: v }))}
      </>),
      section(4, 'Your treatment plan', hasText(header.currentTreatment) || hasText(so.treatmentReview) || recs.length > 0, <>
        {treatmentFacts}
        {field('', so.treatmentReview, (v) => setIn('secondOpinion', { treatmentReview: v }), 'Does the advised plan fit this case?')}
        {(editable || recs.length > 0) && <h4 className="orx-sub">Recommendations</h4>}
        {editList('recommendations', 'Add a recommendation')}
      </>),
      section(5, 'Options to discuss', hasText(so.alternatives) || hasText(so.additionalTests), <>
        {field('Other options', so.alternatives, (v) => setIn('secondOpinion', { alternatives: v }))}
        {field('Tests worth discussing', so.additionalTests, (v) => setIn('secondOpinion', { additionalTests: v }))}
      </>),
      section(6, 'Questions for your treating doctor', qs.length > 0, editList('doctorQuestions', 'Add a question', { numbered: true })),
    ];
  }

  const ageSex = [patient.age, patient.gender].filter(Boolean).join(' · ');
  return (
    <div className="report orp-report orx-report">
      <header className="orx-head">
        <div className="orx-brand">{Shield}<span><b>DBL International</b><small>Clinical Oncology Pharmacy &amp; Cancer Second Opinion Centre</small></span></div>
        <span className="orx-eyebrow">{SERVICE_NAME[service] || SERVICE_NAME.so} report</span>
        <h2 className="orx-name">{patient.name || 'Patient'}</h2>
        <span className="orx-meta">{[ageSex, `Released ${fmtDate(date)}`, caseId].filter(Boolean).join(' · ')}</span>
      </header>

      {body}

      <section className="orx-sign">
        <span className="orx-avatar">{UserIco}</span>
        <div>
          <strong>{doctor || 'DBL specialist'}</strong>
          <span>Reviewing specialist, DBL International</span>
          <small>Checked and released by DBL</small>
        </div>
      </section>
      <p className="orx-disclaimer">This opinion is based on the reports shared with us. The treating doctor stays in charge of treatment. Not an emergency service: in an emergency, go to the nearest hospital.</p>
    </div>
  );
}
