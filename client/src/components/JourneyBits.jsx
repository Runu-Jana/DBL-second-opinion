// Small public-site pieces from the patient-journey reference: the WhatsApp button (home page
// only), the sticky "Get a Second Opinion" bar on phones, and the emergency line.
import { Link } from 'react-router-dom';
import { useLang } from '../i18n.jsx';
import { useAuth } from '../context/AuthContext.jsx';

// TODO(client): replace with DBL's WhatsApp Business number (digits only, with country code).
export const WHATSAPP_NUMBER = '910000000000';

// Where "Get a Second Opinion" goes: the service page, which shows the price before the form.
export const SO_PATH = '/services/second-opinion';

// Start a case: signed in -> the form; signed out -> mobile sign-in first.
export function useStartPath(service = 'so') {
  const { session } = useAuth();
  return session ? `/start?service=${service}` : `/login?service=${service}`;
}

export function WhatsAppButton() {
  const { t } = useLang();
  return (
    <a className="pj-wa" href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer" aria-label="Chat with DBL on WhatsApp">
      <span className="pj-wa-label">{t('so.waLabel')}<small>{t('so.waHours')}</small></span>
      <span className="pj-wa-dot">
        <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M16.04 3C9.4 3 4 8.36 4 14.98c0 2.3.66 4.54 1.9 6.47L4 29l7.75-1.86a12.1 12.1 0 0 0 4.29.78h.01C22.68 27.92 28 22.56 28 15.94 28 9.32 22.68 3 16.04 3Zm0 22.6c-1.35 0-2.68-.27-3.92-.8l-.28-.12-4.6 1.1 1.15-4.4-.18-.29a9.6 9.6 0 0 1-1.5-5.13c0-5.33 4.06-9.66 9.33-9.66 5.24 0 9.5 4.33 9.5 9.66s-4.26 9.64-9.5 9.64Zm5.3-7.2c-.29-.15-1.72-.85-1.99-.95-.27-.1-.46-.15-.66.15-.19.29-.76.95-.93 1.14-.17.2-.34.22-.63.07-.29-.15-1.22-.45-2.33-1.43-.86-.77-1.44-1.71-1.61-2-.17-.29-.02-.45.13-.6.13-.13.29-.34.44-.51.15-.17.19-.29.29-.49.1-.2.05-.37-.02-.51-.07-.15-.66-1.58-.9-2.16-.24-.57-.48-.49-.66-.5h-.56c-.2 0-.51.07-.78.37-.27.29-1.02 1-1.02 2.43s1.05 2.82 1.2 3.01c.15.2 2.06 3.14 4.99 4.4.7.3 1.24.48 1.67.62.7.22 1.34.19 1.84.12.56-.08 1.72-.7 1.97-1.38.24-.68.24-1.26.17-1.38-.07-.12-.27-.2-.56-.34Z" /></svg>
      </span>
    </a>
  );
}

export function MobileCta() {
  const { t } = useLang();
  return (
    <div className="pj-mcta">
      <Link className="pj-btn primary block" to={SO_PATH}>{t('so.cta')}</Link>
    </div>
  );
}
