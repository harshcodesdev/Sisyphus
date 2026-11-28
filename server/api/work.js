// Jobs, tracking boards, mail and sources.
import { splitHeadline, withoutHeadline } from '../discovery/headline.js';
import express from 'express';
import { q, J } from '../core/db.js';
import { normName, sha1 } from '../core/text.js';
import { logoUrl } from '../discovery/logos.js';
import { scoreJob, scoringContext } from '../outreach/matching.js';
import { readBoard, moveCard, saveContact, saveJob } from '../outreach/board.js';
import { connectionStatus, authorizationUrl, finishAuthorization, profile as mailboxProfile, disconnectMailbox } from '../outreach/gmail.js';
import { sendMessage, syncMailbox, recordManualSend } from '../outreach/mailbox.js';
import { fetchSource } from '../discovery/sources/index.js';
import { ingest, runSource, runAllNow, runningSources } from '../discovery/scheduler.js';
import { processDiscovery } from '../discovery/news.js';
import { wrap } from './http.js';

export const work = express.Router();

// Domain lookup for employer names, so jobs and cards can show company logos.
function domains() {
  return new Map(q.all('SELECT norm_name,domain FROM companies WHERE domain IS NOT NULL').map((r) => [r.norm_name, r.domain]));
}

// ---- Jobs ----
work.get('/jobs', wrap((req, res) => {
  const windows = { '1': 1, '7': 7, '30': 30 };
  const days = windows[req.query.days] || 30;
  const rows = q.all(`SELECT j.*,t.stage,s.name source FROM jobs j LEFT JOIN job_tracking t ON t.job_id=j.id AND t.user_id=me() LEFT JOIN sources s ON s.id=j.source_id
    WHERE coalesce(j.published_at,j.first_seen_at)>=datetime('now',?) ORDER BY coalesce(j.published_at,j.first_seen_at) DESC LIMIT 3000`, `-${days} days`);
  const ctx = scoringContext();
  const lookup = domains();
  const jobs = rows.map((j) => {
    // Older hiring-thread rows still carry the whole "Company | Role | ..." line as their title.
    const head = splitHeadline(j.title);
    const company = j.employer || head.company || null;
    const location = j.location || head.location || null;
    const domain = lookup.get(normName(company || ''));
    const details = J(j.details, {});
    return {
      id: j.id, title: head.title, url: j.url, company, location, logo: logoUrl(domain),
      posted: j.published_at || j.first_seen_at, approximate: !j.published_at || details.approximate === true,
      remote: /remote/i.test(location || '') || /\bremote\b/i.test(j.title), source: j.source || j.source_id,
      employment: details.employment || head.type || null, pay: details.pay || head.pay || null,
      score: scoreJob(j, ctx), stage: j.stage || null,
      summary: withoutHeadline(String(j.description || '').replace(/\s+/g, ' '), j.title).slice(0, 600),
    };
  }).filter((j) => j.company || j.score > 0);
  res.json({ jobs, terms: ctx.terms, level: ctx.level });
}));

// ---- Tracking ----
work.get('/tracking/:kind', wrap((req, res) => {
  const board = readBoard(req.params.kind);
  const lookup = domains();
  if (req.params.kind === 'jobs') for (const card of board.cards) card.logo = logoUrl(lookup.get(normName(card.subtitle || '')));
  else {
    for (const card of board.cards) {
      const company = q.get('SELECT domain FROM companies WHERE id=?', card.companyId);
      card.logo = logoUrl(company?.domain);
    }
  }
  res.json(board);
}));
work.post('/tracking/jobs/:id/save', wrap((req, res) => { saveJob(req.params.id); res.json({ ok: true }); }));
work.post('/tracking/outreach/:id/save', wrap((req, res) => { saveContact(req.params.id, req.body.channel); res.json({ ok: true }); }));
work.put('/tracking/:kind/:id', wrap((req, res) => { moveCard(req.params.kind, req.params.id, req.body); res.json({ ok: true }); }));

// ---- Mail ----
work.get('/outreach', wrap((req, res) => {
  const rows = q.all(`SELECT m.*,c.name company,c.domain,p.name contact FROM outreach_messages m
    LEFT JOIN companies c ON c.id=m.company_id LEFT JOIN my_contacts p ON p.id=m.contact_id WHERE m.user_id=me() ORDER BY coalesce(m.sent_at,m.created_at) DESC`);
  // Tag where each message came from. Rows the app created keep their own ids; mail imported
  // from Gmail during sync is stored as "gmail-<id>". Replies count when they answer one of ours.
  const ours = rows.filter((m) => !String(m.id).startsWith('gmail-'));
  const ourThreads = new Set(ours.map((m) => m.gmail_thread_id).filter(Boolean));
  const ourContacts = new Set(ours.map((m) => m.contact_id).filter(Boolean));
  const originOf = (m) => {
    if (!String(m.id).startsWith('gmail-')) return 'sisyphus';
    const linked = ourThreads.has(m.gmail_thread_id) || ourContacts.has(m.contact_id);
    if (m.direction === 'inbound') return linked ? 'reply' : 'other';
    return ourThreads.has(m.gmail_thread_id) ? 'followup' : 'gmail';
  };
  res.json(rows.map((m) => {
    const origin = originOf(m);
    return { ...m, logo: logoUrl(m.domain), origin, relevant: ['sisyphus', 'reply', 'followup'].includes(origin) };
  }));
}));
work.post('/outreach/send', wrap(async (req, res) => {
  if (!req.body.companyId) throw new Error('Choose a startup and contact');
  res.json(await sendMessage(req.body));
}));
work.post('/outreach/manual', wrap((req, res) => res.json(recordManualSend(req.body || {}))));
work.post('/outreach/test', wrap(async (req, res) => res.json(await sendMessage({
  recipient: req.body.recipient, body: req.body.body, subject: 'Sisyphus test', requestId: req.body.requestId,
}))));
work.post('/outreach/sync', wrap(async (req, res) => res.json(await syncMailbox())));

work.get('/gmail/status', wrap((req, res) => res.json(connectionStatus())));
work.get('/gmail/connect', (req, res) => {
  try { res.redirect(authorizationUrl()); }
  catch (error) { res.redirect('/?' + new URLSearchParams({ gmail: 'error', message: error.message })); }
});
work.get('/gmail/callback', async (req, res) => {
  try {
    await finishAuthorization(req.query.code, req.query.state);
    res.redirect('/?gmail=connected');
  } catch (error) {
    const message = req.query.error === 'access_denied' ? 'Gmail connection was cancelled.' : error.message;
    res.redirect('/?' + new URLSearchParams({ gmail: 'error', message }));
  }
});
work.post('/gmail/check', wrap(async (req, res) => res.json({ account: await mailboxProfile() })));
work.post('/gmail/disconnect', wrap((req, res) => { disconnectMailbox(); res.json(connectionStatus()); }));

// ---- Sources ----
const GROUPS = { boards: 'Career boards', feeds: 'Hiring feeds', companies: 'Startup discovery' };
work.get('/sources', wrap((req, res) => {
  const running = new Set(runningSources());
  const counts = Object.fromEntries(q.all('SELECT source_id,count(*) n FROM jobs GROUP BY 1').map((r) => [r.source_id, r.n]));
  const sources = q.all('SELECT * FROM sources ORDER BY name').map((s) => {
    const params = J(s.params, {});
    const group = GROUPS[s.category] ? s.category : s.scope === 'companies' ? 'companies' : ['ashby', 'bengaluru', 'ats'].includes(s.kind) ? 'boards' : 'feeds';
    return {
      id: s.id, name: s.name, kind: s.kind, group, enabled: Boolean(s.enabled), running: running.has(s.id),
      status: s.last_status, error: s.last_error, lastRun: s.last_run_at, nextRun: s.next_run_at, cadence: s.cadence_min,
      found: counts[s.id] || 0, custom: s.created_by === 'user', logo: logoUrl(params.domain), url: params.boardUrl || params.url || null,
    };
  });
  res.json({ groups: GROUPS, sources });
}));
work.patch('/sources/:id', wrap((req, res) => {
  if (typeof req.body.enabled === 'boolean') q.run('UPDATE sources SET enabled=?,next_run_at=NULL WHERE id=?', Number(req.body.enabled), req.params.id);
  res.json({ ok: true });
}));
work.patch('/sources', wrap((req, res) => {
  const group = String(req.body.group || '');
  if (typeof req.body.enabled !== 'boolean' || !GROUPS[group]) throw new Error('Choose a source group');
  q.run('UPDATE sources SET enabled=?,next_run_at=NULL WHERE category=?', Number(req.body.enabled), group);
  res.json({ ok: true });
}));
work.delete('/sources/:id', wrap((req, res) => {
  q.run("DELETE FROM sources WHERE id=? AND created_by='user'", req.params.id);
  res.json({ ok: true });
}));
work.post('/sources/:id/run', wrap(async (req, res) => {
  const result = await runSource(req.params.id, { manual: true });
  void processDiscovery();
  res.json(result);
}));

// Paste a careers page (Greenhouse, Lever, Ashby) or an RSS feed; the type is detected from the URL.
function detect(raw) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { throw new Error('Enter a valid URL'); }
  const slug = url.pathname.split('/').filter(Boolean)[0];
  const ats = { 'boards.greenhouse.io': 'greenhouse', 'job-boards.greenhouse.io': 'greenhouse', 'jobs.lever.co': 'lever', 'jobs.ashbyhq.com': 'ashby' }[url.hostname];
  if (ats && slug) return { kind: 'ats', group: 'boards', scope: 'jobs', params: { provider: ats, board: slug, company: slug, boardUrl: url.origin + '/' + slug } };
  return { kind: 'rss', group: 'feeds', scope: 'jobs', params: { url: url.href } };
}
work.post('/sources', wrap(async (req, res) => {
  const source = detect(String(req.body.url || '').trim());
  if (req.body.name) source.params.company = String(req.body.name).slice(0, 80);
  const id = 'user-' + sha1(JSON.stringify(source.params)).slice(0, 12);
  if (q.get('SELECT id FROM sources WHERE id=?', id)) throw new Error('This source is already added.');
  const items = await fetchSource({ id, ...source });
  const name = req.body.name || (source.kind === 'ats' ? source.params.board + ' careers' : new URL(source.params.url).hostname);
  q.run("INSERT INTO sources(id,name,kind,scope,category,params,cadence_min,created_by) VALUES(?,?,?,?,?,?,60,'user')",
    id, String(name).slice(0, 80), source.kind, source.scope, source.group, JSON.stringify(source.params));
  res.json({ fresh: ingest({ id, ...source }, items), found: items.length });
}));
work.post('/scan', wrap((req, res) => { runAllNow(); res.json({ ok: true }); }));
