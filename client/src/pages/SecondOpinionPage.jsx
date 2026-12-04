import { Link } from 'react-router-dom';
import Header from '../components/Header.jsx';
import Footer from '../components/Footer.jsx';
import Seo from '../components/Seo.jsx';
import { useStartPath } from '../components/JourneyBits.jsx';
import { useLang } from '../i18n.jsx';
import { useCatalog, rupee, Ic } from '../lib/journey.jsx';

const list = (v) => (Array.isArray(v) ? v : []);

// The Second Opinion service page: who it is for, what is included, what to keep ready, and the
// price — before anyone starts the form. One button: Start your case.
export default function SecondOpinionPage() {
  const { t } = useLang();
  const { byKey } = useCatalog();
  const svc = byKey('so');
  const start = useStartPath('so');
  return (
    <>
      <Seo title={t('so.soName')} description={t('so.soOneLine')} />
      <Header active="services" />
      <main className="pj-page" style={{ background: '#fff' }}>
        <div className="pj-wrap pj-stack" style={{ gap: 26 }}>
          <Link className="pj-back" to="/">{Ic.back}{t('so.svcBack')}</Link>
          <div className="pj-split">
            <div className="pj-stack" style={{ gap: 24 }}>
              <div className="pj-stack-s"><span className="pj-eyebrow">{t('so.eyebrow')}</span><h1 className="pj-h1">{t('so.soName')}</h1><p className="pj-soft" style={{ margin: 0, fontSize: '1.12rem' }}>{t('so.soOneLine')}</p></div>
              <div className="pj-grid2">
                <div className="pj-card pj-stack"><h2>{t('so.svcGood')}</h2><ul className="hm-ticks">{list(t('so.soGood')).map((g) => <li key={g}>{g}</li>)}</ul></div>
                <div className="pj-card pj-stack"><h2>{t('so.svcNot')}</h2><ul className="hm-ticks no">{list(t('so.soNot')).map((g) => <li key={g}>{g}</li>)}</ul></div>
              </div>
              <div className="pj-card pj-stack"><h2>{t('so.svcIncl')}</h2><ul className="hm-ticks">{list(t('so.soIncl')).map((g) => <li key={g}>{g}</li>)}</ul></div>
              <div className="pj-card pj-stack">
                <h2>{t('so.svcReady')}</h2>
                <div className="pj-doctypes">{list(t('so.soDocs')).map((d) => <div className="pj-doctype" key={d}><span>{d}</span><span style={{ width: 20, color: 'var(--teal)', flex: 'none' }}>{Ic.doc}</span></div>)}</div>
                <p className="pj-hint" style={{ margin: 0 }}>{t('so.svcReadyHint')}</p>
              </div>
              <p className="pj-muted pj-small" style={{ margin: 0 }}>{t('so.emergency')}</p>
            </div>
            <aside className="pj-card lift pj-stack pj-sticky">
              <strong style={{ fontSize: 22 }}>{t('so.soName')}</strong>
              <div className="pj-row" style={{ alignItems: 'baseline' }}><span className="pj-price" style={{ fontSize: 40 }}>{rupee(svc.price)}</span><span className="pj-muted">{svc.time}</span></div>
              <ul className="hm-ticks pj-small pj-soft">{list(t('so.svcSteps')).map((g) => <li key={g}>{g}</li>)}</ul>
              <Link className="pj-btn primary block" to={start}>{t('so.svcStart')}</Link>
              <span className="pj-muted pj-small" style={{ textAlign: 'center' }}>{t('so.svcReview')}</span>
            </aside>
          </div>
        </div>
      </main>
      {/* Phones: the price card is far down the page, so keep the price and the button in a bar
          at the bottom of the screen, as in the client's reference. */}
      <div className="pj-mcta">
        <div className="pj-row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
          <span className="pj-stack-s" style={{ gap: 0, lineHeight: 1.2 }}>
            <span className="pj-muted pj-small">{svc.time}</span>
            <strong style={{ fontSize: 20 }}>{rupee(svc.price)}</strong>
          </span>
          <Link className="pj-btn primary" to={start}>{t('so.svcStart')}</Link>
        </div>
      </div>
      <Footer />
    </>
  );
}
