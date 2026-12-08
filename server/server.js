// DBL International — Express server: serves the static frontend + JSON API
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const oncologistsRouter = require('./routes/oncologists');
const servicesRouter = require('./routes/services');
const pricingRouter = require('./routes/pricing');
const blogRouter = require('./routes/blog');
const authRouter = require('./routes/auth');
const uploadRouter = require('./routes/upload');
const patientsRouter = require('./routes/patients');
const staffRouter = require('./routes/staff');
const appointmentsRouter = require('./routes/appointments');
const consultationsRouter = require('./routes/consultations');
const doctorRouter = require('./routes/doctor');
const counsellorRouter = require('./routes/counsellor');
const patientPortalRouter = require('./routes/patient');
const doctorApplicationsRouter = require('./routes/doctorApplications');
const contactRouter = require('./routes/contact');
const casesRouter = require('./routes/cases');
const paymentsRouter = require('./routes/payments');
const messagesRouter = require('./routes/messages');
const notificationsRouter = require('./routes/notifications');
const profilesRouter = require('./routes/profiles');
const chatRouter = require('./routes/chat');
const storage = require('./lib/storage');
const M = require('./routes/modules');

const app = express();
const PORT = process.env.PORT || 5177;
const ROOT = path.join(__dirname, '..');
const CLIENT_DIST = path.join(ROOT, 'client', 'dist');

// Behind a hosting proxy (Railway, and anything else that terminates TLS in front of us)
// — required so rate limiting sees the real client IP rather than the proxy's.
app.set('trust proxy', 1);

// Security headers: HSTS, X-Frame-Options, nosniff, referrer-policy, and a Content Security
// Policy. The CSP only lets the browser run scripts from this site and Razorpay's checkout, so
// even if someone slipped markup into a page it could not run code or send sign-in tokens away.
// Files (uploads) are served from this origin; images may also be data:/blob: (previews).
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://checkout.razorpay.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      mediaSrc: ["'self'", 'blob:', 'https:'],
      connectSrc: ["'self'", 'https://api.razorpay.com', 'https://lumberjack.razorpay.com', 'https://checkout.razorpay.com'],
      frameSrc: ["'self'", 'blob:', 'https://api.razorpay.com', 'https://checkout.razorpay.com'],
      workerSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'", 'https://api.razorpay.com'],
      frameAncestors: ["'self'"],
      // Live site only: on http://localhost this would rewrite every request to https.
      ...(process.env.NODE_ENV === 'production' ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },   // Razorpay's bank pages open as popups
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// CORS — restrict to an allowlist in production. Set CORS_ORIGINS="https://yourdomain.com"
// (comma-separated for several). Unset = reflect origin (fine for local dev).
// On the live site with no CORS_ORIGINS set, only the site's own address (with and without www).
const siteOrigins = () => {
  try {
    const u = new URL(process.env.PUBLIC_URL);
    const bare = u.host.replace(/^www\./, '');
    return [`${u.protocol}//${bare}`, `${u.protocol}//www.${bare}`];
  } catch { return []; }
};
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
  .concat(!process.env.CORS_ORIGINS && process.env.NODE_ENV === 'production' ? siteOrigins() : []);
app.use(cors({ origin: ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS : true }));

// Razorpay signs the exact bytes it sends, so the webhook needs the raw body, not parsed JSON.
app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));

// Throttle sensitive endpoints per IP against brute force / abuse (and API-cost blowouts).
// RATE_LIMIT=off switches them off for the test suites, which make hundreds of calls to these
// routes in a minute and would otherwise need a server restart between runs (the counters live
// in memory). Ignored in production, so the switch cannot be left on by accident.
const limitsOff = process.env.RATE_LIMIT === 'off' && process.env.NODE_ENV !== 'production';
const limiter = (windowMs, max) => (limitsOff
  ? (_req, _res, next) => next()
  : rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many requests. Please try again in a little while.' } }));
app.use('/api/auth', limiter(15 * 60 * 1000, 40));         // login / signup / forgot / reset
app.use('/api/contact/otp', limiter(10 * 60 * 1000, 12));  // WhatsApp OTP (cost + spam)
app.use('/api/chat', limiter(60 * 1000, 20));              // AI chat (Anthropic cost)
app.use('/api/upload', limiter(15 * 60 * 1000, 30));   // public report uploads (memory + storage cost)
app.use('/api/cases', limiter(15 * 60 * 1000, 300));   // signed-in case form (file uploads)
app.use('/api/contact/ask', limiter(60 * 60 * 1000, 5));   // free "Ask us" box (spam)

// ---- API ----
app.use('/api/oncologists', oncologistsRouter);
app.use('/api/services', servicesRouter);
app.use('/api/pricing', pricingRouter);
app.use('/api/blog', blogRouter);
app.use('/api/auth', authRouter);
app.use('/api/upload', uploadRouter);
app.use('/api/patients', patientsRouter);
app.use('/api/staff', staffRouter);
app.use('/api/appointments', appointmentsRouter);
app.use('/api/consultations', consultationsRouter);
app.use('/api/doctor', doctorRouter);
app.use('/api/counsellor', counsellorRouter);
app.use('/api/cases', casesRouter);
app.use('/api/portal', patientPortalRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/doctor-applications', doctorApplicationsRouter);
app.use('/api/contact', contactRouter);
app.use('/api/messages', messagesRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/profiles', profilesRouter);
app.use('/api/chat', chatRouter);
app.use('/api/reports', M.reports);
app.use('/api/treatment-plans', M.treatmentPlans);
app.use('/api/second-opinions', M.secondOpinions);
app.use('/api/medications', M.medications);
app.use('/api/invoices', M.invoices);
app.use('/api/lab-tests', M.labTests);
app.use('/api/users', M.users);
app.use('/api/announcements', M.announcements);
app.use('/api/activity', M.activity);
app.use('/api/settings', M.settings);

app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Deep check — says whether the database is reachable AND whether the schema was pushed.
app.get('/api/health/db', require('./lib/dbhealth'));

// ---- Uploaded files (doctor photos, patient reports) — streamed from R2 or local disk ----
app.get('/uploads/:key', async (req, res) => {
  try {
    // Patient documents: never indexed by search engines, never kept in shared caches.
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.set('Cache-Control', 'private, max-age=3600');
    const found = await storage.streamTo(req.params.key, res);
    if (!found && !res.headersSent) res.status(404).send('Not found');
  } catch (e) {
    console.error('file stream error:', e);
    if (!res.headersSent) res.status(500).send('Error serving file');
  }
});

// ---- SEO: robots.txt + a live sitemap (host-aware, so it works on any domain) ----
const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin',
      'Disallow: /doctor',
      'Disallow: /dashboard',
      'Disallow: /api/',
      'Disallow: /uploads/',
      'Disallow: /report',
      '',
      `Sitemap: ${baseUrl(req)}/sitemap.xml`,
      '',
    ].join('\n'),
  );
});

// Public, indexable pages. Login-gated areas (admin/doctor/dashboard) are intentionally omitted.
const STATIC_PAGES = ['/', '/services/second-opinion', '/oncologists', '/how-it-works', '/contact', '/resources', '/about', '/privacy', '/terms'];

app.get('/sitemap.xml', async (req, res) => {
  const base = baseUrl(req);
  const urls = STATIC_PAGES.map((p) => ({ loc: base + p, priority: p === '/' ? '1.0' : '0.7' }));
  try {
    const prisma = require('./db');
    const [docs, services] = await Promise.all([
      prisma.oncologist.findMany({ where: { active: true }, select: { id: true, updatedAt: true } }),
      prisma.service.findMany({ where: { active: true }, select: { id: true, updatedAt: true } }),
    ]);
    for (const d of docs) urls.push({ loc: `${base}/oncologists/${d.id}`, lastmod: d.updatedAt, priority: '0.6' });
    for (const s of services) urls.push({ loc: `${base}/services/${s.id}`, lastmod: s.updatedAt, priority: '0.6' });
  } catch (e) { console.error('sitemap db error:', e.message); /* still return the static pages */ }

  const body = urls.map((u) => `  <url><loc>${u.loc}</loc>${u.lastmod ? `<lastmod>${new Date(u.lastmod).toISOString().slice(0, 10)}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>${u.priority}</priority></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`);
});

// ---- Built React app (client/dist) ----
// Vite fingerprints every asset, so those can be cached for a year — a new build produces new
// filenames. index.html must NOT be, because it is the file that points at them: cache it and a
// returning browser keeps loading yesterday's bundle and the deploy looks like it never happened.
app.use(express.static(CLIENT_DIST, {
  index: false,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
    else if (/[.-][A-Za-z0-9_-]{8,}\.(js|css|woff2?|png|jpe?g|svg|webp)$/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
}));

// index.html carries absolute URLs — the canonical link, the Open Graph and Twitter images,
// and the schema.org organisation block. Social scrapers and crawlers do not run our JS, so
// those static values are what they read, and a hardcoded host is wrong the moment the site
// moves: it pointed at Render, then at a domain that was not live yet. Rewriting them to
// whatever host actually served the page means they are right on the Railway address today
// and on the custom domain the day it is switched on, with nothing to remember.
const INDEX_HTML = path.join(CLIENT_DIST, 'index.html');
const BAKED_ORIGIN = /https:\/\/(www\.)?(dblhealthcare\.com|dbl-second-opinion\.onrender\.com)/g;
let indexTemplate = null;

function sendIndex(req, res) {
  res.setHeader('Cache-Control', 'no-cache');   // never pin the file that names the bundles
  try {
    // Cached in production, where a new build means a new process. In development the file is
    // rebuilt under a running server, and a cached copy would keep serving the previous bundle
    // long after the rebuild — which looks exactly like the change not working.
    if (indexTemplate === null || process.env.NODE_ENV !== 'production') {
      indexTemplate = fs.readFileSync(INDEX_HTML, 'utf8');
    }
    const origin = `${req.protocol}://${req.get('host')}`;
    let html = indexTemplate.replace(BAKED_ORIGIN, origin);
    // The baked canonical is the site root, so every route was claiming to be a duplicate of
    // the homepage to any crawler that does not run JS. Point it at the page being served.
    const clean = req.path.replace(/\/+$/, '') || '/';
    html = html.replace(/<link rel="canonical" href="[^"]*"/,
      `<link rel="canonical" href="${origin}${clean === '/' ? '/' : clean}"`);
    res.type('html').send(html);
  } catch (e) {
    console.error('could not serve index.html:', e.message);
    res.sendFile(INDEX_HTML);   // fall back to the file as-is rather than 500
  }
}

// SPA fallback: all non-API routes are handled by React Router
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  sendIndex(req, res);
});
// SPA fallback: all non-API routes are handled by React Router
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  res.setHeader('Cache-Control', 'no-cache');   // same reason as above: never pin the entry point
  res.sendFile(path.join(CLIENT_DIST, 'index.html'));
});

// Bind every interface, not just loopback: container platforms (Railway, Fly, Docker) route
// traffic in from outside the container and can't reach a server bound only to localhost.
app.listen(PORT, '0.0.0.0', () => {
  console.log(`DBL International running at http://localhost:${PORT}`);
  console.log(`  • Site:        http://localhost:${PORT}/`);
  console.log(`  • Oncologists: http://localhost:${PORT}/oncologists`);
  console.log(`  • Admin:       http://localhost:${PORT}/admin`);
});
