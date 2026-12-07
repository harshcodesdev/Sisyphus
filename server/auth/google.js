import { createHash, randomBytes, randomUUID } from 'node:crypto';
import express from 'express';
import { OAuth2Client } from 'google-auth-library';
import { db, assignLegacyData } from '../core/db.js';
import { isGuestSub } from './roles.js';
import { eraseWorkspace } from './account.js';
import { googleAuthConfig, googleAuthEnabled } from './config.js';

const SESSION_LIFETIME = 30 * 86400_000;
const LOGIN_LIFETIME = 10 * 60_000;
const digest = (value) => createHash('sha256').update(value).digest('base64url');
const token = () => randomBytes(32).toString('base64url');
const validToken = (value) => /^[A-Za-z0-9_-]{43}$/.test(value || '');
const sessionCookie = (secure) => secure ? '__Host-sisyphus_session' : 'sisyphus_session';
const loginCookie = (secure) => secure ? '__Host-sisyphus_login' : 'sisyphus_login';
const loginRates = new Map();
function allowLogin(ip) {
  const now = Date.now();
  const entry = loginRates.get(ip);
  if (entry && entry.resetAt > now && entry.count >= 40) return false;
  loginRates.set(ip, entry && entry.resetAt > now
    ? { count: entry.count + 1, resetAt: entry.resetAt }
    : { count: 1, resetAt: now + 10 * 60_000 });
  if (loginRates.size > 5000) {
    for (const [key, rate] of loginRates) if (rate.resetAt <= now) loginRates.delete(key);
  }
  return true;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS login_attempts (
    state_hash TEXT PRIMARY KEY,
    browser_hash TEXT NOT NULL,
    verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS login_attempts_expiry ON login_attempts(expires_at);
`);
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'picture')) db.exec('ALTER TABLE users ADD COLUMN picture TEXT');
if (!db.prepare('PRAGMA table_info(login_attempts)').all().some((c) => c.name === 'extension_return')) {
  db.exec('ALTER TABLE login_attempts ADD COLUMN extension_return INTEGER NOT NULL DEFAULT 0');
}

function cookie(req, name) {
  const value = (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
  return validToken(value) ? value : null;
}

function cookieOptions(secure) {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/' };
}

export function currentSession(req, secure) {
  const value = cookie(req, sessionCookie(secure));
  return value && db.prepare(`
    SELECT u.id, u.email, u.name, u.picture, u.google_sub, s.token_hash, s.expires_at
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?
  `).get(digest(value), Date.now());
}

export const googleSignInConfigured = () => googleAuthEnabled(googleAuthConfig());

// Every Google account and every guest is its own user with a private workspace. Only scraped
// data (sources, jobs, companies, discovered founders) is shared between them.
// allowedEmail: comma-separated list; when set, only those Google accounts may sign in.
// openSignup: without an allow list, any verified Google account may create a workspace.
export function createAuth({ origin, clientId, clientSecret, allowedEmail = '', openSignup = false, allowGuest = false }) {
  const allowList = String(allowedEmail).split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const router = express.Router();
  const appUrl = new URL(origin);
  const secure = appUrl.protocol === 'https:';
  const callback = new URL('/auth/google/callback', origin).href;
  const enabled = googleAuthEnabled({ clientId, clientSecret, allowedEmail, openSignup });
  const google = new OAuth2Client({
    clientId,
    clientSecret,
    redirectUri: callback,
    transporterOptions: { timeout: 12_000 },
  });

  router.get('/google', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!allowLogin(req.ip)) return res.status(429).send('Too many sign-in requests. Try again shortly.');
    if (!enabled) return res.redirect('/login?error=unavailable');
    const extensionReturn = req.query.extension === '1';
    if (req.get('host') !== appUrl.host) return res.redirect(new URL(extensionReturn ? '/auth/google?extension=1' : '/auth/google', appUrl).href);
    const browser = cookie(req, loginCookie(secure)) || token();
    const state = token();
    const verifier = token();
    const nonce = token();
    const now = Date.now();
    db.prepare('DELETE FROM login_attempts WHERE expires_at<=?').run(now);
    if (db.prepare('SELECT COUNT(*) AS count FROM login_attempts').get().count >= 2000)
      return res.status(429).send('Too many sign-in attempts. Try again shortly.');
    db.prepare('INSERT INTO login_attempts(state_hash,browser_hash,verifier,nonce,expires_at,extension_return) VALUES(?,?,?,?,?,?)')
      .run(digest(state), digest(browser), verifier, nonce, now + LOGIN_LIFETIME, Number(extensionReturn));
    res.cookie(loginCookie(secure), browser, { ...cookieOptions(secure), maxAge: LOGIN_LIFETIME });
    const url = new URL(google.generateAuthUrl({
      response_type: 'code',
      scope: ['openid', 'email', 'profile'],
      state,
      prompt: 'select_account',
      code_challenge: digest(verifier),
      code_challenge_method: 'S256',
    }));
    url.searchParams.set('nonce', nonce);
    return res.redirect(url.href);
  });

  router.get('/google/callback', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const browser = cookie(req, loginCookie(secure));
    const { code, state, error } = req.query;
    if (!enabled || !browser || typeof state !== 'string' || !validToken(state))
      return res.redirect('/login?error=invalid');
    const attempt = db.prepare(`DELETE FROM login_attempts
      WHERE state_hash=? AND browser_hash=? AND expires_at>? RETURNING verifier,nonce,extension_return`)
      .get(digest(state), digest(browser), Date.now());
    if (!attempt || error || typeof code !== 'string' || !code || code.length > 2048)
      return res.redirect('/login?error=invalid');
    try {
      const { tokens } = await google.getToken({ code, codeVerifier: attempt.verifier, redirect_uri: callback });
      if (!tokens.id_token) throw new Error('Missing Google ID token');
      const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const profile = ticket.getPayload();
      if (!profile?.sub || profile.nonce !== attempt.nonce || profile.email_verified !== true ||
          (allowList.length && !allowList.includes(profile.email?.toLowerCase()))) throw new Error('Google account is not allowed');
      const session = token();
      const existing = currentSession(req, secure);
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE');
      try {
        const picture = /^https:\/\//.test(profile.picture || '') ? profile.picture : null;
        const known = db.prepare('SELECT id FROM users WHERE google_sub=?').get(profile.sub);
        // A guest saving their workspace with Google keeps everything: the guest becomes that account.
        // If the Google account already has a workspace, the guest's is left behind.
        if (!known && existing && isGuestSub(existing.google_sub))
          db.prepare('UPDATE users SET google_sub=?,email=?,name=?,picture=? WHERE id=?').run(profile.sub, profile.email, profile.name || '', picture, existing.id);
        const user = db.prepare(`INSERT INTO users(id,google_sub,email,name,picture,created_at) VALUES(?,?,?,?,?,?)
          ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,name=excluded.name,picture=excluded.picture RETURNING id`)
          .get(randomUUID(), profile.sub, profile.email, profile.name || '', picture, now);
        db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(now);
        if (existing) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(existing.token_hash);
        db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(session), user.id, now + SESSION_LIFETIME);
        db.exec('COMMIT');
        assignLegacyData();
      } catch (cause) {
        db.exec('ROLLBACK');
        throw cause;
      }
      res.clearCookie(loginCookie(secure), cookieOptions(secure));
      res.cookie(sessionCookie(secure), session, { ...cookieOptions(secure), maxAge: SESSION_LIFETIME });
      return res.redirect(attempt.extension_return ? '/extension/authorize' : '/');
    } catch (cause) {
      const locked = /not allowed/.test(cause.message);
      return res.redirect(locked ? '/login?error=account' : '/login?error=failed');
    }
  });

  // Use Sisyphus without Google. Each start is a new, private guest workspace; signing in with
  // Google later (Save with Google) keeps it.
  function startGuest(req, res) {
    res.set('Cache-Control', 'no-store');
    if (currentSession(req, secure)) return res.redirect('/');
    if (!allowGuest) return res.redirect(enabled ? '/auth/google' : '/login?error=guest');
    if (!allowLogin(req.ip)) return res.status(429).send('Too many sign-in requests. Try again shortly.');
    const now = Date.now();
    const id = randomUUID();
    db.prepare('INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)').run(id, 'guest:' + id, '', '', now);
    assignLegacyData();
    const session = token();
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(session), id, now + SESSION_LIFETIME);
    res.cookie(sessionCookie(secure), session, { ...cookieOptions(secure), maxAge: SESSION_LIFETIME });
    return res.redirect('/');
  }
  router.post('/guest', startGuest);
  router.get('/start', startGuest);

  router.post('/logout', (req, res) => {
    const current = currentSession(req, secure);
    if (current) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(current.token_hash);
    // A guest has no way back in once signed out, so the workspace is removed with the session.
    if (current && isGuestSub(current.google_sub) && req.body?.discard === true) eraseWorkspace(current.id);
    res.clearCookie(sessionCookie(secure), cookieOptions(secure));
    res.json({ ok: true });
  });
  return router;
}
