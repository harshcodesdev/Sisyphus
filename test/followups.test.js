import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
process.env.OPENROUTER_API_KEY = 'test-key';
process.env.GMAIL_ACCESS_TOKEN = 'test-access-token';
const { q, db } = await import('../server/core/db.js');
const { followupThreads, dueFollowups, writeFollowups, saveFollowup, stopFollowups, sendFollowup } = await import('../server/outreach/followups.js');
const { emailProblem, EMAIL_LIMITS, tidy } = await import('../server/outreach/prompts.js');
test.after(() => db.close());

const DAY = 86400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const reply = (content) => Response.json({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { cost: 0.001 } });
const FOLLOWUP = 'Hi Jane,\n\nOne more thing I did not mention: I also shipped a webhook retry queue that cut failed deliveries by 40 percent for a student fintech project. Felt relevant to your payouts work. Happy to share the write-up if useful.\n\nAsha';

q.run("INSERT INTO companies(id,name,norm_name,domain,description,startup_status) VALUES(1,'Acme','acme','acme.example','Payouts API','startup'),(2,'Beta','beta','beta.example','Ledger','startup')");
q.run("INSERT INTO contacts(id,company_id,name,norm_name,role,email,source) VALUES(1,1,'Jane Doe','janedoe','Founder','jane@acme.example','manual'),(2,2,'Raj Rao','rajrao','CTO','raj@beta.example','manual')");
// Jane: emailed through Gmail 4 days ago, no reply. Raj: emailed 1 day ago, so not due yet.
q.run(`INSERT INTO outreach_messages(id,company_id,contact_id,account,recipient,subject,body,status,gmail_message_id,gmail_thread_id,rfc_message_id,created_at,sent_at)
  VALUES('m1',1,1,'me@example.com','jane@acme.example','payouts backend?','First email','sent','g1','thread-1','<first@example.com>',?,?)`, ago(4), ago(4));
q.run(`INSERT INTO outreach_messages(id,company_id,contact_id,account,recipient,subject,body,status,created_at,sent_at)
  VALUES('m2',2,2,'manual','raj@beta.example','ledger idea','First email','manual',?,?)`, ago(1), ago(1));

test('follow-ups are due 3 days after the first email and keep the thread subject', () => {
  const threads = followupThreads();
  assert.equal(threads.length, 2);
  const [jane] = dueFollowups();
  assert.equal(dueFollowups().length, 1);
  assert.equal(jane.contact.name, 'Jane Doe');
  assert.equal(jane.step, 1);
  assert.equal(jane.subject, 'Re: payouts backend?');
  assert.equal(jane.threadId, 'thread-1');
  assert.equal(threads.find((t) => t.contactId === 2).due, false);
});

test('due follow-ups are written once in one call, and edits are kept', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return reply({ followups: [{ key: '1-1', body: FOLLOWUP }] }); });
  const [jane] = await writeFollowups();
  assert.equal(calls, 1);
  assert.match(jane.draft.body, /webhook retry queue/);
  await writeFollowups();
  assert.equal(calls, 1);
  saveFollowup(1, 1, { body: 'My own follow-up for Jane.' });
  assert.equal(dueFollowups()[0].draft.body, 'My own follow-up for Jane.');
});

test('a Gmail follow-up replies in the original thread, then the next one waits 5 days', async (t) => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/profile')) return Response.json({ emailAddress: 'me@example.com' });
    sent = JSON.parse(options.body);
    return Response.json({ id: 'g2', threadId: 'thread-1' });
  });
  const result = await sendFollowup(1, 1, { requestId: 'followup-request-0001' });
  assert.equal(result.status, 'sent');
  assert.equal(sent.threadId, 'thread-1');
  const raw = Buffer.from(sent.raw, 'base64url').toString();
  assert.match(raw, /In-Reply-To: <first@example.com>/);
  assert.match(raw, /References: <first@example.com>/);
  const next = followupThreads().find((x) => x.contactId === 1);
  assert.equal(next.step, 2);
  assert.equal(next.due, false);
});

test('a reply or a stop ends the sequence', () => {
  q.run(`INSERT INTO outreach_messages(id,company_id,contact_id,account,recipient,subject,body,direction,status,created_at,sent_at)
    VALUES('r1',1,1,'me@example.com','me@example.com','Re: payouts backend?','Sounds good','inbound','received',?,?)`, ago(0), ago(0));
  assert.equal(followupThreads().some((x) => x.contactId === 1), false);
  stopFollowups(2, 2);
  assert.equal(followupThreads().length, 0);
});

test('the email checks reject generic phrases and fix dashes', () => {
  assert.match(emailProblem('Hi, hope you are doing well. ' + 'word '.repeat(60), EMAIL_LIMITS), /hope you are doing well/);
  assert.match(emailProblem('word '.repeat(200), EMAIL_LIMITS), /too long/);
  assert.equal(tidy('Built it — fast'), 'Built it, fast');
});
