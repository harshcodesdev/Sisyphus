import { splitHeadline } from '../discovery/headline.js';
import { q, nowIso } from '../core/db.js';

const stages = {
  jobs: ['Saved', 'Applied', 'Interview', 'Offer', 'Closed'],
  outreach: ['To contact', 'Contacted', 'Follow up', 'Replied', 'Closed'],
};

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
           WHEN a.sent > coalesce(t.updated_at,'') AND coalesce(t.stage,'To contact')='To contact' THEN 'Contacted'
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
  return { stages:stages[kind], cards };
}

export function moveCard(kind, id, { stage, channel = 'Email' }) {
  if (!Object.hasOwn(stages, kind) || !stages[kind].includes(stage)) throw new Error('Choose a valid stage');
  if (kind === 'jobs') {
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
