import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { db, q, tx } from '../core/db.js';
import { withAccount } from '../core/context.js';
import { currentSession } from '../auth/google.js';
import { isGuestSub, isAdmin } from '../auth/roles.js';
import { documentSummaries, listDocuments } from '../research/documents.js';
import { applicationProfile, planApplication, saveApplicationProfile } from './extension-mapping.js';
import { trackExtensionJob } from './extension-jobs.js';
import { wrap } from './http.js';

const digest = (value) => createHash('sha256').update(value).digest('base64url');
const randomToken = () => randomBytes(32).toString('base64url');
const validToken = (value) => typeof value === 'string' && /^[\w-]{43}$/.test(value);
const validId = (value) => typeof value === 'string' && /^[a-p]{32}$/.test(value);
const CODE_MS = 2 * 60_000;
const TOKEN_MS = 12 * 60 * 60_000;
const page = (filename) => fileURLToPath(new URL('../extension/' + filename, import.meta.url));

db.exec(`
  CREATE TABLE IF NOT EXISTS extension_codes (
    code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    extension_id TEXT NOT NULL, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS extension_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    extension_id TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS extension_codes_expiry ON extension_codes(expires_at);
  CREATE INDEX IF NOT EXISTS extension_sessions_expiry ON extension_sessions(expires_at);
`);

export function extensionRouters({ origin, allowedIds = process.env.EXTENSION_IDS || '' }) {
  const secure = new URL(origin).protocol === 'https:';
  const allowed = new Set(allowedIds.split(',').map((id) => id.trim()).filter(validId));
  const web = express.Router();
  const app = express.Router();
  const plans = new Map();
  const accountFor = (req) => {
    const account = currentSession(req, secure);
    return account && !isGuestSub(account.google_sub) ? account : null;
  };

  web.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    next();
  });
  web.get('/authorize', (req, res) => res.sendFile(page('authorize.html')));
  web.get('/authorize.js', (req, res) => res.sendFile(page('authorize.js')));
  web.get('/authorize.css', (req, res) => res.sendFile(page('authorize.css')));
  web.get('/account', (req, res) => {
    const account = accountFor(req);
    res.json({ account: account ? { email: account.email } : null });
  });
  web.post('/authorize', wrap((req, res) => {
    if (req.get('origin') !== origin) return res.status(403).json({ error: 'Open the connection page on Sisyphus.' });
    const account = accountFor(req);
    if (!account) return res.status(401).json({ error: 'Sign in with Google first.' });
    const { extensionId, challenge, state } = req.body || {};
    if (!allowed.has(extensionId)) return res.status(403).json({ error: 'This extension ID is not enabled on the Sisyphus server.' });
    if (!validToken(challenge) || !validToken(state)) return res.status(400).json({ error: 'Restart sign-in from the extension.' });
    const code = randomToken();
    const now = Date.now();
    q.run('DELETE FROM extension_codes WHERE expires_at<=?', now);
    if (q.get('SELECT count(*) AS n FROM extension_codes WHERE user_id=?', account.id).n >= 20) return res.status(429).json({ error: 'Too many connection attempts. Try again in a minute.' });
    q.run('INSERT INTO extension_codes VALUES(?,?,?,?,?)', digest(code), account.id, extensionId, challenge, now + CODE_MS);
    const redirect = new URL('https://' + extensionId + '.chromiumapp.org/sisyphus');
    redirect.search = new URLSearchParams({ code, state });
    res.json({ redirect: redirect.href });
  }));

  app.use((req, res, next) => {
    const requestOrigin = req.get('origin');
    const id = req.method === 'OPTIONS' ? requestOrigin?.replace(/^chrome-extension:\/\//, '') : req.get('X-Sisyphus-Extension');
    res.set('Cache-Control', 'no-store');
    if (!allowed.has(id) || (requestOrigin && requestOrigin !== 'chrome-extension://' + id)) {
      return res.status(403).json({ error: 'This Chrome extension is not enabled on the Sisyphus server.' });
    }
    req.extensionId = id;
    if (requestOrigin) res.set({ 'Access-Control-Allow-Origin': requestOrigin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Sisyphus-Extension', Vary: 'Origin' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.get('/status', (req, res) => res.json({ enabled: true }));
  app.post('/token', wrap((req, res) => {
    const { code, verifier } = req.body || {};
    if (!validToken(code) || !validToken(verifier)) return res.status(400).json({ error: 'Restart sign-in from the extension.' });
    const token = randomToken();
    const now = Date.now(), expiresAt = now + TOKEN_MS;
    const account = tx(() => {
      const row = q.get('DELETE FROM extension_codes WHERE code_hash=? AND extension_id=? AND challenge=? AND expires_at>? RETURNING user_id',
        digest(code), req.extensionId, digest(verifier), now);
      if (!row) return null;
      q.run('DELETE FROM extension_sessions WHERE expires_at<=?', now);
      q.run('INSERT INTO extension_sessions VALUES(?,?,?,?)', digest(token), row.user_id, req.extensionId, expiresAt);
      return q.get('SELECT name,email FROM users WHERE id=?', row.user_id);
    });
    if (!account) return res.status(401).json({ error: 'The sign-in code was used or expired. Connect again.' });
    res.json({ token, expiresAt, account });
  }));

  app.use((req, res, next) => {
    const value = (req.get('authorization') || '').match(/^Bearer ([\w-]{43})$/)?.[1];
    const account = value && q.get(`SELECT u.id,u.name,u.email,u.google_sub,s.token_hash FROM extension_sessions s JOIN users u ON s.user_id=u.id
      WHERE s.token_hash=? AND s.extension_id=? AND s.expires_at>?`, digest(value), req.extensionId, Date.now());
    if (!account) return res.status(401).json({ error: 'Connect your Sisyphus account again.' });
    req.account = account;
    withAccount({ account, admin: isAdmin(account) }, next);
  });
  app.get('/me', (req, res) => res.json({ name: req.account.name, email: req.account.email, details: applicationProfile(), documents: documentSummaries().filter((d) => d.kind === 'resume') }));
  app.post('/details', wrap((req, res) => res.json(saveApplicationProfile(req.body))));
  app.post('/logout', (req, res) => {
    q.run('DELETE FROM extension_sessions WHERE token_hash=?', req.account.token_hash);
    res.json({ ok: true });
  });
  app.post('/plan', wrap(async (req, res) => {
    const request = { rawFields: req.body?.fields, job: req.body?.job, account: req.account, generate: req.body?.generate !== false };
    if (req.query.async !== '1' || !request.generate) return res.json(await planApplication(request));
    const now = Date.now();
    for (const [id, task] of plans) if (task.expiresAt <= now) plans.delete(id);
    if (plans.size >= 150 || [...plans.values()].filter((task) => task.user === req.account.id && task.status === 'pending').length >= 3) {
      return res.status(429).json({ error: 'Autofill is already working. Try again shortly.' });
    }
    const id = randomToken();
    const task = { user: req.account.id, extensionId: req.extensionId, status: 'pending', expiresAt: now + 240_000 };
    plans.set(id, task);
    planApplication(request).then((result) => Object.assign(task, { status: 'ready', result }), () => { task.status = 'failed'; });
    return res.status(202).json({ planId: id });
  }));
  app.get('/plan/:id', wrap((req, res) => {
    const task = plans.get(req.params.id);
    if (!task || task.expiresAt <= Date.now() || task.user !== req.account.id || task.extensionId !== req.extensionId) {
      return res.status(404).json({ error: 'The autofill session ended. Try Autofill again.' });
    }
    if (task.status === 'failed') return res.status(500).json({ error: 'AI couldn’t finish this step.' });
    return res.json(task.status === 'ready' ? task.result : { pending: true });
  }));
  app.get('/documents/:id', wrap((req, res) => {
    const doc = listDocuments().find(({ id, kind }) => id === req.params.id && kind === 'resume');
    if (!doc) return res.status(404).json({ error: 'Résumé PDF not found. Upload one on your Sisyphus profile.' });
    res.json({ name: doc.name, data: doc.data });
  }));
  app.post('/jobs', wrap((req, res) => res.json(trackExtensionJob(req.body?.job, req.body?.applied === true))));
  app.use((req, res) => res.status(404).json({ error: 'Unknown extension endpoint' }));
  return { web, app };
}
