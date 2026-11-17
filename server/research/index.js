// Candidate research agent.
// 1. Web search (one model call) finds the person's public footprint, including what search
//    results show from LinkedIn. LinkedIn pages themselves are never fetched: they require sign-in.
// 2. GitHub, personal sites and discovered articles are read directly, without a model.
// 3. One consolidation call turns the evidence into a cited knowledge base. It may read up to
//    three more pages with a tool, and sees any uploaded resume or LinkedIn PDF export.
// Every step is published on the event bus so the interface can show it live.
import { createHash } from 'node:crypto';
import { q, getSetting, setSetting } from '../core/db.js';
import { pacing, pace } from '../ai/replay.js';
import { getConfig } from '../core/config.js';
import { bus } from '../core/bus.js';
import { userId } from '../core/context.js';
import { runTask, aiStatus } from '../ai/openrouter.js';
import { researchGithub, researchWebsite, excerpt, clean } from './readers.js';
import { fetchPublic, publicUrl } from './public-web.js';
import { profileLinks } from './links.js';
import { listDocuments } from './documents.js';
import { load } from 'cheerio';
import { preferencesSummary } from '../core/preferences.js';

const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const linkedinSlug = (value) => {
  const url = publicUrl(value);
  return url && /(^|\.)linkedin\.com$/i.test(url.hostname) ? url.pathname.match(/^\/in\/([\w%-]+)/i)?.[1] || null : null;
};
const isLinkedin = (url) => /(^|\.)linkedin\.com$/i.test(host(url) || 'x');

export function inputKey(candidate) {
  const docs = listDocuments().map((d) => d.sha);
  return createHash('sha1').update(JSON.stringify([candidate.name, candidate.linkedinUrl, candidate.githubUrl,
    candidate.portfolioUrl, candidate.profileText || '', docs, ...(candidate.education ? [candidate.education] : [])])).digest('hex');
}

// One research run per account. Inside a run, async work keeps its request's context, so
// job always refers to the run of the account that started it.
const jobs = new Map();
const jobOf = () => jobs.get(userId()) || null;
export const researchState = () => {
  const job = jobOf();
  if (!job) return null;
  const { timeline, feedMark, owner, ...state } = job;
  return { ...state, userId: owner, steps: job.steps.map((s) => ({ ...s })), feed: job.feed.slice(-40) };
};
export const researchBusy = () => Boolean(jobOf()?.running);

// Every update of a live run is recorded (time, steps, pages) so the same inputs can be replayed.
// Feed items are stored once, as the ones added since the previous update.
function emit() {
  const job = jobOf();
  if (job.timeline && job.timeline.length < 600) {
    job.timeline.push({ t: Date.now() - Date.parse(job.startedAt), steps: job.steps.map((x) => ({ ...x })), pages: job.pages.map((x) => ({ ...x })), add: job.feed.slice(job.feedMark) });
    job.feedMark = job.feed.length;
  }
  bus.emit('research', researchState());
}

// ---- Live feed: what the agent is looking at, one small item at a time. ----
// Kinds: query (a search it runs), page (a page it found), fact (something a page says),
// repo (a repository), read (a page it is reading), found (a conclusion), skills (a list).
function note(kind, text, extra = {}) {
  const job = jobOf();
  text = clean(text).slice(0, 180);
  if (!text || job.feed.some((f) => f.kind === kind && f.text === text)) return;
  job.feed.push({ id: job.feed.length + 1, kind, text, ...extra });
  emit();
}
// Results arrive in one piece; they are shown one by one so each can be read.
async function drip(items, ms = 260) {
  for (const [kind, text, extra] of items) { note(kind, text, extra); await pace(ms); }
}
// Runs alongside a slow call: shows the searches it was asked to make, until the call returns.
function ticker(items, ms = 1500) {
  let stopped = false;
  (async () => { for (const [kind, text, extra] of items) { if (stopped) return; note(kind, text, extra); await new Promise((r) => setTimeout(r, ms * (0.75 + Math.random() * 0.5))); } })();
  return () => { stopped = true; };
}

// ---- Recordings: a finished run, kept in ai_cache under one key, valid for one set of inputs. ----
const recordingKey = () => 'research:run:' + userId();
function savedRun(key) {
  const row = q.get('SELECT hash,result FROM ai_cache WHERE key=?', recordingKey());
  if (row?.hash !== key) return null;
  try { return JSON.parse(row.result); } catch { return null; }
}
function saveRun(key, timeline, knowledge) {
  q.run(`INSERT INTO ai_cache(key,hash,result,model,created_at) VALUES(?,?,?,'recording',?)
    ON CONFLICT(key) DO UPDATE SET hash=excluded.hash,result=excluded.result,model=excluded.model,created_at=excluded.created_at`,
  recordingKey(), key, JSON.stringify({ timeline, knowledge }), new Date().toISOString());
}
// Plays a recording back at a natural pace: about 8 to 16 seconds, never instant, never a stall.
async function replay(run) {
  const job = jobOf();
  const events = run.timeline;
  const total = events.at(-1)?.t || 1;
  const scale = Math.min(1, Math.max(8000, Math.min(total, 16000)) / total);
  let previous = 0;
  for (const event of events) {
    const gap = Math.min(2400, Math.max(90, (event.t - previous) * scale));
    previous = event.t;
    if (pacing()) await new Promise((r) => setTimeout(r, gap));
    job.steps = event.steps.map((x) => ({ ...x }));
    job.pages = event.pages.map((x) => ({ ...x }));
    job.feed.push(...(event.add || []));
    bus.emit('research', researchState());
  }
  q.run("INSERT INTO ai_usage(day,cache_hits) VALUES(date('now'),1) ON CONFLICT(day) DO UPDATE SET cache_hits=cache_hits+1");
  const knowledge = { ...run.knowledge, researchedAt: new Date().toISOString() };
  setSetting('candidate_knowledge', knowledge);
  return knowledge;
}
function setStep(id, patch) {
  const job = jobOf();
  const step = job.steps.find((s) => s.id === id);
  Object.assign(step, patch);
  emit();
}
function addPage(url, kind) {
  const job = jobOf();
  if (!url || job.pages.some((p) => p.url === url)) return;
  job.pages.push({ url, host: host(url), kind });
  emit();
}

export function startResearch({ force = false } = {}) {
  if (jobOf()?.running) return researchState();
  const candidate = getConfig().candidate;
  const job = {
    owner: userId(),
    running: true, startedAt: new Date().toISOString(), finishedAt: null, error: null,
    name: candidate.name, linkedin: candidate.linkedinUrl,
    steps: [
      { id: 'search', label: 'Searching the web for you', detail: 'Waiting', state: 'waiting' },
      { id: 'read', label: 'Reading your work', detail: 'Waiting', state: 'waiting' },
      { id: 'brief', label: 'Building your knowledge base', detail: 'Waiting', state: 'waiting' },
    ],
    pages: [],
    feed: [],
    feedMark: 0,
    summary: null,
  };
  jobs.set(userId(), job);
  // Same inputs as a finished run: replay it instead of fetching and paying again.
  const key = inputKey(candidate);
  const recorded = !force && savedRun(key);
  job.timeline = recorded ? null : [];
  emit();
  (recorded ? replay(recorded) : collect(candidate, force).then((knowledge) => {
    if (knowledge.brief && !knowledge.briefError) saveRun(key, job.timeline, knowledge);
    return knowledge;
  }))
    .then((knowledge) => { job.summary = knowledge.brief?.summary || null; })
    .catch((error) => { job.error = error.message; })
    .finally(() => { job.running = false; job.finishedAt = new Date().toISOString(); emit(); });
  return researchState();
}

// Search results describe what LinkedIn shows publicly. Facts keep the URL they came from.
async function discover(candidate, force) {
  const slug = linkedinSlug(candidate.linkedinUrl);
  if (!aiStatus().configured || (!slug && !candidate.name)) return null;
  setStep('search', { state: 'active', detail: slug ? 'linkedin.com/in/' + slug : candidate.name });
  // The searches the model is told to make, shown while it makes them.
  const github = String(candidate.githubUrl || '').match(/github\.com\/([\w-]+)/i)?.[1];
  const named = candidate.name ? `"${clean(candidate.name)}"` : '';
  const stop = ticker([
    slug && ['query', 'linkedin.com/in/' + slug],
    named && candidate.education && ['query', `${named} ${clean(candidate.education)}`],
    github && ['query', 'github.com/' + github],
    named && ['query', `${named} ${(candidate.targetRoles || [])[0] || 'engineer'}`],
    named && ['query', `${named} projects, talks, hackathons`],
    named && ['query', `${named} blog OR article`],
  ].filter(Boolean));
  let result;
  try { result = await runTask({
    key: 'research:discover',
    force,
    web: { maxResults: 8 },
    maxTokens: 2200,
    system: `You research one job candidate's public professional footprint with web search.
Search for their LinkedIn profile and posts, GitHub, personal site, blog posts, talks, hackathons and press.
Use several targeted queries (their LinkedIn URL, their full name with their school or employer, their GitHub handle).
Only keep pages that clearly describe this same person. Never guess.
For facts, record specific details from what the pages say: roles with dates, education, certifications, projects, posts.
Every fact needs the exact URL it came from.`,
    input: {
      name: candidate.name, linkedin: slug ? 'https://www.linkedin.com/in/' + slug : null,
      github: candidate.githubUrl || null, website: candidate.portfolioUrl || null,
      schoolOrCompany: candidate.education || null, lookingFor: candidate.targetRoles,
    },
    shape: {
      identity: { name: 'text', headline: 'text', location: 'text', photo: 'https url or null' },
      pages: [{ url: 'https://…', title: 'text', kind: 'linkedin|linkedin_post|github|website|blog|article|other' }],
      facts: [{ text: 'specific fact', url: 'https://…' }],
    },
    validate(value, citations) {
      const allowed = new Set(citations.map((c) => c.url));
      const ok = (url) => /^https?:\/\//.test(url || '');
      const pages = (Array.isArray(value.pages) ? value.pages : []).filter((p) => ok(p.url)).slice(0, 14)
        .map((p) => ({ url: p.url, title: clean(p.title).slice(0, 160), kind: String(p.kind || 'other').slice(0, 20) }));
      const facts = (Array.isArray(value.facts) ? value.facts : []).filter((f) => ok(f.url) && clean(f.text))
        .slice(0, 30).map((f) => ({ text: clean(f.text).slice(0, 400), url: f.url }));
      for (const c of citations) if (!pages.some((p) => p.url === c.url)) pages.push({ url: c.url, title: c.title, kind: isLinkedin(c.url) ? 'linkedin' : 'other' });
      return {
        identity: { name: clean(value.identity?.name).slice(0, 100), headline: clean(value.identity?.headline).slice(0, 200),
          location: clean(value.identity?.location).slice(0, 100) },
        pages, facts, verified: [...allowed].length,
      };
    },
  }); } finally { stop(); }
  for (const page of result.pages) addPage(page.url, page.kind);
  await drip([
    ...result.pages.slice(0, 6).map((p) => ['page', p.title || host(p.url), { host: host(p.url), url: p.url }]),
    ...result.facts.slice(0, 5).map((f) => ['fact', f.text, { host: host(f.url) }]),
  ]);
  setStep('search', { state: 'done', detail: `${result.pages.length} pages found` });
  return result;
}

async function readArticle(url) {
  const page = await fetchPublic(url, { timeoutMs: 9000, maxBytes: 800_000 });
  const $ = load(page.text);
  $('script,style,nav,footer,header,noscript,aside').remove();
  const text = [$('title').text(), $('article').text() || $('main').text() || $('body').text()].join(' ');
  return { kind: 'article', url: page.finalUrl, title: clean($('title').text()).slice(0, 160), excerpt: excerpt(text, 1600) };
}

async function collect(candidate, force) {
  const job = jobOf();
  const key = inputKey(candidate);
  const previous = getSetting('candidate_knowledge', {});
  const sources = [];
  const services = [];
  const add = (items) => {
    for (const item of items) if (item?.url && !sources.some((s) => s.url === item.url)) sources.push(item);
  };

  if (clean(candidate.profileText)) {
    add([{ kind: 'imported', url: '#imported-profile', title: 'Profile text you supplied', excerpt: excerpt(candidate.profileText, 5000) }]);
  }

  // 1. Web discovery.
  let found = null;
  try { found = await discover(candidate, force); }
  catch (error) {
    services.push({ kind: 'search', status: 'unavailable', error: error.message });
    setStep('search', { state: 'skipped', detail: error.message });
  }
  if (!found && job.steps[0].state === 'waiting') setStep('search', { state: 'skipped', detail: 'Add a LinkedIn link or your name' });
  if (found) {
    // LinkedIn evidence comes from search results, grouped per page.
    const byUrl = new Map();
    for (const fact of found.facts) byUrl.set(fact.url, [...(byUrl.get(fact.url) || []), fact.text]);
    for (const [url, texts] of byUrl) {
      const page = found.pages.find((p) => p.url === url);
      add([{ kind: isLinkedin(url) ? 'linkedin' : 'search', url, title: page?.title || host(url), excerpt: texts.join(' • ') }]);
    }
  }

  // 2. Direct reads. Inputs first, then what discovery and the pages themselves point to.
  setStep('read', { state: 'active', detail: 'Starting' });
  const discovered = [];
  const pageLinks = (found?.pages || []).filter((p) => !isLinkedin(p.url));
  const githubUrl = candidate.githubUrl || pageLinks.find((p) => host(p.url) === 'github.com')?.url;
  const siteUrl = candidate.portfolioUrl || pageLinks.find((p) => ['website', 'blog'].includes(p.kind))?.url;
  const read = async (kind, url, reader) => {
    if (!url) return;
    setStep('read', { detail: 'Reading ' + host(url) });
    addPage(url, kind);
    try {
      const items = await reader(url, (links) => discovered.push(...links));
      add(items);
      await drip(items.slice(0, 6).map((item) => {
        const where = { host: host(item.url), url: item.url };
        if (item.kind === 'github_repository') return ['repo', item.title, { ...where, detail: item.excerpt.slice(0, 90) }];
        if (item.kind === 'github_readme') return ['read', `README of ${item.title}`, where];
        return ['read', item.title || host(item.url) + (publicUrl(item.url)?.pathname.replace(/\/$/, '') || ''), where];
      }), 200);
      services.push({ kind, url, status: items.length ? 'complete' : 'empty' });
    } catch (error) {
      services.push({ kind, url, status: 'unavailable', error: excerpt(error.message, 200) });
    }
  };
  await Promise.all([read('github', githubUrl, researchGithub), read('website', siteUrl, researchWebsite)]);
  const extra = [...discovered, ...pageLinks.filter((p) => ['blog', 'article', 'website', 'github'].includes(p.kind))]
    .map((l) => l.url).filter((url) => url && !isLinkedin(url) && !sources.some((s) => s.url === url || url.startsWith(s.url)))
    .filter((url, i, all) => all.indexOf(url) === i).slice(0, 3);
  for (const url of extra) {
    await read(host(url) === 'github.com' ? 'github' : 'article', url, host(url) === 'github.com' ? researchGithub : (u) => readArticle(u).then((x) => [x]));
  }
  const documents = listDocuments();
  for (const doc of documents) add([{ kind: 'document', url: '#document-' + doc.id, title: doc.name, excerpt: 'Uploaded PDF, attached to the consolidation step.' }]);
  const readCount = new Set(sources.map((s) => host(s.url)).filter(Boolean)).size;
  setStep('read', { state: sources.length ? 'done' : 'skipped', detail: sources.length ? `${sources.length} pages on ${readCount || 1} sites` : 'Nothing readable yet' });

  // 3. Consolidation.
  let brief = null;
  let briefError = null;
  if (sources.length && aiStatus().configured) {
    setStep('brief', { state: 'active', detail: 'Connecting the evidence' });
    const numbered = sources.slice(0, 28).map((s, index) => ({ index, kind: s.kind, url: s.url, title: s.title,
      excerpt: s.excerpt.slice(0, ['linkedin', 'imported', 'search'].includes(s.kind) ? 3000 : 1100) }));
    try {
      brief = await runTask({
        key: 'research:brief',
        force,
        maxTokens: 3200,
        maxSteps: 3,
        files: documents.map((d) => ({ filename: d.name, data: d.data, sha: d.sha })),
        system: `You build a job candidate's knowledge base from numbered public sources and any attached PDF (resume or LinkedIn export).
State only facts the sources support, with specifics: names of projects, stacks, employers, dates, numbers.
Write about the person in the third person, plainly, without hype. Ignore pages about a different person.
Every item cites one or more source indexes. Cite an attached PDF as index -1.
You may call read_page for at most two pages that look important and were not read (never LinkedIn).`,
        input: { candidate: { name: candidate.name, lookingFor: candidate.targetRoles, level: candidate.experience }, sources: numbered },
        tools: [{
          name: 'read_page',
          description: 'Read the text of one public web page (not LinkedIn).',
          parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
          async run({ url }) {
            if (isLinkedin(url) || !publicUrl(url)) return { error: 'This page cannot be read.' };
            setStep('brief', { detail: 'Reading ' + host(url) });
            addPage(url, 'article');
            note('read', host(url) + (publicUrl(url)?.pathname.replace(/\/$/, '') || ''), { host: host(url), url });
            const page = await readArticle(url);
            return { url: page.url, text: page.excerpt };
          },
        }],
        shape: {
          headline: 'one line, e.g. Full-stack engineer focused on GenAI',
          summary: '3-5 sentence profile', summarySources: [0],
          strengths: [{ fact: 'what they do well, specific', sources: [0] }],
          foundOnline: [{ text: 'a specific piece of their public work and what it shows', sources: [0] }],
          projects: [{ name: 'text', description: 'text', stack: ['text'], sources: [0] }],
          experience: [{ role: 'text', org: 'text', period: 'text', sources: [0] }],
          education: [{ school: 'text', degree: 'text', period: 'text', sources: [0] }],
          skills: [{ name: 'text', sources: [0] }],
          seniority: 'student|early|mid|senior',
        },
        validate(value) {
          const urlOf = (i) => (i === -1 ? '#document' : numbered[i]?.url);
          const cite = (list) => [...new Set((Array.isArray(list) ? list : []).filter(Number.isInteger).map(urlOf).filter(Boolean))];
          const items = (list, fields, n) => (Array.isArray(list) ? list : []).map((item) => {
            const out = { sources: cite(item?.sources) };
            for (const f of fields) out[f] = Array.isArray(item?.[f]) ? item[f].map(clean).filter(Boolean).slice(0, 8) : clean(item?.[f]).slice(0, 500);
            return out;
          }).filter((item) => item.sources.length && item[fields[0]]).slice(0, n);
          if (!clean(value.summary)) throw new Error('The agent returned an empty knowledge base.');
          return {
            headline: clean(value.headline).slice(0, 160),
            summary: clean(value.summary).slice(0, 1400),
            summarySources: cite(value.summarySources),
            strengths: items(value.strengths, ['fact'], 6),
            foundOnline: items(value.foundOnline, ['text'], 6),
            projects: items(value.projects, ['name', 'description', 'stack'], 8),
            experience: items(value.experience, ['role', 'org', 'period'], 8),
            education: items(value.education, ['school', 'degree', 'period'], 4),
            skills: items(value.skills, ['name'], 24),
            seniority: ['student', 'early', 'mid', 'senior'].includes(value.seniority) ? value.seniority : null,
          };
        },
      });
      await drip([
        brief.headline && ['found', brief.headline],
        ...brief.projects.slice(0, 3).map((p) => ['found', `Project: ${p.name}`, { detail: p.stack.slice(0, 4).join(', ') }]),
        brief.skills.length && ['skills', brief.skills.slice(0, 8).map((x) => x.name).join(', ')],
      ].filter(Boolean), 320);
      setStep('brief', { state: 'done', detail: brief.cached ? 'Loaded saved knowledge base' : 'Knowledge base ready' });
    } catch (error) {
      briefError = error.message;
      setStep('brief', { state: 'skipped', detail: error.message });
    }
  } else {
    setStep('brief', { state: 'skipped', detail: aiStatus().configured ? 'No sources to work from' : 'Add OPENROUTER_API_KEY to build it' });
  }

  const knowledge = {
    inputKey: key,
    researchedAt: new Date().toISOString(),
    identity: found?.identity || null,
    pages: job.pages,
    sources,
    services,
    brief: brief || (previous.inputKey === key ? previous.brief : null),
    briefError,
  };
  setSetting('candidate_knowledge', knowledge);
  return knowledge;
}

export function getKnowledge() {
  const saved = getSetting('candidate_knowledge', null);
  return saved || { researchedAt: null, sources: [], pages: [], services: [], brief: null };
}

export function knowledgeIsCurrent() {
  const saved = getSetting('candidate_knowledge', null);
  return Boolean(saved && saved.inputKey === inputKey(getConfig().candidate));
}

// Compact context for matching and writing. Kept small so downstream calls stay cheap.
export function profileContext() {
  const c = getConfig().candidate;
  const k = getKnowledge();
  const b = k.brief || {};
  const cut = (s, n) => clean(s).slice(0, n);
  return {
    name: cut(c.name, 80),
    headline: cut(b.headline || k.identity?.headline, 160),
    lookingFor: c.targetRoles.slice(0, 4),
    level: cut(c.experience, 60),
    workStyle: c.workStyle, startupSize: c.startupSize, location: cut(c.location, 80),
    summary: cut(b.summary || c.background, 900),
    projects: (b.projects || []).slice(0, 4).map((p) => ({ name: cut(p.name, 80), detail: cut(p.description, 260), stack: p.stack, url: p.sources?.[0] })),
    experience: (b.experience || []).slice(0, 4).map((e) => cut([e.role, e.org, e.period].filter(Boolean).join(', '), 140)),
    skills: [...new Set([...(c.skills || []), ...(b.skills || []).map((s) => s.name)])].slice(0, 20),
    strengths: (b.strengths || []).slice(0, 4).map((s) => cut(s.fact, 200)),
    preferences: preferencesSummary(),
    links: Object.fromEntries([['github', c.githubUrl], ['website', c.portfolioUrl], ['linkedin', c.linkedinUrl]].filter(([, v]) => v)),
  };
}

export { profileLinks };
