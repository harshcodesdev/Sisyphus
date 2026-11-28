import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (fs.existsSync('.env')) process.loadEnvFile('.env');

const { default: express } = await import('express');
const { db, q } = await import('./core/db.js');
const { createAuth, currentSession } = await import('./auth/google.js');
const { setupWorkspace } = await import('./setup.js');
const { startScheduler } = await import('./discovery/scheduler.js');
const { startDiscovery } = await import('./discovery/news.js');
const { startMailboxSync } = await import('./outreach/mailbox.js');
const { logoRoute, logoUrl } = await import('./discovery/logos.js');
const { coldReachable } = await import('./discovery/startups.js');
const { aiStatus } = await import('./ai/openrouter.js');
const { api } = await import('./api/index.js');
const { log } = await import('./core/bus.js');

await setupWorkspace();

// Hosted environments need an exact HTTPS origin so OAuth callbacks and secure cookies agree.
const PUBLIC = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.PUBLIC_MODE === '1' || process.env.NODE_ENV === 'production');
const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4300;
const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN;
const origin = process.env.APP_ORIGIN || (railwayDomain ? `https://${railwayDomain}` : `http://localhost:${PORT}`);
const originUrl = new URL(origin);
const localOrigin = ['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname);
if (originUrl.username || originUrl.password || originUrl.pathname !== '/' || originUrl.search || originUrl.hash ||
    (originUrl.protocol !== 'https:' && (!localOrigin || PUBLIC || originUrl.protocol !== 'http:'))) {
  throw new Error('APP_ORIGIN must be an HTTPS origin, or a local HTTP origin for development');
}
const secure = originUrl.protocol === 'https:';
const googleClientId = process.env.GOOGLE_CLIENT_ID || process.env.GMAIL_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || process.env.GMAIL_CLIENT_SECRET;
const googleAllowedEmail = process.env.GOOGLE_ALLOWED_EMAIL?.trim().toLowerCase() || '';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // behind Railway's proxy
// PDF uploads parse their own larger body; everything else is capped at 1 MB.
const json = express.json({ limit: '1mb' });
app.use((req, res, next) => (req.path === '/api/profile/documents' ? next() : json(req, res, next)));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
  if (secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const requestOrigin = req.get('Origin');
    if ((requestOrigin && requestOrigin !== origin) || req.headers['sec-fetch-site'] === 'cross-site')
      return res.status(403).json({ error: 'Request origin is not allowed' });
  }
  next();
});

const publicDir = path.join(here, '..', 'public');
app.use('/landing', express.static(path.join(publicDir, 'landing')));
process.env.GMAIL_REDIRECT_URI ||= new URL('/api/gmail/callback', origin).href;
app.get('/company-logos/:domain', logoRoute);
// Public: startups with the most live openings, for the landing page.
app.get('/featured-startups', (req, res) => {
  // Only teams a cold email can reach, the same rule founder matches use.
  const rows = q.all(`SELECT c.name,c.description,c.domain,c.website,c.startup_status,c.startup_evidence,count(j.id) openings FROM companies c
    JOIN jobs j ON lower(j.employer)=lower(c.name) AND coalesce(j.published_at,j.first_seen_at)>=date('now','-30 days')
    WHERE c.startup_status IN ('startup','review') AND c.domain IS NOT NULL GROUP BY c.id ORDER BY openings DESC LIMIT 40`)
    .filter((c) => coldReachable(c).ok).slice(0, 12);
  res.set('Cache-Control', 'public, max-age=300').json(rows.map((r) => ({
    name: r.name, description: r.description, url: r.website || 'https://' + r.domain, logo: logoUrl(r.domain), openings: r.openings,
  })));
});
for (const file of ['favicon.svg', 'c.mp4', 'theme.css']) app.get('/' + file, (req, res) => res.sendFile(path.join(publicDir, file)));
app.use('/fonts', express.static(path.join(publicDir, 'fonts'), { maxAge: '30d', fallthrough: false }));
app.get('/login', (req, res) => (currentSession(req, secure) ? res.redirect('/') : res.sendFile(path.join(here, 'login.html'))));
app.use('/auth', createAuth({ origin, clientId: googleClientId, clientSecret: googleClientSecret,
  // Locally anyone may sign in. Hosted, set GOOGLE_ALLOWED_EMAIL (a list) or ALLOW_SIGNUPS=1.
  allowedEmail: googleAllowedEmail, openSignup: !PUBLIC || process.env.ALLOW_SIGNUPS === '1',
  // Hosted deployments are open to anyone with the URL, so guest access there is opt-in.
  allowGuest: !PUBLIC || process.env.ALLOW_GUEST === '1' }));

// Gate everything else. /api/health stays open for the platform healthcheck.
app.use((req, res, next) => {
  if (req.path === '/api/health') return next();
  const account = currentSession(req, secure);
  if (account) { req.account = account; return next(); }
  return req.path.startsWith('/api') ? res.status(401).json({ error: 'auth' }) : res.redirect('/login');
});
app.get('/api/health',(req,res) => res.json({ ok:true }));
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found' }));
app.use('/api', (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status >= 400 && error.status < 600 ? error.status : 500;
  const message = status === 400 ? 'Invalid JSON request body' :
    status === 413 ? 'Request body is too large' : 'API request failed';
  res.status(status).json({ error: message });
});
app.use(express.static(publicDir, { index: 'index.html' }));

// Local: loopback on both IPv4 and IPv6 so "localhost" works whichever one the browser picks.
// Public: all interfaces. '::' is dual-stack on Linux (covers IPv4 too), so stop after the first success.
const HOSTS = process.env.HOST ? [process.env.HOST] : PUBLIC ? ['::', '0.0.0.0'] : ['127.0.0.1', '::1'];

function listen(host) {
  return new Promise((resolve, reject) => {
    const server = app.listen(PORT, host);
    server.once('listening', () => resolve(host));
    server.once('error', reject);
  });
}

const bound = [];
for (const host of HOSTS) {
  try {
    bound.push(await listen(host));
    if (PUBLIC && !process.env.HOST) break;
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use on ${host}. Another Sisyphus instance is probably running; stop it first (pkill -f server/index.js) or set PORT.`);
      process.exit(1);
    }
    if (e.code !== 'EADDRNOTAVAIL' && e.code !== 'EAFNOSUPPORT') throw e; // no IPv6 on this machine is fine
    console.warn(`Skipping ${host}: ${e.code}`);
  }
}
if (!bound.length) {
  console.error(`Could not bind port ${PORT}`);
  process.exit(1);
}

const ai = aiStatus();
log('boot', `Sisyphus running on http://localhost:${PORT} (${bound.join(', ')}) · agent: ${ai.configured ? ai.model : 'off (set OPENROUTER_API_KEY)'}`);
if (process.env.DISABLE_SCHEDULER !== '1') startScheduler();
startDiscovery();
startMailboxSync();

// Railway sends SIGTERM on every deploy: stop the loops and checkpoint the WAL so the volume copy is clean.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    log('boot', 'Shutting down');
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close(); } catch {}
    process.exit(0);
  });
}
process.on('unhandledRejection', (e) => log('error', `Unhandled: ${e?.message || e}`));
