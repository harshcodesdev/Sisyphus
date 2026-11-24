// Finds the person to write to at each company: a founder, CEO or CTO.
// One web-search call covers every company that still needs a contact, and results are saved
// as contacts with their source URL, so a company is only ever looked up once.
import { q, nowIso, tx } from '../core/db.js';
import { normName, domainOf } from '../core/text.js';
import { runTask, aiStatus } from '../ai/openrouter.js';
import { candidates } from './email-finder.js';

const LEADER = /founder|ceo|cto|chief|head of engineering|vp engineering/i;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

export function primaryContact(companyId) {
  return q.get(`SELECT * FROM my_contacts WHERE company_id=? AND do_not_contact=0
    ORDER BY (email IS NOT NULL) DESC, (role LIKE '%founder%' OR role LIKE '%CEO%') DESC, (source='manual') DESC, id LIMIT 1`, companyId);
}

function needsLookup(companyId) {
  const company = q.get('SELECT people_checked_at FROM companies WHERE id=?', companyId);
  if (company?.people_checked_at) return false;
  return !q.all('SELECT role FROM contacts WHERE company_id=?', companyId).some((c) => LEADER.test(c.role || ''));
}

// first@domain is the most common founder address at small startups. It is clearly marked as a guess
// until email-finder.js confirms it or finds a better one.
const guessEmail = (name, domain) => candidates(name, domain)[0]?.email || null;

export async function findFounders(companyIds, { onStep = () => {} } = {}) {
  const todo = companyIds.filter(needsLookup);
  if (!todo.length || !aiStatus().configured) return { looked: 0 };
  const companies = todo.map((id) => q.get('SELECT id,name,domain,website,description FROM companies WHERE id=?', id)).filter(Boolean);
  onStep({ label: `Finding founders at ${companies.length} ${companies.length === 1 ? 'startup' : 'startups'}` });
  const result = await runTask({
    replayMs: 2800, key: 'founders:' + companies.map((c) => c.id).sort((a, b) => a - b).join('-'),
    web: { maxResults: 10 },
    maxTokens: 2400,
    system: `For each company, use web search to find who a job candidate should email: a current founder, CEO or CTO.
Prefer the company's own site, LinkedIn, Crunchbase, YC or press. Give one or two people per company.
Give each person's full name (first and last) exactly as written on the source page; the address is worked out from it.
Include an email only if a page publicly shows that exact address; set emailUrl to that page. Never construct or guess emails.
Every person needs the URL that confirms their name and role. Skip a company rather than guess.`,
    input: { companies: companies.map((c) => ({ id: c.id, name: c.name, website: c.website || (c.domain ? 'https://' + c.domain : null), builds: (c.description || '').slice(0, 160) })) },
    shape: { companies: [{ id: 1, people: [{ name: 'text', title: 'text', sourceUrl: 'https://…', linkedin: 'https://… or null', email: 'address or null', emailUrl: 'https://… or null' }] }] },
    validate(value) {
      const ids = new Set(companies.map((c) => c.id));
      return {
        companies: (Array.isArray(value.companies) ? value.companies : []).filter((c) => ids.has(c?.id)).map((c) => ({
          id: c.id,
          people: (Array.isArray(c.people) ? c.people : []).filter((p) => String(p?.name || '').trim().split(/\s+/).length >= 2 && /^https?:\/\//.test(p.sourceUrl || ''))
            .slice(0, 2).map((p) => ({
              name: String(p.name).trim().slice(0, 80), title: String(p.title || 'Founder').trim().slice(0, 80), sourceUrl: p.sourceUrl,
              linkedin: /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(p.linkedin || '') ? p.linkedin : null,
              email: emailPattern.test(p.email || '') && /^https?:\/\//.test(p.emailUrl || '') ? p.email.toLowerCase() : null,
              emailUrl: /^https?:\/\//.test(p.emailUrl || '') ? p.emailUrl : null,
            })),
        })),
      };
    },
  });
  tx(() => {
    for (const company of companies) {
      const found = result.companies.find((c) => c.id === company.id)?.people || [];
      const domain = company.domain || domainOf(company.website);
      for (const person of found) {
        const email = person.email || guessEmail(person.name, domain);
        q.run(`INSERT INTO contacts(company_id,name,norm_name,role,email,email_status,email_source,linkedin,source,source_url,evidence,confidence)
          VALUES(?,?,?,?,?,?,?,?,'web',?,?,?) ON CONFLICT(company_id,norm_name) DO UPDATE SET
          role=COALESCE(excluded.role,contacts.role), linkedin=COALESCE(contacts.linkedin,excluded.linkedin),
          email=COALESCE(contacts.email,excluded.email), email_status=COALESCE(contacts.email_status,excluded.email_status),
          email_source=COALESCE(contacts.email_source,excluded.email_source), updated_at=?`,
        company.id, person.name, normName(person.name), person.title, email, person.email ? 'public' : email ? 'guessed' : null,
        person.emailUrl, person.linkedin, person.sourceUrl, 'Found by web research', person.email ? 0.9 : 0.6, nowIso());
      }
      q.run('UPDATE companies SET people_checked_at=? WHERE id=?', nowIso(), company.id);
    }
  });
  return { looked: companies.length };
}
