// Founder emails. Missing drafts are written together in one call and saved; a saved draft is
// returned as-is forever, unless the user explicitly asks for a rewrite. Edits are never overwritten.
import { q, nowIso, tx, getSetting } from '../core/db.js';
import { runTask } from '../ai/openrouter.js';
import { profileContext } from '../research/index.js';
import { primaryContact } from './founders.js';
import { COLD_EMAIL_SYSTEM, EMAIL_LIMITS, emailProblem, tidy } from './prompts.js';

const clean = (s) => String(s || '').trim();

export function draftFor(companyId) {
  const contact = primaryContact(companyId);
  const row = q.get('SELECT * FROM drafts WHERE user_id=me() AND company_id=? AND contact_id IN (?,0) ORDER BY contact_id DESC LIMIT 1', companyId, contact?.id || 0);
  return row ? { subject: row.subject, body: row.body, edited: Boolean(row.edited), claimed: Boolean(row.claimed), contactId: row.contact_id } : null;
}

export function saveDraft(companyId, { subject, body }) {
  const contact = primaryContact(companyId);
  if (!clean(subject) || /[\r\n]/.test(subject) || subject.length > 250) throw new Error('Enter a one-line subject of up to 250 characters.');
  if (!clean(body) || body.length > 30000) throw new Error('Write a message first.');
  q.run(`INSERT INTO drafts(user_id,company_id,contact_id,subject,body,claimed,edited,updated_at) VALUES(me(),?,?,?,?,1,1,?)
    ON CONFLICT(user_id,company_id,contact_id) DO UPDATE SET subject=excluded.subject,body=excluded.body,edited=1,updated_at=excluded.updated_at`,
  companyId, contact?.id || 0, subject.trim(), body.trim(), nowIso());
  return draftFor(companyId);
}

export function setClaimed(companyIds, claimed) {
  for (const id of companyIds) q.run('UPDATE drafts SET claimed=? WHERE user_id=me() AND company_id=?', claimed ? 1 : 0, id);
}

export async function writeDrafts(companyIds, { force = false, onStep = () => {} } = {}) {
  const shortlist = getSetting('shortlist', null)?.matches || [];
  const todo = companyIds.filter((id) => force || !draftFor(id));
  if (todo.length) {
    const items = todo.map((id) => {
      const company = q.get('SELECT id,name,description,sector,website FROM companies WHERE id=?', id);
      if (!company) return null;
      const contact = primaryContact(id);
      const match = shortlist.find((m) => m.id === id);
      const opening = match?.openingId ? q.get('SELECT title,location FROM jobs WHERE id=?', match.openingId) : null;
      return { id, company: company.name, builds: clean(company.description).slice(0, 300), website: company.website,
        to: contact ? { name: contact.name, role: contact.role } : { name: company.name + ' team', role: null },
        opening, whyFit: match?.details || match?.reason || null };
    }).filter(Boolean);
    onStep({ label: `Writing ${items.length} ${items.length === 1 ? 'email' : 'emails'}` });
    const candidate = profileContext();
    // Checks each email against the guide; returns usable ones and the rest with what is wrong.
    const check = (value, ids) => {
      const emails = [], rejected = [];
      for (const e of Array.isArray(value.emails) ? value.emails : []) {
        if (!ids.has(e?.id) || !clean(e.subject) || /[\r\n]/.test(e.subject)) continue;
        const email = { id: e.id, subject: tidy(e.subject).split(/\s+/).slice(0, EMAIL_LIMITS.maxSubjectWords + 2).join(' ').slice(0, 80), body: tidy(e.body).slice(0, 4000) };
        const problem = emailProblem(email.body, EMAIL_LIMITS);
        (problem ? rejected : emails).push(problem ? { ...email, problem } : email);
      }
      return { emails, rejected };
    };
    const key = force && todo.length === 1 ? 'draft:' + todo[0] : 'drafts:' + [...todo].sort((a, b) => a - b).join('-');
    const first = await runTask({
      replayMs: 2600, key, force, maxTokens: 1200 + items.length * 450, system: COLD_EMAIL_SYSTEM,
      input: { candidate, emails: items }, shape: { emails: [{ id: 1, subject: 'text', body: 'text' }] },
      validate: (value) => check(value, new Set(items.map((i) => i.id))),
    });
    const result = { emails: [...first.emails] };
    // One revision pass: the model sees its own draft and what broke the rules, and fixes only that.
    if (first.rejected.length) {
      onStep({ label: `Tightening ${first.rejected.length} ${first.rejected.length === 1 ? 'email' : 'emails'}` });
      const ids = new Set(first.rejected.map((e) => e.id));
      const revised = await runTask({
        replayMs: 1600, key: key + ':revise', force, maxTokens: 900 + ids.size * 400,
        system: COLD_EMAIL_SYSTEM + `\n\nREVISION\nEach draft in "drafts" broke a rule, named in "problem". Rewrite it to fix that while keeping its substance, facts and link. Too long means cut it to 70 to 100 words: keep the why-them line, the strongest proof and the ask, and drop everything else.`,
        input: { candidate, emails: items.filter((i) => ids.has(i.id)), drafts: first.rejected },
        shape: { emails: [{ id: 1, subject: 'text', body: 'text' }] },
        validate: (value) => check(value, ids),
      });
      result.emails.push(...revised.emails);
    }
    if (!result.emails.length) throw new Error(`The agent could not write a usable email (${first.rejected[0]?.problem || 'no answer'}). Try again.`);
    tx(() => {
      for (const email of result.emails) {
        const contact = primaryContact(email.id);
        const existing = q.get('SELECT edited FROM drafts WHERE user_id=me() AND company_id=? AND contact_id=?', email.id, contact?.id || 0);
        if (existing?.edited && !force) continue;
        q.run(`INSERT INTO drafts(user_id,company_id,contact_id,subject,body,claimed,edited,updated_at) VALUES(me(),?,?,?,?,1,0,?)
          ON CONFLICT(user_id,company_id,contact_id) DO UPDATE SET subject=excluded.subject,body=excluded.body,edited=0,updated_at=excluded.updated_at`,
        email.id, contact?.id || 0, email.subject, email.body, nowIso());
      }
    });
  }
  return Object.fromEntries(companyIds.map((id) => [id, draftFor(id)]));
}
