import { q, tx } from '../core/db.js';
import { asUser } from '../core/context.js';
import { resetConfig } from '../core/config.js';
import { clearMailboxSession } from '../outreach/gmail.js';
import { researchBusy } from '../research/index.js';
import { mailboxBusy } from '../outreach/mailbox.js';

// Tables holding one row set per user.
const PER_USER = ['outreach_messages', 'contact_tracking', 'job_tracking', 'drafts', 'followups', 'user_companies', 'user_contacts'];

// Removes one user's private workspace: their settings, mail, drafts, tracking, notes, the people
// they added, their saved model results and their sign-in. Shared scraped data stays.
// keepCache keeps saved model results, so testing onboarding again with the same links costs nothing;
// it only matters when the same user id comes back, which it does not, so the default drops them.
export function eraseWorkspace(user, { keepCache = false } = {}) {
  const id = String(user);
  tx(() => {
    for (const table of PER_USER) q.run(`DELETE FROM ${table} WHERE user_id=?`, id);
    q.run('DELETE FROM contacts WHERE owner_id=?', id);
    q.run('DELETE FROM settings WHERE key GLOB ?', `user:${id}:*`);
    if (!keepCache) q.run('DELETE FROM ai_cache WHERE key GLOB ? OR key=?', `u:${id}:*`, 'research:run:' + id);
    q.run('DELETE FROM sessions WHERE user_id=?', id);
    q.run('DELETE FROM users WHERE id=?', id);
  });
  asUser(id, () => resetConfig());
  // resetConfig writes an empty config back; drop it too.
  q.run('DELETE FROM settings WHERE key GLOB ?', `user:${id}:*`);
  clearMailboxSession(id);
}

// Deletes the signed-in account and its workspace. Other accounts and public company data
// (sources, jobs, companies, founders found online) are untouched.
export function deleteAccount(account, { confirmation, keepCache = false } = {}) {
  if (confirmation !== 'DELETE') throw new Error('Type DELETE to confirm account deletion.');
  if (researchBusy()) throw new Error('Profile research is finishing. Try again in a moment.');
  if (mailboxBusy()) throw new Error('Mailbox sync is finishing. Try again in a moment.');
  if (!q.get('SELECT id FROM users WHERE id=?', account.id)) throw new Error('Sign in again.');
  eraseWorkspace(account.id, { keepCache });
}
