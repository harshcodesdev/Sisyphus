// Founder matches. Local scoring narrows hundreds of companies and openings to a short list
// at no cost; one cached model call then picks the best fits and explains each one.
import { q, J, getSetting, setSetting } from '../core/db.js';
import { getConfig } from '../core/config.js';
import { runTask, aiStatus } from '../ai/openrouter.js';
import { profileContext, getKnowledge } from '../research/index.js';
import { coldReachable, COLD_RULES } from '../discovery/startups.js';
import { getPreferences, preferencesKey, companyFits } from '../core/preferences.js';
import { jobEmployerDirectory, RECENT_JOB_DAYS } from '../discovery/company-jobs.js';
import { splitHeadline } from '../discovery/headline.js';

// Startups the user chose to ignore never come back in matches.
export const ignoredIds = () => new Set(getSetting('ignored_companies', []));
export function setIgnored(ids, ignored) {
  const set = ignoredIds();
  for (const id of ids) ignored ? set.add(id) : set.delete(id);
  setSetting('ignored_companies', [...set].slice(-500));
  if (ignored) setSetting('claimed_companies', getSetting('claimed_companies', []).filter((id) => !set.has(id)));
  return [...set];
}

const ROLE_TERMS = {
  'software & ai': ['engineer', 'developer', 'software', 'sde', 'backend', 'frontend', 'full stack', 'fullstack', 'ai', 'ml', 'platform', 'mobile', 'devops', 'infrastructure'],
  product: ['product', 'pm', 'apm'],
  design: ['design', 'designer', 'ux', 'ui', 'brand'],
  data: ['data', 'analyst', 'analytics', 'scientist', 'ml', 'bi'],
  growth: ['growth', 'marketing', 'seo', 'content', 'community'],
  sales: ['sales', 'account', 'business development', 'bdr', 'sdr', 'partnerships'],
  operations: ['operations', 'ops', 'program', 'strategy', 'finance', 'people', 'hr'],
};
const JUNIOR = /\b(intern|internship|graduate|new grad|fresher|junior|entry|associate|sde[ -]?(1|i)\b|engineer i\b|trainee)/i;
const SENIOR = /\b(senior|sr\.?|staff|principal|lead|head|director|manager|architect|vp)\b/i;

export const levelOf = (experience = '') => (/student|grad/i.test(experience) ? 'student'
  : /early|1.?(to|–|-).?3/i.test(experience) ? 'early' : /mid|4.?(to|–|-).?7/i.test(experience) ? 'mid'
    : /senior|8\+/i.test(experience) ? 'senior' : 'early');

export function roleTerms(candidate = getConfig().candidate) {
  const terms = new Set();
  for (const category of getPreferences().categories) for (const t of ROLE_TERMS[category] || []) terms.add(t);
  for (const role of candidate.targetRoles || []) {
    for (const t of ROLE_TERMS[role.toLowerCase()] || role.toLowerCase().split(/[^a-z]+/)) if (t.length > 1) terms.add(t);
  }
  if (!terms.size) ROLE_TERMS['software & ai'].forEach((t) => terms.add(t));
  return [...terms];
}

// Score one opening against the candidate. Used by Jobs as well as matching.
export function scoreJob(job, { terms, level, skills }) {
  const title = (job.title || '').toLowerCase();
  const text = (title + ' ' + (job.description || '').slice(0, 3000)).toLowerCase();
  let score = 0;
  for (const t of terms) if (new RegExp('\\b' + t.replace(/[.+]/g, '\\$&') + '\\b').test(title)) score += 3;
  if (!score) return 0;
  for (const s of skills) if (s.length > 1 && text.includes(s.toLowerCase())) score += 1;
  if (level === 'student' || level === 'early') {
    if (JUNIOR.test(title)) score += 4;
    if (SENIOR.test(title)) score -= 6;
  } else if (level === 'senior') {
    if (SENIOR.test(title)) score += 3;
    if (/intern/i.test(title)) score -= 6;
  } else if (/intern/i.test(title)) score -= 4;
  const age = (Date.now() - Date.parse(job.published_at || job.first_seen_at)) / 86_400_000;
  if (age <= 7) score += 2; else if (age > 30) score -= 2;
  return score;
}

export function scoringContext() {
  const c = getConfig().candidate;
  const brief = getKnowledge().brief || {};
  return {
    terms: roleTerms(c), level: levelOf(c.experience),
    skills: [...new Set([...(c.skills || []), ...(brief.skills || []).map((s) => s.name)])].slice(0, 30),
  };
}

// Companies with a live opening that fits, best first. No model involved.
export function localCandidates(limit = 14) {
  const ctx = scoringContext();
  const { resolveJob } = jobEmployerDirectory();
  const jobs = q.all(`SELECT id,title,employer,source_id,location,url,description,published_at,first_seen_at FROM jobs
    WHERE julianday(coalesce(published_at,first_seen_at))>=julianday('now',?)`, `-${RECENT_JOB_DAYS} days`);
  const best = new Map();
  for (const job of jobs) {
    const score = scoreJob(job, ctx);
    if (score <= 0) continue;
    const key = resolveJob({ ...job, employer: job.employer || splitHeadline(job.title).company })?.id;
    if (!key) continue;
    const current = best.get(key);
    if (!current || score > current.score) best.set(key, { score, job, openings: (current?.openings || 0) + 1 });
    else current.openings++;
  }
  const companies = q.all(`SELECT id,name,norm_name,domain,website,description,sector,city,startup_evidence,startup_status
    FROM companies WHERE startup_status IN ('startup','review')`).filter((company) => coldReachable(company).ok);
  const prefs = getPreferences();
  const ignored = ignoredIds();
  const ranked = companies.filter((company) => !ignored.has(company.id) && companyFits(J(company.startup_evidence, {}), prefs)).map((company) => {
    const hit = best.get(company.id);
    const text = [company.description, company.sector].join(' ').toLowerCase();
    let score = hit ? hit.score + 6 : 0;
    for (const s of ctx.skills) if (s.length > 2 && text.includes(s.toLowerCase())) score += 1;
    if (company.startup_status === 'startup') score += 1;
    // Smaller teams are where a founder reads and answers a cold email.
    const team = Number(J(company.startup_evidence, {}).teamSize) || 0;
    if (team && team <= 50) score += 2; else if (team && team <= 120) score += 1;
    return { company, score, opening: hit?.job || null, openings: hit?.openings || 0 };
  }).filter((r) => r.score > 1 && (r.opening || r.company.description));
  ranked.sort((a, b) => b.score - a.score || Number(Boolean(b.opening)) - Number(Boolean(a.opening)));
  return ranked.slice(0, limit);
}

const ago = (iso) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago';
};

// The shortlist is saved and reused until the profile changes or the user asks for a refresh.
// New openings arriving in the background never trigger a model call on their own.
// A saved shortlist is rebuilt when the profile changes or the cold outreach rules change.
export function shortlistStale(saved = getSetting('shortlist', null)) {
  return !saved || saved.profileKey !== (getKnowledge().inputKey || 'none') || saved.rules !== COLD_RULES || (saved.prefsKey && saved.prefsKey !== preferencesKey());
}

export async function findMatches({ force = false, readOnly = false } = {}) {
  const profileKey = getKnowledge().inputKey || 'none';
  const saved = getSetting('shortlist', null);
  if (readOnly && saved) return { ...saved, matches: hydrate(saved.matches) };
  if (!force && !shortlistStale(saved) && saved.matches.length && (saved.personalized || !aiStatus().configured || !getKnowledge().brief)) {
    return { ...saved, matches: hydrate(saved.matches) };
  }
  const want = getPreferences().dailyFounders;
  const pool = localCandidates(Math.min(45, Math.max(14, want + 8)));
  if (!pool.length) return { matches: [], personalized: false, note: 'No companies with fitting openings yet. Sources are still collecting; check back in a few minutes.' };
  const fallback = pool.slice(0, want).map((r) => ({
    id: r.company.id, openingId: r.opening?.id || null,
    reason: r.opening ? `Hiring a ${r.opening.title}, posted ${ago(r.opening.published_at || r.opening.first_seen_at)}.` : r.company.description,
    details: '',
  }));
  let result = { matches: fallback, personalized: false, note: null };
  if (readOnly) return { ...result, matches: hydrate(fallback) };
  if (aiStatus().configured && getKnowledge().brief) {
    try {
      const ranked = await runTask({
        replayMs: 2600, key: 'match:companies',
        force,
        maxTokens: 1200 + want * 160,
        system: `You match a job candidate to startups that could hire them. Pick up to ${want} strong fits, best first.
Respect the candidate's stated preferences (categories, workplace, company size, funding stage, business model, customers) when choosing.
For each, write "reason": one sentence in second person linking a specific project, skill or experience of theirs to what the company builds or the opening asks for.
Then "details": two short sentences on why the fit is real and what to lead with in an email.
Every company must be one where a cold email to a founder can realistically lead to a hire: an early-stage team (seed to Series C, roughly under 200 people) whose founders still read their inbox.
Leave out household-name or large companies, and any company that clearly hires only through recruiters, even if the opening fits.
Only claim a company is hiring if an opening is listed for it. Leave weak fits out.`,
        input: {
          candidate: profileContext(),
          companies: pool.map((r) => ({
            id: r.company.id, name: r.company.name, builds: (r.company.description || '').slice(0, 300), sector: r.company.sector,
            stage: J(r.company.startup_evidence, {}).stage || null, teamSize: J(r.company.startup_evidence, {}).teamSize || null,
            opening: r.opening ? { title: r.opening.title, location: r.opening.location, posted: ago(r.opening.published_at || r.opening.first_seen_at),
              asks: (r.opening.description || '').replace(/\s+/g, ' ').slice(0, 500) } : null,
          })),
        },
        shape: { matches: [{ id: 1, reason: 'text', details: 'text' }] },
        validate(value) {
          const ids = new Set(pool.map((r) => r.company.id));
          const seen = new Set();
          const matches = (Array.isArray(value.matches) ? value.matches : []).filter((m) => {
            if (!ids.has(m?.id) || seen.has(m.id) || !String(m.reason || '').trim()) return false;
            seen.add(m.id);
            return true;
          }).slice(0, want).map((m) => ({ id: m.id, reason: String(m.reason).trim().slice(0, 300), details: String(m.details || '').trim().slice(0, 500) }));
          if (!matches.length) throw new Error('The agent found no strong fits.');
          return { matches };
        },
      });
      result = { personalized: true, note: null,
        matches: ranked.matches.map((m) => ({ ...m, openingId: pool.find((r) => r.company.id === m.id)?.opening?.id || null })) };
    } catch (error) {
      result.note = error.message;
    }
  }
  const record = { ...result, profileKey, prefsKey: preferencesKey(), rules: COLD_RULES, createdAt: new Date().toISOString() };
  setSetting('shortlist', record);
  return { ...record, matches: hydrate(record.matches) };
}

export function shortlistIds() {
  return (getSetting('shortlist', null)?.matches || []).map((m) => m.id);
}

function hydrate(list) {
  const ignored = ignoredIds();
  return list.filter((m) => !ignored.has(m.id)).map((m) => {
    const company = q.get('SELECT id,name,startup_status,startup_evidence FROM companies WHERE id=?', m.id);
    if (!company || !coldReachable(company).ok) return null;
    const opening = m.openingId ? q.get('SELECT id,title,url,location,published_at,first_seen_at FROM jobs WHERE id=?', m.openingId) : null;
    return { id: m.id, reason: m.reason, details: m.details,
      opening: opening && { id: opening.id, title: opening.title, url: opening.url, location: opening.location, posted: opening.published_at || opening.first_seen_at } };
  }).filter(Boolean);
}
