import { getSetting, setSetting, q } from '../core/db.js';
import { syncMailbox } from '../outreach/mailbox.js';
import { connectionStatus } from '../outreach/gmail.js';
import { dueFollowups } from '../outreach/followups.js';
import { readBoard, markEmailFollowupDue } from '../outreach/board.js';

const KEY = 'mail_review';
const INTERVAL = 24 * 60 * 60 * 1000;
export const MAIL_REVIEW_ACTION = 'Review mail';
export const isMailReviewAction = (message) => /^review (?:my )?mail[.!]?$/i.test(message.trim());

export function mailReviewReminder(now = Date.now()) {
  if (!connectionStatus().connected) return { due: false };
  let review = getSetting(KEY, null);
  if (!review) {
    review = { remindAt: now + INTERVAL, startedAt: new Date(now).toISOString() };
    setSetting(KEY, review);
  }
  return { due: now >= review.remindAt, remindAt: review.remindAt, reviewedAt: review.reviewedAt || null };
}

export const MAIL_REVIEW_TOOL = {
  name: 'review_mail', label: 'Reviewing outreach mail',
  description: 'When the user asks to review mail, sync Gmail outreach, update the Email tracker from replies and due follow-ups, and show what changed. Never sends email.',
  parameters: { type: 'object', properties: {} },
  async run() {
    if (!connectionStatus().connected) return { ok: false, error: 'Connect Gmail in Profile to review outreach mail.', view: { kind: 'link', href: '#profile', label: 'Open Profile' } };
    const started = Date.now();
    const review = getSetting(KEY, null);
    const since = review?.reviewedAt || review?.startedAt;
    const countReplies = () => q.get("SELECT count(*) AS total FROM outreach_messages WHERE user_id=me() AND status='received'").total;
    const before = countReplies();
    const { errors } = await syncMailbox();
    const recent = since ? q.get("SELECT count(*) AS total FROM outreach_messages WHERE user_id=me() AND status='received' AND coalesce(sent_at,created_at)>?", since).total : 0;
    const replies = Math.max(recent, countReplies() - before);
    const due = dueFollowups();
    const dueContacts = new Map(due.map((item) => [item.contactId, item.lastSentAt]));
    let moved = 0;
    for (const card of readBoard('outreach').cards) {
      if (card.channel !== 'Email' || card.stage !== 'Contacted' || !dueContacts.has(card.id)) continue;
      // With an incomplete sync we cannot tell whether a due contact replied recently.
      if (errors.length) break;
      markEmailFollowupDue(card.id, dueContacts.get(card.id));
      moved++;
    }
    if (!errors.length) setSetting(KEY, { reviewedAt: new Date(started).toISOString(), remindAt: Date.now() + INTERVAL });
    const data = { replies, followupsDue: due.length, movedToFollowUp: moved, syncWarnings: errors.length };
    return { ok: true, summary: errors.length ? 'Mail review finished with sync warnings' : 'Mail reviewed',
      data, view: { kind: 'mail_review', ...data }, context: true };
  },
};
