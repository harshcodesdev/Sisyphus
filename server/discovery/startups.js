import { q, J, nowIso } from '../core/db.js';
import { domainOf, normName } from '../core/text.js';
import employerCatalog from './sources/bengaluru-boards.json' with { type: 'json' };

export function assessStartup(company) {
  const evidence = J(company.startup_evidence, {});
  const stage = evidence.stage || '';
  if (evidence.public || /^public$/i.test(stage)) {
    return {
      status: 'excluded',
      reason: 'Established or public employer',
      evidence,
    };
  }
  if (/late stage|growth|series [d-z]|pre.?ipo/i.test(stage)) {
    return { status: 'review', reason: 'Later-stage status needs review', evidence };
  }
  if (
    /pre.?seed|seed|angel|series [abc]|bootstrapped/i.test(stage)
  ) {
    return {
      status: 'startup',
      reason: `Reported ${stage} stage`,
      evidence,
    };
  }
  return {
    status: 'review',
    reason: 'Startup stage and team size need verification',
    evidence,
  };
}

// Whether a cold email to a founder can realistically lead to a hire. Large and late-stage
// companies hire through recruiters and portals, and their founders do not answer strangers, so
// they are left out of founder matches even when they have a fitting opening.
export const COLD_RULES = 1; // Bump when the rules change, so saved shortlists are rebuilt.
export const COLD_MAX_TEAM = 200;
const LATE_STAGE = /late stage|growth|series [d-z]\b|pre.?ipo|\bipo\b|public|acquired|subsidiary/i;
// Household names that often appear in job feeds without a stage attached.
const TOO_BIG = new Set(['openai', 'anthropic', 'google', 'deepmind', 'microsoft', 'meta', 'apple', 'amazon', 'nvidia', 'stripe',
  'databricks', 'scale ai', 'xai', 'mistral ai', 'perplexity', 'cohere', 'figma', 'notion', 'canva', 'atlassian', 'salesforce',
  'cred', 'razorpay', 'phonepe', 'paytm', 'zepto', 'swiggy', 'zomato', 'flipkart', 'meesho', 'groww', 'zerodha', 'ola', 'byjus',
  'unacademy', 'sharechat', 'dream11', 'freshworks', 'postman', 'browserstack', 'inmobi', 'nykaa', 'lenskart', 'myntra', 'policybazaar',
  'cars24', 'oyo', 'udaan', 'urban company', 'physicswallah', 'upstox', 'slice', 'jupiter', 'innovaccer', 'zeta', 'darwinbox', 'chargebee'].map((n) => normName(n)));

export function coldReachable(company) {
  if (!company) return { ok: false, reason: 'Unknown company' };
  const evidence = J(company?.startup_evidence, {});
  const stage = evidence.stage || '';
  if (company?.startup_status === 'excluded' || evidence.public) return { ok: false, reason: 'Public or established employer' };
  if (LATE_STAGE.test(stage)) return { ok: false, reason: `${stage} company, hires through recruiters` };
  if (Number(evidence.teamSize) > COLD_MAX_TEAM) return { ok: false, reason: `About ${evidence.teamSize} people, too large for founder outreach` };
  if (TOO_BIG.has(normName(company?.name || ''))) return { ok: false, reason: 'Large company, hires through recruiters' };
  return { ok: true, reason: null };
}

export function saveStartup(entity, item, source) {
  if (!entity?.name?.trim()) return null;
  const name = entity.name.trim().slice(0, 100);
  const domain = domainOf(entity.website || entity.domain);
  const norm = normName(name);
  if (!norm) return null;
  // Keep known public employers out even when a news source mentions them for the first time.
  const knownEmployer = employerCatalog.find((entry) =>
    (domain && entry.domain === domain) || normName(entry.company) === norm
  );
  let company =
    domain && q.get('SELECT * FROM companies WHERE domain=?', domain);
  company ||= q.get('SELECT * FROM companies WHERE norm_name=?', norm);
  const previous = J(company?.startup_evidence, {});
  const evidence = { ...previous };
  if (knownEmployer && !evidence.stage) evidence.stage = knownEmployer.stage;
  if (knownEmployer?.stage === 'Public') evidence.public = true;
  // Unknown fields from a new article never replace previously observed facts.
  if (entity.stage && !knownEmployer) evidence.stage = entity.stage;
  if (entity.team_size > 0) evidence.teamSize = Number(entity.team_size);
  if (entity.is_public != null && knownEmployer?.stage !== 'Public')
    evidence.public = !!entity.is_public;
  evidence.sources = [
    ...(previous.sources || []).filter((s) => s.url !== item.url),
    ...(knownEmployer && knownEmployer.boardUrl && !previous.sources?.some((s) => s.url === knownEmployer.boardUrl)
      ? [{ url: knownEmployer.boardUrl, source: 'Imported employer catalog', observedAt: nowIso(), stage: knownEmployer.stage }]
      : []),
    {
      url: item.url,
      source: source.name,
      observedAt: nowIso(),
      stage: entity.stage || null,
      teamSize: entity.team_size || null,
      quote: entity.evidence || null,
    },
  ].slice(-20);
  const evaluated = assessStartup({
    ...company,
    startup_evidence: JSON.stringify(evidence),
  });
  if (!company) {
    const result = q.run(
      `INSERT INTO companies(name,norm_name,domain,website,description,city,sector,startup_evidence,startup_status,startup_reason)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
      name,
      norm,
      domain,
      entity.website || (domain ? 'https://' + domain : null),
      entity.description || null,
      entity.city || null,
      entity.sector || entity.industry || null,
      JSON.stringify(evidence),
      evaluated.status,
      evaluated.reason
    );
    company = q.get(
      'SELECT * FROM companies WHERE id=?',
      result.lastInsertRowid
    );
  } else {
    q.run(
      `UPDATE companies SET domain=COALESCE(domain,?),website=COALESCE(website,?),description=COALESCE(?,description),city=COALESCE(?,city),
      startup_evidence=?,startup_status=?,startup_reason=?,updated_at=? WHERE id=?`,
      domain,
      entity.website || null,
      entity.description || null,
      entity.city || null,
      JSON.stringify(evidence),
      evaluated.status,
      evaluated.reason,
      nowIso(),
      company.id
    );
  }
  const event = entity.event || {
    type: 'directory',
    title: item.title,
    summary: item.summary,
  };
  if (
    !q.get(
      'SELECT id FROM events WHERE company_id=? AND url=?',
      company.id,
      item.url
    )
  ) {
    q.run(
      `INSERT INTO events(company_id,raw_item_id,source_id,type,title,summary,url,stage,occurred_at)
      VALUES(?,?,?,?,?,?,?,?,?)`,
      company.id,
      item.id || null,
      source.id,
      event.type || 'other',
      event.title || item.title,
      event.summary || item.summary || '',
      item.url,
      entity.stage || null,
      item.published_at || null
    );
    q.run(
      'UPDATE companies SET last_event_at=? WHERE id=?',
      item.published_at || item.fetched_at || nowIso(),
      company.id
    );
  }
  for (const person of entity.people || []) {
    if (!person.name?.trim()) continue;
    q.run(
      `INSERT INTO contacts(company_id,name,norm_name,role,email,source,source_url,evidence)
      VALUES(?,?,?,?,?,'discovery',?,?) ON CONFLICT(company_id,norm_name) DO UPDATE SET role=COALESCE(contacts.role,excluded.role)`,
      company.id,
      person.name.trim(),
      normName(person.name),
      person.role || null,
      null,
      item.url,
      person.evidence || 'Named in source'
    );
  }
  return company.id;
}

export function migrateStartups() {
  for (const company of q.all(
    'SELECT * FROM companies WHERE startup_status IS NULL'
  )) {
    const events = q.all(
      'SELECT * FROM events WHERE company_id=? ORDER BY occurred_at DESC',
      company.id
    );
    const team = J(company.team, {});
    const evidence = {
      ...J(company.startup_evidence, {}),
      stage:
        J(company.startup_evidence, {}).stage ||
        events.find((e) => e.type === 'funding' && e.stage)?.stage ||
        null,
      teamSize: team.exact ? team.min : null,
      sources: [
        ...(J(company.startup_evidence, {}).sources || []),
        ...events
          .filter((e) => e.url)
          .slice(0, 10)
          .map((e) => ({
            url: e.url,
            source: e.source_id,
            observedAt: e.created_at,
          })),
      ],
    };
    const assessment = assessStartup({
      ...company,
      startup_evidence: JSON.stringify(evidence),
    });
    q.run(
      'UPDATE companies SET startup_evidence=?,startup_status=?,startup_reason=? WHERE id=?',
      JSON.stringify(evidence),
      assessment.status,
      assessment.reason,
      company.id
    );
  }
}
