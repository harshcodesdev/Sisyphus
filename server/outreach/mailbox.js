import crypto from 'node:crypto';
import { q, nowIso, tx, setOutreachStatus } from '../core/db.js';
import { userId, asUser } from '../core/context.js';
import { isAdminEmail } from '../auth/roles.js';
import {
  gmail,
  profile,
  validateMessage,
  encodeMessage,
  connectionStatus,
} from './gmail.js';

function existingRequest(input) {
  const previous = q.get(
    'SELECT * FROM outreach_messages WHERE id=?',
    input.requestId
  );
  if (previous && previous.user_id !== userId()) throw new Error('This request ID belongs to a different message');
  if (previous) {
    if (
      previous.recipient !== input.recipient ||
      previous.subject !== input.subject ||
      previous.body !== input.body ||
      previous.company_id !== (input.companyId || null)
    ) {
      throw new Error('This request ID belongs to a different message');
    }
    return previous;
  }
}

export async function sendMessage(input) {
  validateMessage(input);
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(input.requestId || '')) throw new Error('A send request ID is required');
  const previous = existingRequest(input);
  if (previous) return previous;
  let contact;
  if (input.companyId) {
    const company = q.get(
      'SELECT * FROM companies WHERE id=?',
      input.companyId
    );
    if (!company || company.startup_status === 'excluded')
      throw new Error('This company is excluded from outreach');
    contact = q.get(
      'SELECT * FROM my_contacts WHERE id=? AND company_id=?',
      input.contactId,
      company.id
    );
    if (
      !contact ||
      contact.do_not_contact ||
      contact.email?.toLowerCase() !== input.recipient.toLowerCase()
    )
      throw new Error('Choose an active contact with this email address');
  }
  const account = await profile();
  const messageId =
    '<sisyphus-' + crypto.randomUUID() + '@' + account.split('@')[1] + '>';
  // Claim synchronously before the send. Repeated or concurrent requests reuse this row.
  const claimed = q.run(
    `INSERT OR IGNORE INTO outreach_messages(user_id,id,company_id,contact_id,account,recipient,subject,body,status,rfc_message_id,created_at)
    VALUES(me(),?,?,?,?,?,?,?,'sending',?,?)`,
    input.requestId,
    input.companyId || null,
    contact?.id || null,
    account,
    input.recipient,
    input.subject,
    input.body,
    messageId,
    nowIso()
  );
  if (!claimed.changes) return existingRequest(input);
  try {
    const result = await gmail('messages/send', {
      method: 'POST',
      body: { raw: encodeMessage({ ...input, account, messageId }), ...(input.threadId ? { threadId: String(input.threadId) } : {}) },
    });
    if (!result.id || !result.threadId)
      throw new Error('Gmail send response is incomplete');
    tx(() => {
      q.run(
        "UPDATE outreach_messages SET status='sent',gmail_message_id=?,gmail_thread_id=?,sent_at=?,error=NULL WHERE id=?",
        result.id,
        result.threadId,
        nowIso(),
        input.requestId
      );
      if (input.companyId) setOutreachStatus(input.companyId, 'contacted');
    });
  } catch (error) {
    // A lost response may follow a successful delivery. Never automatically resend it.
    const status =
      error.status >= 400 && error.status < 500 && error.status !== 408
        ? 'failed'
        : 'unknown';
    q.run(
      'UPDATE outreach_messages SET status=?,error=? WHERE id=?',
      status,
      error.message,
      input.requestId
    );
  }
  return q.get('SELECT * FROM outreach_messages WHERE id=? AND user_id=me()', input.requestId);
}

function header(message, name) {
  return (
    message.payload?.headers?.find(
      (h) => h.name.toLowerCase() === name.toLowerCase()
    )?.value || ''
  );
}
function addresses(value) {
  return (
    value.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []
  ).map((email) => email.toLowerCase());
}
function plainText(part) {
  if (part?.mimeType === 'text/plain' && part.body?.data)
    return Buffer.from(part.body.data, 'base64url').toString('utf8');
  return (part?.parts || []).map(plainText).filter(Boolean).join('\n');
}
function saveThread(thread, account, contact) {
  let count = 0;
  const recipients = contact
    ? [contact]
    : q.all(
        'SELECT * FROM my_contacts WHERE email IS NOT NULL AND do_not_contact=0'
      );
  for (const message of thread.messages || []) {
    if (message.labelIds?.includes('DRAFT')) continue;
    const outbound = message.labelIds?.includes('SENT');
    const parties = addresses(header(message, outbound ? 'To' : 'From'));
    const target = recipients.find((c) =>
      parties.includes(c.email?.toLowerCase())
    );
    const existing = q.get(
      'SELECT * FROM outreach_messages WHERE user_id=me() AND (gmail_message_id=? OR rfc_message_id=?)',
      message.id,
      header(message, 'Message-ID')
    );
    if (!target && !existing) continue;
    const date = new Date(Number(message.internalDate)).toISOString();
    if (existing) {
      q.run(
        'UPDATE outreach_messages SET status=?,gmail_message_id=?,gmail_thread_id=?,sent_at=?,synced_at=?,error=NULL WHERE id=?',
        outbound ? 'sent' : 'received',
        message.id,
        thread.id,
        date,
        nowIso(),
        existing.id
      );
    } else {
      q.run(
        `INSERT OR IGNORE INTO outreach_messages(user_id,id,company_id,contact_id,account,recipient,subject,body,direction,status,
        gmail_message_id,gmail_thread_id,rfc_message_id,created_at,sent_at,synced_at) VALUES(me(),?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        'gmail-' + message.id,
        target.company_id,
        target.id,
        account,
        target.email.toLowerCase(),
        header(message, 'Subject'),
        plainText(message.payload) || message.snippet || '',
        outbound ? 'outbound' : 'inbound',
        outbound ? 'sent' : 'received',
        message.id,
        thread.id,
        header(message, 'Message-ID') || null,
        date,
        date,
        nowIso()
      );
    }
    const companyId = existing?.company_id || target?.company_id;
    if (companyId) {
      const sent = q.get(
        "SELECT id FROM outreach_messages WHERE user_id=me() AND company_id=? AND gmail_thread_id=? AND direction='outbound' AND status='sent'",
        companyId,
        thread.id
      );
      if (sent) setOutreachStatus(companyId, outbound ? 'contacted' : 'replied');
    }
    count++;
  }
  return count;
}
// One sync at a time per account.
const syncing = new Map();
export function syncMailbox() {
  const id = userId();
  if (!syncing.has(id)) syncing.set(id, performSync().finally(() => syncing.delete(id)));
  return syncing.get(id);
}
async function performSync() {
  const account = await profile();
  let checked = 0;
  const errors = [];
  const threads = new Set();
  // Recover sends whose HTTP response was lost by their unique RFC Message-ID.
  for (const pending of q.all(
    "SELECT * FROM outreach_messages WHERE user_id=me() AND account=? AND status IN ('unknown','sending')",
    account
  )) {
    try {
      const found = await gmail(
        'messages?' +
          new URLSearchParams({
            q: 'in:sent rfc822msgid:' + pending.rfc_message_id,
            maxResults: '10',
          })
      );
      for (const message of found.messages || []) threads.add(message.threadId);
    } catch (error) {
      errors.push(error.message);
    }
  }
  for (const row of q.all(
    'SELECT DISTINCT gmail_thread_id FROM outreach_messages WHERE user_id=me() AND account=? AND gmail_thread_id IS NOT NULL',
    account
  ))
    threads.add(row.gmail_thread_id);
  // Import messages sent directly from Gmail to saved contacts as well as app-originated mail.
  for (const contact of q.all(
    'SELECT * FROM my_contacts WHERE email IS NOT NULL AND do_not_contact=0'
  )) {
    try {
      let pageToken;
      do {
        const params = new URLSearchParams({
          q: 'in:sent to:' + contact.email,
          maxResults: '100',
        });
        if (pageToken) params.set('pageToken', pageToken);
        const page = await gmail('messages?' + params);
        for (const message of page.messages || [])
          threads.add(message.threadId);
        pageToken = page.nextPageToken;
      } while (pageToken);
    } catch (error) {
      errors.push('Contact #' + contact.id + ': ' + error.message);
    }
  }
  for (const threadId of threads) {
    try {
      checked += saveThread(
        await gmail('threads/' + encodeURIComponent(threadId) + '?format=full'),
        account
      );
    } catch (error) {
      errors.push('Thread ' + threadId + ': ' + error.message);
    }
  }
  return { checked, errors };
}
// Every five minutes, each account with a connected mailbox is synced, one after another.
export function startMailboxSync() {
  return setInterval(async () => {
    const users = q.all("SELECT id,email FROM users");
    for (const user of users) {
      await asUser(user.id, async () => {
        if (connectionStatus().connected) await syncMailbox().catch(() => {});
      }, isAdminEmail(user.email)).catch(() => {});
    }
  }, 5 * 60000);
}

export function mailboxBusy() { return syncing.has(userId()); }

// Without Gmail connected, the user sends from their own mail app and records it here,
// so the tracker and follow-ups still work.
export function recordManualSend({ companyId, contactId, recipient, subject, body }) {
  validateMessage({ recipient, subject, body });
  const contact = q.get('SELECT * FROM my_contacts WHERE id=? AND company_id=?', contactId, companyId);
  if (!contact) throw new Error('Choose a contact at this company');
  const id = 'manual-' + crypto.randomUUID();
  tx(() => {
    q.run(`INSERT INTO outreach_messages(user_id,id,company_id,contact_id,account,recipient,subject,body,status,created_at,sent_at)
      VALUES(me(),?,?,?,'manual',?,?,?,'manual',?,?)`, id, companyId, contact.id, recipient, subject, body, nowIso(), nowIso());
    setOutreachStatus(companyId, 'contacted');
  });
  return q.get('SELECT * FROM outreach_messages WHERE id=?', id);
}
