import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_PATH = ':memory:';
process.env.GMAIL_ACCESS_TOKEN = 'review-fixture';
delete process.env.OPENROUTER_API_KEY;
const { db, q } = await import('../server/core/db.js');
const { withAccount } = await import('../server/core/context.js');
const { readBoard, saveContact } = await import('../server/outreach/board.js');
const { mailReviewReminder } = await import('../server/agent/mail-review.js');
const { runAgent } = await import('../server/agent/chat.js');
test.after(() => db.close());

test('review mail refreshes tracker stages, follow-ups and the reminder without sending', async (t) => {
  const email = 'owner@example.com';
  const day = 86400000;
  const old = new Date(Date.now() - 4 * day).toISOString();
  const recent = Date.now() - day;
  q.run("INSERT INTO companies(id,name,norm_name) VALUES(1,'Review Fixture','reviewfixture')");
  q.run("INSERT INTO contacts(id,company_id,name,norm_name,email,source) VALUES(1,1,'Waiting','waiting','waiting@example.com','fixture'),(2,1,'Replied','replied','replied@example.com','fixture')");
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.method, 'GET');
    if (url.endsWith('/profile')) return Response.json({ emailAddress: email });
    if (url.includes('/messages?')) return Response.json({});
    if (url.includes('/threads/waiting-thread')) return Response.json({ id: 'waiting-thread', messages: [] });
    assert.match(url, /\/threads\/reply-thread/);
    return Response.json({ id: 'reply-thread', messages: [{
      id: 'gmail-reply', labelIds: ['INBOX'], internalDate: String(recent),
      payload: { headers: [{ name: 'From', value: 'replied@example.com' }] },
    }] });
  });
  await withAccount({ account: { id: 'review-owner' }, admin: true }, async () => {
    for (const [id, contact, thread] of [['waiting', 1, 'waiting-thread'], ['replied', 2, 'reply-thread']]) {
      q.run(`INSERT INTO outreach_messages(id,user_id,company_id,contact_id,account,recipient,subject,body,status,gmail_thread_id,created_at,sent_at)
        VALUES(?,me(),1,?,?,?,'Intro','Hello','sent',?,?,?)`, id, contact, email, id + '@example.com', thread, old, old);
    }
    saveContact(1, 'LinkedIn DM');
    const now = Date.now();
    assert.equal(mailReviewReminder(now).due, false);
    assert.equal(mailReviewReminder(now + day).due, true);
    const events = [];
    await runAgent('Review mail', (event) => events.push(event));
    assert.equal(events.find((event) => event.type === 'error')?.message, undefined);
    const review = events.find((event) => event.view?.kind === 'mail_review').view;
    assert.deepEqual([review.replies, review.followupsDue, review.movedToFollowUp], [1, 1, 1]);
    const cards = readBoard('outreach').cards;
    assert.equal(cards.find((c) => c.id === 1 && c.channel === 'Email').stage, 'Follow up');
    assert.equal(cards.find((c) => c.id === 1 && c.channel === 'LinkedIn DM').stage, 'To contact');
    assert.equal(cards.find((c) => c.id === 2).stage, 'Replied');
    assert.equal(mailReviewReminder().due, false);
  });
});
