import { q, J } from '../core/db.js';
import { domainOf, normName } from '../core/text.js';
import { SEED_SOURCES } from './sources/catalog.js';
import { splitHeadline } from './headline.js';

export const RECENT_JOB_DAYS = 30;

function addKey(map, key, company) {
  if (!key || !company) return;
  if (!map.has(key)) map.set(key, company);
  else if (map.get(key)?.id !== company.id) map.set(key, null);
}

// Resolve existing job rows with the metadata of their original career board.
// Only use unambiguous names and aliases for feeds that cover multiple employers.
export function jobEmployerDirectory() {
  const companies = q.all('SELECT id,name,norm_name,domain,aliases FROM companies');
  const domains = new Map();
  const names = new Map();
  const aliases = new Map();
  const boards = new Map();
  for (const company of companies) {
    addKey(domains, domainOf(company.domain), company);
    addKey(names, normName(company.name), company);
    addKey(names, company.norm_name, company);
    const known = J(company.aliases, []);
    if (Array.isArray(known)) for (const alias of known) addKey(aliases, normName(alias), company);
  }
  const sources = new Map(SEED_SOURCES.map((source) => [source.id, source]));
  for (const source of q.all("SELECT id,kind,params FROM sources WHERE kind IN ('ats','ashby','bengaluru')")) {
    sources.set(source.id, { ...source, params: { ...sources.get(source.id)?.params, ...J(source.params, {}) } });
  }
  for (const source of sources.values()) {
    if (!['ats', 'ashby', 'bengaluru'].includes(source.kind)) continue;
    const { domain, company: label } = source.params || {};
    const company = domains.get(domainOf(domain)) || (!domain ? names.get(normName(label)) : null);
    if (!company) continue;
    boards.set(source.id, company);
    addKey(aliases, normName(label), company);
  }
  const resolveName = (name) => {
    const key = normName(name);
    return names.has(key) ? names.get(key) : aliases.get(key);
  };
  return { companies, resolveName, resolveJob: (job) => boards.get(job.source_id) || resolveName(job.employer) };
}

export function recentCompanyJobs(days = RECENT_JOB_DAYS) {
  const { resolveJob } = jobEmployerDirectory();
  const grouped = new Map();
  const jobs = q.all(`SELECT id,title,employer,source_id,url,location,coalesce(published_at,first_seen_at) AS posted FROM jobs
    WHERE julianday(coalesce(published_at,first_seen_at)) >= julianday('now',?)
    ORDER BY julianday(coalesce(published_at,first_seen_at)) DESC, id ASC`, `-${days} days`);
  for (const job of jobs) {
    const headline = splitHeadline(job.title);
    const company = resolveJob({ ...job, employer: job.employer || headline.company });
    if (!company) continue;
    if (!grouped.has(company.id)) grouped.set(company.id, []);
    grouped.get(company.id).push({ ...job, title: headline.title, location: job.location || headline.location || null });
  }
  return grouped;
}
