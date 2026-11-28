// Home — built like the leading second-opinion sites, per the patient-journey reference:
// hero -> who it is for -> what we review -> what the report answers -> how it works ->
// who reviews -> free question -> FAQ. One service, one button everywhere: Get a Second Opinion.
// No price here; the price shows on the Second Opinion page, before the form.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import Header from '../components/Header.jsx';
import Footer from '../components/Footer.jsx';
import { WhatsAppButton, MobileCta, SO_PATH } from '../components/JourneyBits.jsx';
import { useLang } from '../i18n.jsx';
import { api } from '../api.js';
import { Ic } from '../lib/journey.jsx';

const I = {
  cloud: <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V4m0 0-4 4m4-4 4 4" /><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" /></svg>,
  clipboard: <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="6" y="4" width="12" height="17" rx="2" /><path d="M9 4V3h6v1" /><path d="M9 10h6M9 14h4" /></svg>,
  shield: <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z" /><path d="m9 12 2 2 4-4" /></svg>,
  doc: <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M14 3H6v18h12V7z" /><path d="M14 3v4h4" /><path d="M9 13h6" /><path d="M9 17h4" /></svg>,
  experts: <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5" /><circle cx="17" cy="9" r="2.5" /><path d="M13.5 20c.4-2.6 2-4 3.5-4s3.1 1.4 3.5 4" /></svg>,
};
const WHEN_ICONS = [Ic.shield, Ic.q, Ic.chat, Ic.clip, Ic.clock, Ic.user];
const list = (v) => (Array.isArray(v) ? v : []);

function AskUs() {
  const { t } = useLang();
  const [q, setQ] = useState('');
  const [phone, setPhone] = useState('');
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (e) => {
    e.preventDefault(); setErr('');
    if (q.trim().length < 10) { setErr('Please write your question (a sentence is enough).'); return; }
    if (!/^[6-9]\d{9}$/.test(phone)) { setErr('Enter a 10-digit Indian WhatsApp number.'); return; }
    setBusy(true);
    try { await api('/contact/ask', { method: 'POST', auth: false, body: JSON.stringify({ question: q, phone }) }); setSent(true); }
    catch (ex) { setErr(ex.message); } finally { setBusy(false); }
  };
  return (
    <div className="hm-ask" id="ask">
      <div className="pj-stack-s" style={{ maxWidth: 440 }}>
        <strong style={{ fontSize: 22, lineHeight: 1.3 }}>{t('so.askTitle')}</strong>
        <p style={{ margin: 0 }}>{t('so.askSub')}</p>
      </div>
      {sent ? (
        <div className="pj-card pj-stack-s hm-ask-card" role="status"><strong>{t('so.askSent')}</strong><span className="pj-soft">{t('so.askSentSub')}</span></div>
      ) : (
        <form className="pj-card pj-stack hm-ask-card" onSubmit={send} noValidate>
          <div className="pj-field"><label htmlFor="ask-q">{t('so.askQ')}</label>
            <textarea id="ask-q" className="pj-textarea" style={{ minHeight: 96 }} maxLength={300} placeholder={t('so.askQph')} value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="pj-field"><label htmlFor="ask-p">{t('so.askPhone')}</label>
            <div className="pj-prefix"><span>+91</span><input id="ask-p" className="pj-input" type="tel" inputMode="numeric" maxLength={10} autoComplete="tel-national" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} /></div></div>
          {err && <span className="pj-err" role="alert">{err}</span>}
          <button className="pj-btn primary block" disabled={busy}>{busy ? 'Sending…' : t('so.askSend')}</button>
        </form>
      )}
    </div>
  );
}

export default function Home() {
  const { t } = useLang();

  return (
    <>
      <Header active="home" />

      {/* HERO — full-bleed photo background */}
      <section className="hero" id="home">
        <div className="hero-bg-photo" aria-hidden="true">
          <picture>
            <source media="(max-width:900px)" srcSet="/hero-mobile.jpg" />
            <img src="/hero.png" alt="" />
          </picture>
        </div>
        <div className="hero-overlay" aria-hidden="true" />
        <div className="container hero-container">
          <div className="hero-copy">
            <p className="hero-eyebrow"><span className="eyebrow-line" /> {t('so.eyebrow')}</p>
            <h1>{t('so.h1a')}<br /><span className="accent">{t('so.h1b')}</span></h1>
            <p className="hero-sub">{t('so.sub')}</p>
            <div className="hero-actions">
              <Link className="btn btn-primary btn-stacked" to={SO_PATH}>
                <span className="btn-ico">{I.cloud}</span>
                <span className="btn-lines"><strong>{t('so.cta')}</strong><em>{t('so.ctaSub')}</em></span>
              </Link>
              <a className="btn btn-outline btn-stacked" href="#how">
                <span className="btn-ico">{I.clipboard}</span>
                <span className="btn-lines"><strong>{t('so.how')}</strong><em>{t('so.howSub')}</em></span>
              </a>
            </div>
            <div className="hero-trust">
              <span className="trust-item"><span className="ti-ico">{I.experts}</span><span className="ti-label">{t('so.trust1')}</span></span>
              <span className="trust-item"><span className="ti-ico">{I.doc}</span><span className="ti-label">{t('so.trust2')}</span></span>
              <span className="trust-item"><span className="ti-ico">{I.shield}</span><span className="ti-label">{t('so.trust3')}</span></span>
            </div>
          </div>
        </div>
      </section>

      {/* WHO IT IS FOR */}
      <section className="hm-section hm-band" id="who">
        <div className="pj-wrap">
          <div className="hm-head"><h2>{t('so.whenTitle')}</h2><span className="section-underline" /><p>{t('so.whenSub')}</p></div>
          <div className="hm-grid3">
            {list(t('so.when')).map(([title, body], i) => (
              <div className="pj-card pj-stack-s" key={title}>
                <span className="pj-icon-round">{WHEN_ICONS[i]}</span>
                <strong style={{ fontSize: 18 }}>{title}</strong>
                <span className="pj-soft pj-small">{body}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* WHAT WE REVIEW */}
      <section className="hm-section">
        <div className="pj-wrap hm-split">
          <div className="pj-stack-s"><span className="pj-eyebrow">{t('so.reviewEyebrow')}</span><h2 className="hm-h2">{t('so.reviewTitle')}</h2><p className="pj-soft" style={{ margin: 0 }}>{t('so.reviewSub')}</p></div>
          <ul className="pj-doctypes" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {list(t('so.reviewed')).map(([title, body]) => (
              <li className="pj-doctype" key={title} style={{ background: '#fff', alignItems: 'flex-start' }}>
                <span className="pj-stack-s" style={{ gap: 2 }}><strong>{title}</strong><span className="pj-soft pj-small">{body}</span></span>
                <span style={{ color: 'var(--teal)', width: 20, flex: 'none' }}>{Ic.doc}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* WHAT YOUR REPORT ANSWERS */}
      <section className="hm-section hm-band">
        <div className="pj-wrap hm-split">
          <div className="pj-stack" style={{ gap: 22 }}>
            <span className="pj-eyebrow">{t('so.answersEyebrow')}</span>
            <h2 className="hm-h2">{t('so.answersTitle')}</h2>
            <ol className="pj-stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: 18 }}>
              {list(t('so.answers')).map(([title, body], i) => (
                <li className="pj-row" key={title} style={{ flexWrap: 'nowrap', alignItems: 'flex-start', gap: 14 }}>
                  <span className="hm-num">{i + 1}</span>
                  <span className="pj-stack-s" style={{ gap: 2 }}><strong style={{ fontSize: 18 }}>{title}</strong><span className="pj-soft">{body}</span></span>
                </li>
              ))}
            </ol>
          </div>
          <div className="pj-card lift pj-stack hm-peek" aria-label="Report preview, sample layout">
            <div className="pj-row pj-between"><strong>{t('so.sampleReport')}</strong><span className="pj-sample">{t('so.sampleLayout')}</span></div>
            <div className="hm-line" style={{ width: '70%' }} /><div className="hm-line" /><div className="hm-line" style={{ width: '85%' }} />
            <strong className="pj-small">{t('so.sampleDiag')}</strong><div className="hm-line" /><div className="hm-line" style={{ width: '60%' }} />
            <strong className="pj-small">{t('so.samplePlan')}</strong><div className="hm-line" /><div className="hm-line" style={{ width: '78%' }} />
            <strong className="pj-small">{t('so.sampleOptions')}</strong><div className="hm-line" style={{ width: '90%' }} />
            <div className="pj-row" style={{ color: 'var(--teal)' }}><span style={{ width: 22 }}>{Ic.user}</span><span className="pj-small pj-soft">{t('so.sampleSign')}</span></div>
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section className="hm-section" id="how">
        <div className="pj-wrap">
          <div className="hm-head"><h2>{t('so.howTitle')}</h2><span className="section-underline" /><p>{t('so.howLead')}</p></div>
          <ol className="hm-grid2" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {list(t('so.steps')).map(([title, body], i) => (
              <li className="pj-card pj-stack-s" key={title}><span className="hm-num">{i + 1}</span><strong style={{ fontSize: 19 }}>{title}</strong><span className="pj-soft">{body}</span></li>
            ))}
          </ol>
          <div className="pj-row" style={{ justifyContent: 'center', marginTop: 28 }}><Link className="pj-btn primary" to={SO_PATH}>{t('so.cta')}</Link></div>
        </div>
      </section>

      {/* WHO REVIEWS */}
      <section className="hm-section hm-band">
        <div className="pj-wrap hm-split">
          <div className="pj-stack-s">
            <span className="pj-eyebrow">{t('so.whoEyebrow')}</span>
            <h2 className="hm-h2">{t('so.whoTitle')}</h2>
            <p className="pj-soft" style={{ margin: 0 }}>{t('so.whoSub')}</p>
            <Link to="/oncologists" style={{ fontWeight: 700, color: 'var(--teal-dark)', padding: '10px 0' }}>{t('so.meet')} →</Link>
          </div>
          <div className="pj-stack-s">
            <span className="pj-label">{t('so.cancersLabel')}</span>
            <div className="pj-row" style={{ gap: 8 }}>{list(t('so.cancers')).map((c) => <span className="pj-tag" key={c}>{c}</span>)}</div>
          </div>
        </div>
      </section>

      {/* FREE QUESTION + FAQ */}
      <section className="hm-section">
        <div className="pj-wrap pj-stack" style={{ gap: 40 }}>
          <AskUs />
          <div className="hm-split" id="faq">
            <div className="pj-stack-s"><h2 className="hm-h2">{t('so.faqTitle')}</h2><span className="section-underline" /></div>
            <div className="hm-faq">
              {list(t('so.faq')).map(([q, a], i) => (
                <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>
              ))}
            </div>
          </div>
        </div>
      </section>

      <Footer />
      <MobileCta />
      <WhatsAppButton />
    </>
  );
}

/* Shown when the API has no services yet (or is unreachable) — mirrors the seeded catalogue. */
export const FALLBACK_SERVICES = [
  { id: 1, title: 'Cancer Medical Second Opinion', icon: 'report', price: 2999, description: 'Expert opinion on your diagnosis and treatment plan.', featured: true },
  { id: 2, title: 'Clinical Oncology Pharmacy Review', icon: 'pill', price: 999, description: 'Medication review by clinical oncology experts.' },
  { id: 3, title: 'Multidisciplinary Tumour Board', icon: 'board', price: 12999, description: 'Case review by multiple cancer specialists together.', featured: true },
  { id: 4, title: 'Video Consultation', icon: 'video', price: 1499, description: 'Discuss your case with experts over a video call.' },
  { id: 5, title: 'Patient Assistance Services', icon: 'heart', price: 4999, description: 'Hospital selection, appointment booking & care coordination.' },
  { id: 6, title: 'Treatment Plan Review', icon: 'plan', price: 2999, description: 'A thorough review of your current treatment plan.' },
  { id: 7, title: 'Chemotherapy Review', icon: 'chemo', price: 1499, description: 'Chemotherapy medicines review and expert guidance.' },
  { id: 8, title: 'Side-Effect Management', icon: 'shield', price: 1499, description: 'Management strategies for treatment side effects.' },
  { id: 9, title: 'Nationwide Patient Assistance', icon: 'globe', price: 4999, description: 'Complete support for patients across the country.' },
  { id: 10, title: 'Dedicated Care Manager', icon: 'manager', price: 9999, priceUnit: '/month', description: 'A personal care manager for complete, ongoing support.' },
];
