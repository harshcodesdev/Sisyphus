// Agent tools for the rest of the app: overview, tracker, follow-ups, inbox, sources and research.
// Each returns { ok, summary, data, view }: data goes to the model, view is drawn in the chat.
import { q, getSetting } from '../core/db.js';
import { readBoard, moveCard, saveJob } from '../outreach/board.js';
import { followupThreads, writeFollowups, stopFollowups } from '../outreach/followups.js';
import { syncMailbox } from '../outreach/mailbox.js';
import { connectionStatus } from '../outreach/gmail.js';
import { runSource, runningSources } from '../discovery/scheduler.js';
import { startResearch, researchState, getKnowledge } from '../research/index.js';
import { logoUrl } from '../discovery/logos.js';
import { WORKSPACE_TOOLS } from './workspace-tools.js';

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const domainOf = (companyId) => q.get('SELECT domain FROM companies WHERE id=?', companyId)?.domain;

function overview() {
  const outreach = readBoard('outreach');
  const jobs = readBoard('jobs');
  const threads = followupThreads();
  const replies = q.get("SELECT count(*) n FROM outreach_messages WHERE user_id=me() AND status='received'").n;
  const sentWeek = q.get("SELECT count(*) n FROM outreach_messages WHERE user_id=me() AND status IN ('sent','manual') AND coalesce(sent_at,created_at)>=date('now','-7 days')").n;
  const shortlist = getSetting('shortlist', null)?.matches || [];
  return {
    matches: shortlist.length, claimed: getSetting('claimed_companies', []).length,
    sentThisWeek: sentWeek, replies, followupsDue: threads.filter((t) => t.due).length,
    savedJobs: jobs.cards.length, tracked: outreach.cards.length,
    gmail: Boolean(connectionStatus().connected), researched: Boolean(getKnowledge().brief),
  };
}

export const APP_TOOLS = [
  ...WORKSPACE_TOOLS,
  {
    name: 'app_overview', label: 'Checking how things stand',
    description: 'A snapshot of the whole workspace: matches, claimed founders, emails sent this week, replies, follow-ups due, saved jobs, tracker size, Gmail and research status. Use for "how am I doing", "what should I do next" or a daily summary.',
    parameters: { type: 'object', properties: {} },
    run() {
      const o = overview();
      const stats = [['Matches', o.matches], ['Claimed', o.claimed], ['Sent this week', o.sentThisWeek], ['Replies', o.replies], ['Follow-ups due', o.followupsDue], ['Saved jobs', o.savedJobs]];
      return { ok: true, summary: `${plural(o.followupsDue, 'follow-up')} due`, data: o, view: { kind: 'stats', items: stats.map(([label, value]) => ({ label, value })) } };
    },
  },
  {
    name: 'get_tracker', label: 'Reading your tracker',
    description: 'Read a tracker board: "outreach" (founders: To contact, Contacted, Follow up, Replied, Closed) or "jobs" (Saved, Applied, Interview, Offer, Closed). Returns cards with ids for move_tracker.',
    parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['outreach', 'jobs'] }, stage: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 30 } }, required: ['kind'] },
    run({ kind, stage, limit = 10 }) {
      const board = readBoard(kind);
      const counts = board.stages.map((s) => ({ stage: s, count: board.cards.filter((c) => c.stage === s).length }));
      const cards = board.cards.filter((c) => !stage || c.stage === stage).slice(0, limit)
        .map((c) => ({ id: c.id, title: c.title, subtitle: c.subtitle, location: c.location, channel: c.channel, stage: c.stage, logo: c.companyId ? logoUrl(domainOf(c.companyId)) : null }));
      return { ok: true, summary: plural(board.cards.length, 'card'), data: { counts, cards }, view: { kind: 'board', board: kind, counts, items: cards } };
    },
  },
  {
    name: 'move_tracker', label: 'Moving a tracker card',
    description: 'Move a card to another stage. Copy id and, for outreach cards, channel from get_tracker. Ask which channel if two cards match.',
    parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['outreach', 'jobs'] }, id: { type: 'integer' }, stage: { type: 'string' }, channel: { type: 'string', enum: ['Email', 'LinkedIn DM'] } }, required: ['kind', 'id', 'stage'] },
    run({ kind, id, stage, channel }) {
      if (kind === 'outreach' && !channel) {
        const cards = readBoard(kind).cards.filter((card) => card.id === id);
        if (cards.length > 1) throw new Error('Choose Email or LinkedIn DM for this contact');
        channel = cards[0]?.channel;
      }
      moveCard(kind, id, { stage, channel });
      return { ok: true, summary: `Moved to ${stage}`, view: { kind: 'link', href: '#tracker', label: 'Open tracker' } };
    },
  },
  {
    name: 'save_job', label: 'Saving a job',
    description: 'Save job openings to the jobs tracker. ids come from search_jobs.',
    parameters: { type: 'object', properties: { ids: { type: 'array', items: { type: 'integer' }, minItems: 1, maxItems: 10 } }, required: ['ids'] },
    run({ ids }) {
      let saved = 0;
      for (const id of ids) { try { saveJob(id); saved++; } catch { /* unknown id */ } }
      return { ok: saved > 0, summary: `${plural(saved, 'job')} saved`, error: saved ? undefined : 'None of those jobs exist.' };
    },
  },
  {
    name: 'get_followups', label: 'Checking follow-ups',
    description: 'Founders who have not replied: follow-ups due now and coming up, with company and contact IDs. Use includeDraft to read current draft bodies before editing.',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 20 }, includeDraft: { type: 'boolean' } } },
    run({ limit = 8, includeDraft = false } = {}) {
      const threads = followupThreads().slice(0, limit);
      const items = threads.map((t) => ({ companyId: t.companyId, contactId: t.contactId, name: t.company, logo: logoUrl(t.domain), contact: t.contact.name,
        step: t.step, total: t.total, due: t.due, dueAt: t.dueAt, hasDraft: Boolean(t.draft) }));
      const due = items.filter((i) => i.due).length;
      return { ok: true, summary: `${due} due now`, data: { followups: includeDraft ? items.map((item, i) => ({ ...item, draft: threads[i].draft })) : items }, view: items.length ? { kind: 'followups', items } : null };
    },
  },
  {
    name: 'write_followups', label: 'Writing follow-ups',
    description: 'Write the follow-ups that are due (one AI call for all). They wait in Inbox for the user to review and send.',
    parameters: { type: 'object', properties: {} },
    async run() {
      const due = await writeFollowups();
      if (!due.length) return { ok: true, summary: 'Nothing due' };
      const n = due.filter((t) => t.draft).length;
      return { ok: true, summary: `${plural(n, 'follow-up')} ready`, view: { kind: 'link', href: '#inbox', label: 'Review in Inbox' } };
    },
  },
  {
    name: 'stop_followups', label: 'Stopping follow-ups',
    description: 'Stop all further follow-ups to one founder.',
    parameters: { type: 'object', properties: { companyId: { type: 'integer' }, contactId: { type: 'integer' } }, required: ['companyId', 'contactId'] },
    run({ companyId, contactId }) { stopFollowups(companyId, contactId); return { ok: true, summary: 'Stopped' }; },
  },
  {
    name: 'sync_inbox', label: 'Checking Gmail for replies',
    description: 'Sync Gmail now to pick up founder replies and mail sent outside the app. Needs Gmail connected.',
    parameters: { type: 'object', properties: {} },
    async run() {
      if (!connectionStatus().connected) return { ok: false, error: 'Gmail is not connected. Connect it from Profile.', view: { kind: 'link', href: '#profile', label: 'Connect Gmail' } };
      const before = q.get("SELECT count(*) n FROM outreach_messages WHERE user_id=me() AND status='received'").n;
      await syncMailbox();
      const after = q.get("SELECT count(*) n FROM outreach_messages WHERE user_id=me() AND status='received'").n;
      return { ok: true, summary: after > before ? `${plural(after - before, 'new reply', 'new replies')}` : 'No new replies' };
    },
  },
  {
    name: 'get_replies', label: 'Reading founder replies',
    description: 'The latest replies founders sent, newest first.',
    parameters: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 10 } } },
    run({ limit = 5 } = {}) {
      const rows = q.all(`SELECT m.company_id companyId, c.name, c.domain, p.name contact, m.subject, substr(m.body,1,220) body, coalesce(m.sent_at,m.created_at) at
        FROM outreach_messages m JOIN companies c ON c.id=m.company_id LEFT JOIN my_contacts p ON p.id=m.contact_id
        WHERE m.user_id=me() AND m.status='received' ORDER BY at DESC LIMIT ?`, limit);
      const items = rows.map((r) => ({ ...r, body: clean(r.body), logo: logoUrl(r.domain) }));
      return { ok: true, summary: plural(items.length, 'reply', 'replies'), data: { replies: items }, view: items.length ? { kind: 'replies', items } : null };
    },
  },
  {
    name: 'list_sources', label: 'Listing sources',
    description: 'Where startups and openings come from: each source with id, on or off, last status and openings found.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, failing: { type: 'boolean', description: 'Only sources whose last run failed' }, limit: { type: 'integer', minimum: 1, maximum: 30 } } },
    run({ query = '', failing = false, limit = 12 } = {}) {
      const running = new Set(runningSources());
      const term = `%${clean(query).toLowerCase()}%`;
      const counts = Object.fromEntries(q.all('SELECT source_id,count(*) n FROM jobs GROUP BY 1').map((r) => [r.source_id, r.n]));
      const items = q.all(`SELECT id,name,enabled,last_status,last_run_at,created_by FROM sources WHERE (lower(name) LIKE ? OR lower(id) LIKE ?)
        ${failing ? "AND last_status='error'" : ''} ORDER BY enabled DESC, name LIMIT ?`, term, term, limit)
        .map((s) => ({ id: s.id, name: s.name, enabled: Boolean(s.enabled), status: running.has(s.id) ? 'running' : s.last_status || 'idle', lastRun: s.last_run_at, found: counts[s.id] || 0, custom: s.created_by === 'user' }));
      return { ok: true, summary: plural(items.length, 'source'), data: { sources: items }, view: items.length ? { kind: 'sources', items } : null };
    },
  },
  {
    name: 'toggle_source', label: 'Turning a source on or off',
    description: 'Turn a source on or off. id comes from list_sources.',
    parameters: { type: 'object', properties: { id: { type: 'string' }, enabled: { type: 'boolean' } }, required: ['id', 'enabled'] },
    run({ id, enabled }) {
      const source = q.get('SELECT name FROM sources WHERE id=?', id);
      if (!source) return { ok: false, error: 'No source with that id.' };
      q.run('UPDATE sources SET enabled=?,next_run_at=NULL WHERE id=?', Number(enabled), id);
      return { ok: true, summary: `${source.name} ${enabled ? 'on' : 'off'}` };
    },
  },
  {
    name: 'run_source', label: 'Fetching from a source',
    description: 'Run one source now to collect fresh openings. id comes from list_sources.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    async run({ id }) {
      if (!q.get('SELECT id FROM sources WHERE id=?', id)) return { ok: false, error: 'No source with that id.' };
      const result = await runSource(id, { manual: true });
      if (result?.skipped) return { ok: true, summary: 'Already running' };
      if (result?.error) return { ok: false, error: result.error };
      return { ok: true, summary: `${plural(result?.fresh || 0, 'new item')} of ${result?.fetched || 0}` };
    },
  },
  {
    name: 'research_profile', label: 'Researching your public work',
    description: 'Run profile research again (web search, GitHub, site) to refresh the knowledge base. Same inputs replay the saved run for free; force re-runs it live.',
    parameters: { type: 'object', properties: { force: { type: 'boolean' } } },
    run({ force = false } = {}) {
      const state = researchState();
      if (state?.running) return { ok: true, summary: 'Already running', view: { kind: 'link', href: '#profile', label: 'Watch on Profile' } };
      startResearch({ force });
      return { ok: true, summary: 'Started', view: { kind: 'link', href: '#profile', label: 'Watch on Profile' } };
    },
  },
];
