import { Link } from 'react-router-dom';
import Header from '../components/Header.jsx';
import Footer from '../components/Footer.jsx';
import { useCatalog, rupee } from '../lib/journey.jsx';

// Refund & Cancellation policy. Razorpay's website review looks for this as its own page
// (alongside Terms, Privacy and Contact). Same layout as the Terms page.
const UPDATED = 'December 7, 2026';

export default function RefundPolicy() {
  const { byKey } = useCatalog();
  const so = byKey('so');
  const SECTIONS = [
    {
      h: '1. What you pay for',
      body: [
        `The Cancer Second Opinion costs ${rupee(so.price)}, shown before you pay. It covers a written opinion from a specialist oncologist on the reports you send, delivered within ${so.time} of receiving the patient's complete details and reports.`,
        'You pay once, online, through our payment partner Razorpay (UPI, debit or credit card, or netbanking). We do not store your card or bank details.',
      ],
    },
    {
      h: '2. Full refund',
      body: ['You get a full refund if:'],
      list: [
        "You cancel before you send the patient's full details and reports after payment.",
        'You cancel after sending them, but before a specialist has been assigned to the case.',
        "We cannot take the case on, for example because no suitable specialist is available or the reports are not enough for a responsible opinion and cannot be completed.",
        'You were charged more than once for the same case. The extra payment is refunded in full.',
      ],
    },
    {
      h: '3. When a refund is not possible',
      list: [
        'Once a specialist has started reviewing the case, the fee is not refundable, because the specialist’s time has been committed.',
        'After the written opinion has been delivered.',
        'Because you disagree with the medical opinion. You can still ask the care team questions about the report through Messages at no extra cost.',
      ],
    },
    {
      h: '4. If we are late',
      body: [
        `If the written opinion is not delivered within ${so.time} of receiving the complete details and reports, and the delay is on our side, you may cancel before it is delivered and receive a full refund.`,
      ],
    },
    {
      h: '5. How to cancel or ask for a refund',
      body: [
        'Write to support@dblhealthcare.com or message us on WhatsApp with your Case ID (for example DBL-SO-24682) and the reason. You can also send the request from Messages in your case.',
        'We reply within 2 working days and confirm whether the refund is approved.',
      ],
    },
    {
      h: '6. How long a refund takes',
      body: [
        'Approved refunds are sent back to the same account or card you paid with. Banks usually credit it within 5 to 7 working days of approval. We cannot refund to a different account.',
      ],
    },
    {
      h: '7. Money deducted but payment failed',
      body: [
        'If money left your account but your case still shows "waiting for payment", the payment did not complete. Your bank reverses it automatically, usually within 5 to 7 working days. If it has not come back after that, write to us with the date, the amount and your UPI or bank reference number.',
      ],
    },
    {
      h: '8. Delivery of the service',
      body: [
        'This is an online service. Nothing is shipped. The written opinion appears in your account under My Cases, and we email you when it is ready. You can download it as a PDF.',
      ],
    },
  ];

  return (
    <>
      <Header />
      <section className="legal">
        <div className="container">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            <Link to="/">Home</Link> <span>›</span> Refund &amp; Cancellation Policy
          </nav>

          <header className="legal-head">
            <span className="jn-eyebrow">Legal</span>
            <h1>Refund &amp; Cancellation Policy</h1>
            <p className="legal-updated">Last updated: {UPDATED}</p>
            <p className="legal-lede">When you can cancel, when you get your money back, and how long it takes.</p>
          </header>

          <div className="legal-body">
            {SECTIONS.map((sec) => (
              <div className="legal-section" key={sec.h}>
                <h2>{sec.h}</h2>
                {sec.body && sec.body.map((p, i) => <p key={i}>{p}</p>)}
                {sec.list && <ul>{sec.list.map((li, i) => <li key={i}>{li}</li>)}</ul>}
              </div>
            ))}
            <div className="legal-section">
              <h2>9. Contact us</h2>
              <p>
                Questions about a payment or refund? Email{' '}
                <a href="mailto:support@dblhealthcare.com">support@dblhealthcare.com</a> or use our{' '}
                <Link to="/contact">Contact page</Link>. See also our <Link to="/terms">Terms &amp; Conditions</Link> and{' '}
                <Link to="/privacy">Privacy Policy</Link>.
              </p>
            </div>
          </div>
        </div>
      </section>
      <Footer />
    </>
  );
}
