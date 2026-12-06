import express from 'express';
import { q, J, nowIso, getSetting, setSetting, userCompany, setCompanyNotes, setContactOverride } from '../core/db.js';
import { userId } from '../core/context.js';
import { normName } from '../core/text.js';
import { recentCompanyJobs } from '../discovery/company-jobs.js';
import { bus } from '../core/bus.js';
import { assessStartup, coldReachable } from '../discovery/startups.js';
import { findMatches, shortlistStale, setIgnored, ignoredIds } from '../outreach/matching.js';
import { findFounders, primaryContact } from '../outreach/founders.js';
import { resolveEmails } from '../outreach/email-finder.js';
import { writeDrafts, draftFor, saveDraft } from '../outreach/drafts.js';
import { getKnowledge } from '../research/index.js';
import { wrap, emailPattern, companyCard, contactView, companyById } from './http.js';
import { atLeast } from '../ai/replay.js';

export const founders = express.Router();

const claimed = () => new Set(getSetting('claimed_companies', []));
const progress = (task) => { const user = userId(); return (step) => bus.emit('agent', { task, userId: user, ...step }); };

function matchView(match, claims) {
  const company = companyById(match.id);
  if (!company) return null;
  const sent = q.get("SELECT max(coalesce(sent_at,created_at)) at FROM outreach_messages WHERE user_id=me() AND company_id=? AND status IN ('sent','manual')", match.id)?.at;
  return { ...companyCard(company), reason: match.reason, details: match.details, opening: match.opening,
    contact: contactView(primaryContact(match.id)), draft: draftFor(match.id), claimed: claims.has(match.id), sentAt: sent || null };
}

// Returns the saved shortlist. With refresh (or none saved yet) it is recomputed: local ranking,
// one ranking call, then one founder lookup for companies whose people are still unknown.
async function matches(req, res, compute) {
  const step = progress('matches');
  const dashboard = !compute && req.query.dashboard === '1';
  let result = getSetting('shortlist', null);
  const stale = shortlistStale(result);
  if (dashboard) {
    result = await findMatches({ readOnly: true });
  } else if (compute || stale) {
    const startedAt = Date.now();
    step({ label: 'Ranking startups against your profile' });
    result = await findMatches({ force: req.body?.force === true });
    try { await findFounders(result.matches.map((m) => m.id), { onStep: step }); }
    catch (error) { result.note = result.note || error.message; }
    try { await resolveEmails(result.matches.map((m) => m.id), { onStep: step }); } catch { /* guesses stay as they are */ }
    result = { ...getSetting('shortlist', {}), ...result };
    // A saved shortlist comes back instantly; show the same steps a fresh run would.
    await atLeast(startedAt, 4200, ['Matching your work against live openings', `Ranking ${result.matches.length || ''} startups`.replace('  ', ' '), 'Finding the founders to write to'], step);
    step({ label: 'Done', done: true });
  } else {
    result = await findMatches();
  }
  const saved = getSetting('claimed_companies', null);
  if (!saved && !dashboard) setSetting('claimed_companies', result.matches.slice(0, 3).map((m) => m.id));
  // Drop claims on companies a cold email cannot reach, so no email gets written for them.
  else if (saved && !dashboard) {
    const kept = saved.filter((id) => coldReachable(companyById(id)).ok);
    if (kept.length !== saved.length) setSetting('claimed_companies', kept);
  }
  const claims = claimed();
  res.json({ ...result, researchSources: getKnowledge().sources?.length || 0,
    ignoredCount: ignoredIds().size, matches: result.matches.map((m) => matchView(m, claims)).filter(Boolean) });
}
founders.get('/matches', wrap((req, res) => matches(req, res, false)));
founders.post('/matches', wrap((req, res) => matches(req, res, true)));

founders.put('/claims', wrap((req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((id) => companyById(id));
  setSetting('claimed_companies', [...new Set(ids)].slice(0, 20));
  res.json({ ids: getSetting('claimed_companies', []) });
}));

// Ignore hides a startup from matches for good (until undone); a refresh fills the gap.
founders.put('/ignores', wrap((req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((id) => companyById(id));
  res.json({ ids: setIgnored(ids, req.body?.ignored !== false) });
}));
founders.get('/ignores', wrap((req, res) => res.json({ companies: [...ignoredIds()].map(companyById).filter(Boolean).map(companyCard) })));

founders.post('/drafts', wrap(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : [...claimed()]).map(Number).filter((id) => companyById(id)).slice(0, 10);
  try { res.json({ drafts: await writeDrafts(ids, { onStep: progress('drafts') }) }); }
  finally { progress('drafts')({ done: true }); }
}));
founders.put('/drafts/:id', wrap((req, res) => res.json(saveDraft(Number(req.params.id), req.body || {}))));
founders.post('/drafts/:id/rewrite', wrap(async (req, res) => {
  const id = Number(req.params.id);
  try { res.json((await writeDrafts([id], { force: true, onStep: progress('drafts') }))[id]); }
  finally { progress('drafts')({ done: true }); }
}));

// Directory and company detail.
founders.get('/companies', wrap((req, res) => {
  const status = ['startup', 'review', 'excluded'].includes(req.query.status) ? req.query.status : 'startup';
  const term = '%' + String(req.query.q || '').slice(0, 80) + '%';
  const openings = recentCompanyJobs();
  const rows = q.all(`SELECT * FROM companies WHERE startup_status=? AND (name LIKE ? OR description LIKE ? OR sector LIKE ?)
    ORDER BY name`, status, term, term, term)
    .sort((a, b) => (openings.get(b.id)?.length || 0) - (openings.get(a.id)?.length || 0)).slice(0, 200);
  const counts = Object.fromEntries(q.all('SELECT startup_status s,count(*) n FROM companies GROUP BY 1').map((r) => [r.s, r.n]));
  res.json({ companies: rows.map(companyCard), counts });
}));

founders.get('/companies/:id', wrap((req, res) => {
  const row = companyById(req.params.id);
  if (!row) return res.status(404).json({ error: 'Company not found' });
  const evidence = J(row.startup_evidence, {});
  const shortlist = getSetting('shortlist', null)?.matches || [];
  const openings = recentCompanyJobs().get(row.id) || [];
  res.json({
    ...companyCard(row), notes: userCompany(row.id).notes || '', reason: row.startup_reason,
    sources: (evidence.sources || []).slice(-6).reverse(),
    match: shortlist.find((m) => m.id === row.id) || null,
    claimed: claimed().has(row.id),
    contacts: q.all('SELECT * FROM my_contacts WHERE company_id=? ORDER BY do_not_contact, id', row.id).map(contactView),
    primaryContactId: primaryContact(row.id)?.id || null,
    draft: draftFor(row.id),
    openingsCount: openings.length,
    openings: openings.slice(0, 25),
    messages: q.all('SELECT * FROM outreach_messages WHERE user_id=me() AND company_id=? ORDER BY coalesce(sent_at,created_at) DESC', row.id),
  });
}));

founders.patch('/companies/:id', wrap((req, res) => {
  const company = companyById(req.params.id);
  if (!company) throw new Error('Company not found');
  if (typeof req.body.notes === 'string') setCompanyNotes(company.id, req.body.notes.slice(0, 10000));
  if (req.body.evidence) {
    const { stage, teamSize, sourceUrl } = req.body.evidence;
    if (!/^https?:\/\//i.test(sourceUrl || '')) throw new Error('A source URL is required for company facts');
    if (teamSize != null && (!Number.isInteger(teamSize) || teamSize < 1)) throw new Error('Team size must be a positive whole number');
    const facts = { ...J(company.startup_evidence, {}), stage: String(stage || '').slice(0, 50), teamSize: teamSize || null };
    facts.sources = [...(facts.sources || []), { source: 'Reviewed by you', url: sourceUrl, observedAt: nowIso(), stage: facts.stage, teamSize: facts.teamSize }];
    const assessment = assessStartup({ ...company, startup_evidence: JSON.stringify(facts) });
    q.run('UPDATE companies SET startup_evidence=?,startup_status=?,startup_reason=? WHERE id=?', JSON.stringify(facts), assessment.status, assessment.reason, company.id);
  }
  res.json(companyCard(companyById(company.id)));
}));

founders.post('/companies/:id/contacts', wrap((req, res) => {
  if (!companyById(req.params.id)) throw new Error('Company not found');
  const { name, role, email, sourceUrl } = req.body;
  if (!name?.trim()) throw new Error('Enter the contact name');
  if (email && !emailPattern.test(email)) throw new Error('Enter a valid email');
  const clean = email?.trim().toLowerCase() || null;
  // Someone discovery already found stays shared; the address you give is yours alone.
  const shared = q.get('SELECT id FROM contacts WHERE company_id=? AND norm_name=? AND owner_id IS NULL', req.params.id, normName(name));
  if (shared) { if (clean) setContactOverride(shared.id, { email: clean }); return res.json({ ok: true }); }
  // People you add are private. Their key carries your id so they never collide with anyone else's.
  q.run(`INSERT INTO contacts(company_id,name,norm_name,role,email,email_status,source,source_url,evidence,owner_id)
    VALUES(?,?,?,?,?,'manual','manual',?,'Added by you',me()) ON CONFLICT(company_id,norm_name) DO UPDATE SET
    role=excluded.role,email=excluded.email,email_status='manual',source_url=coalesce(excluded.source_url,contacts.source_url)`,
  req.params.id, name.trim().slice(0, 100), normName(name) + '#' + userId(), String(role || '').slice(0, 100), clean,
  /^https?:\/\//i.test(sourceUrl || '') ? sourceUrl : null);
  res.json({ ok: true });
}));

founders.patch('/contacts/:id', wrap((req, res) => {
  const contact = q.get('SELECT * FROM my_contacts WHERE id=?', req.params.id);
  if (!contact) throw new Error('Contact not found');
  if (typeof req.body.doNotContact === 'boolean') setContactOverride(contact.id, { doNotContact: req.body.doNotContact });
  if (typeof req.body.email === 'string') {
    const email = req.body.email.trim().toLowerCase();
    if (email && !emailPattern.test(email)) throw new Error('Enter a valid email');
    if (contact.owner_id) q.run("UPDATE contacts SET email=?,email_status=CASE WHEN ?='' THEN NULL ELSE 'manual' END,updated_at=? WHERE id=?", email || null, email, nowIso(), contact.id);
    else setContactOverride(contact.id, { email });
  }
  res.json(contactView(q.get('SELECT * FROM my_contacts WHERE id=?', contact.id)));
}));
