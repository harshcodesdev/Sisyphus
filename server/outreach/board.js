import { splitHeadline } from '../discovery/headline.js';
import { q, nowIso, getSetting, setSetting } from '../core/db.js';
import { canonicalUrl } from '../core/text.js';

const stages = {
  jobs: ['Saved', 'Applied', 'Interview', 'Offer', 'Closed'],
  outreach: ['To contact', 'Contacted', 'Follow up', 'Replied', 'Closed'],
};

const pastedJobs = () => getSetting('pasted_jobs', []);

export function savePastedJob({ title, employer, location, url }) {
  title = String(title || '').trim().slice(0, 200);
  employer = String(employer || '').trim().slice(0, 160);
  location = String(location || '').trim().slice(0, 160);
  if (!title || !employer) throw new Error('Enter the job title and company');
  if (url) {
    const link = new URL(url);
    if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) throw new Error('Enter a public job URL');
    url = canonicalUrl(link.href);
  }
  const jobs = pastedJobs();
  const match = jobs.find((job) => (url && job.url === url && job.title.toLowerCase() === title.toLowerCase() && job.subtitle.toLowerCase() === employer.toLowerCase()) ||
    ((!url || !job.url) && [job.title, job.subtitle, job.location].join('\n').toLowerCase() === [title, employer, location].join('\n').toLowerCase()));
  if (match) {
    if (url && !match.url) { match.url = url; setSetting('pasted_jobs', jobs); }
    return match;
  }
  // Negative IDs distinguish private cards from the shared jobs feed.
  const card = { id: Math.min(0, ...jobs.map((job) => job.id)) - 1, title, subtitle: employer, location, url: url || null, stage: 'Saved', updatedAt: nowIso() };
  setSetting('pasted_jobs', [card, ...jobs]);
  return card;
}

export function readBoard(kind) {
  if (!Object.hasOwn(stages, kind)) throw new Error('Unknown tracker');
  const cards = kind === 'jobs'
    ? q.all(`SELECT j.id,j.title,j.employer subtitle,j.url,t.stage,t.updated_at updatedAt
      FROM job_tracking t JOIN jobs j ON j.id=t.job_id WHERE t.user_id=me() ORDER BY t.updated_at DESC,j.id`)
    : q.all(`WITH activity AS (
      SELECT contact_id, max(CASE WHEN status='received' THEN coalesce(sent_at,created_at) END) reply,
        max(CASE WHEN status IN ('sent','manual') THEN coalesce(sent_at,created_at) END) sent
      FROM outreach_messages WHERE user_id=me() AND contact_id IS NOT NULL AND status IN ('sent','received','manual') GROUP BY contact_id
    ), tracked AS (
      SELECT contact_id,channel FROM contact_tracking WHERE user_id=me() UNION SELECT contact_id,'Email' FROM activity
    )
    SELECT p.id,p.name title,c.name subtitle,c.id companyId,b.channel,p.do_not_contact suppressed,
      CASE WHEN a.reply > coalesce(t.updated_at,'') THEN 'Replied'
           WHEN a.sent > coalesce(t.updated_at,'') AND coalesce(t.stage,'To contact') IN ('To contact','Follow up') THEN 'Contacted'
           ELSE coalesce(t.stage,'Contacted') END stage,
      max(coalesce(t.updated_at,''),coalesce(a.sent,''),coalesce(a.reply,'')) updatedAt
    FROM tracked b JOIN my_contacts p ON p.id=b.contact_id JOIN companies c ON c.id=p.company_id
    LEFT JOIN activity a ON a.contact_id=p.id AND b.channel='Email'
    LEFT JOIN contact_tracking t ON t.user_id=me() AND t.contact_id=p.id AND t.channel=b.channel ORDER BY updatedAt DESC,p.name`);
  if (kind === 'jobs') for (const card of cards) {
    const head = splitHeadline(card.title);
    card.title = head.title;
    card.subtitle ||= head.company || null;
  }
  if (kind === 'jobs') cards.push(...pastedJobs());
  return { stages:stages[kind], cards };
}

export function moveCard(kind, id, { stage, channel = 'Email' }) {
  if (!Object.hasOwn(stages, kind) || !stages[kind].includes(stage)) throw new Error('Choose a valid stage');
  if (kind === 'jobs') {
    if (Number(id) < 0) {
      const jobs = pastedJobs();
      const card = jobs.find((job) => job.id === Number(id));
      if (!card) throw new Error('Job not found');
      Object.assign(card, { stage, updatedAt: nowIso() });
      setSetting('pasted_jobs', jobs);
      return;
    }
    if (!q.get('SELECT id FROM jobs WHERE id=?',id)) throw new Error('Job not found');
    q.run(`INSERT INTO job_tracking(user_id,job_id,stage,updated_at) VALUES(me(),?,?,?) ON CONFLICT(user_id,job_id) DO UPDATE SET stage=excluded.stage,updated_at=excluded.updated_at`, id,stage,nowIso());
  } else {
    if (!['Email','LinkedIn DM'].includes(channel)) throw new Error('Choose a supported outreach channel');
    if (!q.get('SELECT id FROM my_contacts WHERE id=?',id)) throw new Error('Contact not found');
    q.run(`INSERT INTO contact_tracking(user_id,contact_id,channel,stage,updated_at) VALUES(me(),?,?,?,?) ON CONFLICT(user_id,contact_id,channel) DO UPDATE SET stage=excluded.stage,updated_at=excluded.updated_at`, id,channel,stage,nowIso());
  }
}

export function saveJob(id) {
  if (!q.get('SELECT id FROM jobs WHERE id=?',id)) throw new Error('Job not found');
  q.run("INSERT OR IGNORE INTO job_tracking(user_id,job_id,stage,updated_at) VALUES(me(),?,'Saved',?)",id,nowIso());
}

export function saveContact(id, channel) {
  if (!['Email','LinkedIn DM'].includes(channel)) throw new Error('Choose an outreach channel');
  if (!q.get('SELECT id FROM my_contacts WHERE id=?',id)) throw new Error('Contact not found');
  // A saved person may already have correspondence imported from Gmail.
  if (channel === 'Email' && q.get("SELECT id FROM outreach_messages WHERE user_id=me() AND contact_id=? AND status IN ('sent','received','manual') LIMIT 1",id)) return;
  q.run("INSERT OR IGNORE INTO contact_tracking(user_id,contact_id,channel,stage,updated_at) VALUES(me(),?,?,'To contact',?)",id,channel,nowIso());
}

export function markEmailFollowupDue(contactId, lastSentAt) {
  // Anchor the stage to the email that made it due. A newly synced reply or follow-up can then supersede it.
  q.run(`INSERT INTO contact_tracking(user_id,contact_id,channel,stage,updated_at) VALUES(me(),?,'Email','Follow up',?)
    ON CONFLICT(user_id,contact_id,channel) DO UPDATE SET stage=excluded.stage,updated_at=excluded.updated_at`, contactId, lastSentAt);
}
