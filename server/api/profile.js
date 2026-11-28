import express from 'express';
import { getSetting, setSetting } from '../core/db.js';
import { getConfig, saveConfig } from '../core/config.js';
import { aiStatus } from '../ai/openrouter.js';
import { connectionStatus } from '../outreach/gmail.js';
import { startResearch, researchState, getKnowledge, knowledgeIsCurrent } from '../research/index.js';
import { addDocument, removeDocument, documentSummaries } from '../research/documents.js';
import { deleteAccount } from '../auth/account.js';
import { dueFollowups } from '../outreach/followups.js';
import { googleSignInConfigured } from '../auth/google.js';
import { wrap } from './http.js';
import { isGuestSub } from '../auth/roles.js';
import { isAdmin } from './admin.js';
import { getPreferences, updatePreferences, OPTIONS, RANGES } from '../core/preferences.js';

export const profile = express.Router();

const onboarding = () => getSetting('onboarding', null) || { done: getSetting('onboarding_version', 0) >= 2, step: 'role' };

// The person behind the workspace, from whatever we know: Google first, then what onboarding and
// research found. Someone who gave their name and links is not a "guest" in the interface, even
// without a Google account; guest only decides whether linking Google is offered.
const githubUser = (url) => /^https?:\/\/(www\.)?github\.com\/([a-z\d](?:[a-z\d-]{0,38}))\/?$/i.exec(String(url || '').trim())?.[2] || null;
export function person(account) {
  const c = getConfig().candidate;
  const k = getKnowledge();
  // A GitHub profile research found counts too, when the field was left empty.
  const found = [...(k.pages || []), ...(k.sources || [])].map((p) => p.url).find((u) => githubUser(u));
  const gh = githubUser(c.githubUrl) || githubUser(found);
  const name = account.name || c.name || k.identity?.name || '';
  return {
    name, email: account.email || '',
    headline: k.brief?.headline || k.identity?.headline || '',
    location: k.identity?.location || '',
    picture: account.picture || (gh ? `https://github.com/${gh}.png?size=160` : null),
    known: Boolean(name),
    github: gh ? `https://github.com/${gh}` : null,
  };
}

profile.get('/me', wrap((req, res) => res.json({
  ...person(req.account), guest: isGuestSub(req.account.google_sub), canLinkGoogle: isGuestSub(req.account.google_sub) && googleSignInConfigured(),
  onboarding: onboarding(), ai: aiStatus(), gmail: connectionStatus(), followupsDue: dueFollowups().length, admin: isAdmin(req.account),
})));

const STEPS = ['role', 'level', 'prefs', 'identity', 'research', 'matches', 'mail', 'send', 'done'];
profile.put('/onboarding', wrap((req, res) => {
  const step = STEPS.includes(req.body?.step) ? req.body.step : onboarding().step;
  const next = { step, done: Boolean(req.body?.done) || step === 'done' };
  setSetting('onboarding', next);
  res.json(next);
}));

profile.get('/profile', wrap((req, res) => res.json({
  candidate: getConfig().candidate, knowledge: getKnowledge(), current: knowledgeIsCurrent(),
  documents: documentSummaries(), research: researchState(),
})));

profile.put('/profile', wrap((req, res) => res.json({ candidate: saveConfig({ candidate: req.body?.candidate || {} }).candidate })));

profile.get('/preferences', wrap((req, res) => res.json({ preferences: getPreferences(), options: OPTIONS, ranges: RANGES })));
profile.put('/preferences', wrap((req, res) => res.json(updatePreferences(req.body?.preferences || {}))));

profile.post('/profile/research', wrap((req, res) => {
  if (req.body?.candidate) saveConfig({ candidate: req.body.candidate });
  res.json(startResearch({ force: req.body?.force === true }));
}));
profile.get('/profile/research', wrap((req, res) => res.json(researchState())));

// PDFs arrive as base64 JSON, so this route accepts a larger body than the rest of the API.
profile.post('/profile/documents', express.json({ limit: '6mb' }), wrap((req, res) => res.json(addDocument(req.body || {}))));
profile.delete('/profile/documents/:id', wrap((req, res) => res.json(removeDocument(req.params.id))));

profile.post('/account/delete', wrap((req, res) => {
  deleteAccount(req.account, { confirmation: req.body?.confirmation });
  res.clearCookie(req.secure ? '__Host-sisyphus_session' : 'sisyphus_session', { path: '/' });
  res.json({ ok: true });
}));
