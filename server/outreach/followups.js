// Follow-ups for founders who have not replied. Up to three, spaced 3, 5 and 7 days after the
// previous email. The sequence stops on a reply, a Closed stage, do-not-contact, or when the
// user stops it. Due follow-ups are written together in one agent call and saved; each adds
// something new instead of "just checking in". Sent with Gmail, they continue the original thread.
import { q, nowIso, tx } from '../core/db.js';
import { runTask } from '../ai/openrouter.js';
import { profileContext } from '../research/index.js';
import { sendMessage, recordManualSend } from './mailbox.js';
import { FOLLOWUP_SYSTEM, FOLLOWUP_LIMITS, emailProblem, tidy } from './prompts.js';

export const GAP_DAYS = [3, 5, 7];
const DAY = 86400_000;
const clean = (s) => String(s || '').trim();
const keyOf = (t) => `${t.companyId}-${t.contactId}`;
const baseSubject = (s) => clean(s).replace(/^(re|fwd?):\s*/i, '');

function draft(companyId, contactId, step) {
  const row = q.get('SELECT subject,body,edited FROM followups WHERE user_id=me() AND company_id=? AND contact_id=? AND step=?', companyId, contactId, step);
  return row?.body ? { subject: row.subject, body: row.body, edited: Boolean(row.edited) } : null;
}

// Every thread that still has a follow-up ahead, with when it is due.
export function followupThreads({ now = Date.now() } = {}) {
  const rows = q.all(`SELECT m.*,c.name company,c.domain,c.description,p.name contact,p.role,p.email,p.do_not_contact
    FROM outreach_messages m JOIN my_contacts p ON p.id=m.contact_id JOIN companies c ON c.id=m.company_id
    WHERE m.user_id=me() AND m.contact_id IS NOT NULL AND m.status IN ('sent','manual','received') ORDER BY coalesce(m.sent_at,m.created_at)`);
  const groups = new Map();
  for (const m of rows) {
    const key = `${m.company_id}-${m.contact_id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  const threads = [];
  for (const messages of groups.values()) {
    const sent = messages.filter((m) => m.direction !== 'inbound' && m.status !== 'received');
    if (!sent.length || messages.some((m) => m.status === 'received' || m.direction === 'inbound')) continue;
    const [first] = sent;
    const last = sent.at(-1);
    const step = sent.length;
    if (step > GAP_DAYS.length || first.do_not_contact) continue;
    if (q.get('SELECT 1 FROM followups WHERE user_id=me() AND company_id=? AND contact_id=? AND stopped=1', first.company_id, first.contact_id)) continue;
    if (q.get("SELECT 1 FROM contact_tracking WHERE user_id=me() AND contact_id=? AND channel='Email' AND stage='Closed'", first.contact_id)) continue;
    const lastAt = Date.parse(last.sent_at || last.created_at);
    const dueAt = lastAt + GAP_DAYS[step - 1] * DAY;
    const gmail = [...sent].reverse().find((m) => m.gmail_thread_id && m.rfc_message_id);
    threads.push({
      companyId: first.company_id, contactId: first.contact_id, step, total: GAP_DAYS.length,
      company: first.company, domain: first.domain, description: first.description,
      contact: { id: first.contact_id, name: first.contact, role: first.role, email: first.email || last.recipient },
      subject: 'Re: ' + baseSubject(first.subject), lastSentAt: new Date(lastAt).toISOString(),
      dueAt: new Date(dueAt).toISOString(), due: now >= dueAt,
      threadId: gmail?.gmail_thread_id || null, inReplyTo: gmail?.rfc_message_id || null,
      previous: sent.map((m) => ({ subject: m.subject, body: m.body, sentAt: m.sent_at || m.created_at })),
      draft: draft(first.company_id, first.contact_id, step),
    });
  }
  return threads.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

export const dueFollowups = (opts) => followupThreads(opts).filter((t) => t.due);

// Writes every due follow-up that has no draft yet, in one call. Saved drafts are reused.
export async function writeFollowups({ onStep = () => {}, force = false, only } = {}) {
  let due = dueFollowups();
  if (only) due = due.filter((t) => keyOf(t) === only);
  const todo = due.filter((t) => force || !t.draft);
  if (!todo.length) return due;
  onStep({ label: `Writing ${todo.length} ${todo.length === 1 ? 'follow-up' : 'follow-ups'}` });
  const items = todo.map((t) => ({
    key: keyOf(t), step: t.step, of: t.total, company: t.company, builds: clean(t.description).slice(0, 300),
    to: { name: t.contact.name, role: t.contact.role },
    daysSinceLastEmail: Math.round((Date.now() - Date.parse(t.lastSentAt)) / DAY),
    earlierEmails: t.previous.map((m) => clean(m.body).slice(0, 1200)),
  }));
  const result = await runTask({
    replayMs: 2200, key: force && todo.length === 1 ? 'followup:' + items[0].key + ':' + items[0].step : 'followups:' + items.map((i) => i.key + ':' + i.step).sort().join(','),
    force,
    maxTokens: 600 + items.length * 300,
    system: FOLLOWUP_SYSTEM,
    input: { candidate: profileContext(), threads: items },
    shape: { followups: [{ key: '12-34', body: 'text' }] },
    validate(value) {
      const keys = new Set(items.map((i) => i.key));
      const followups = (Array.isArray(value.followups) ? value.followups : [])
        .filter((f) => keys.has(f?.key))
        .map((f) => ({ key: f.key, body: tidy(f.body).slice(0, 3000) }))
        .filter((f) => !emailProblem(f.body, FOLLOWUP_LIMITS));
      if (!followups.length) throw new Error('The agent returned no usable follow-ups. Try again.');
      return { followups };
    },
  });
  tx(() => {
    for (const f of result.followups) {
      const t = todo.find((x) => keyOf(x) === f.key);
      const existing = q.get('SELECT edited FROM followups WHERE user_id=me() AND company_id=? AND contact_id=? AND step=?', t.companyId, t.contactId, t.step);
      if (existing?.edited && !force) continue;
      q.run(`INSERT INTO followups(user_id,company_id,contact_id,step,subject,body,edited,updated_at) VALUES(me(),?,?,?,?,?,0,?)
        ON CONFLICT(user_id,company_id,contact_id,step) DO UPDATE SET subject=excluded.subject,body=excluded.body,edited=0,updated_at=excluded.updated_at`,
      t.companyId, t.contactId, t.step, t.subject, f.body, nowIso());
    }
  });
  return dueFollowups().filter((t) => !only || keyOf(t) === only);
}

function thread(companyId, contactId) {
  const t = followupThreads().find((x) => x.companyId === Number(companyId) && x.contactId === Number(contactId));
  if (!t) throw new Error('No follow-up is pending for this person.');
  return t;
}

export function saveFollowup(companyId, contactId, { body }) {
  const t = thread(companyId, contactId);
  if (!clean(body) || body.length > 30000) throw new Error('Write a message first.');
  q.run(`INSERT INTO followups(user_id,company_id,contact_id,step,subject,body,edited,updated_at) VALUES(me(),?,?,?,?,?,1,?)
    ON CONFLICT(user_id,company_id,contact_id,step) DO UPDATE SET body=excluded.body,edited=1,updated_at=excluded.updated_at`,
  t.companyId, t.contactId, t.step, t.subject, clean(body), nowIso());
  return draft(t.companyId, t.contactId, t.step);
}

export function stopFollowups(companyId, contactId) {
  q.run(`INSERT INTO followups(user_id,company_id,contact_id,step,stopped,updated_at) VALUES(me(),?,?,0,1,?)
    ON CONFLICT(user_id,company_id,contact_id,step) DO UPDATE SET stopped=1,updated_at=excluded.updated_at`, Number(companyId), Number(contactId), nowIso());
}

export async function sendFollowup(companyId, contactId, { body, requestId, manual = false }) {
  const t = thread(companyId, contactId);
  const text = clean(body) || t.draft?.body;
  if (!text) throw new Error('Write a message first.');
  const input = { companyId: t.companyId, contactId: t.contactId, recipient: t.contact.email, subject: t.subject, body: text };
  return manual ? recordManualSend(input) : sendMessage({ ...input, requestId, threadId: t.threadId, inReplyTo: t.inReplyTo });
}
