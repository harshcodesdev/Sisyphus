import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
process.env.GMAIL_ACCESS_TOKEN = 'test-access-token';
const { db, q, J, userCompany } = await import('../server/core/db.js');
const { setupWorkspace } = await import('../server/setup.js');
const { saveStartup } = await import('../server/discovery/startups.js');
const { processDiscovery } = await import('../server/discovery/news.js');
const { sendMessage, syncMailbox } = await import('../server/outreach/mailbox.js');
const { validateMessage } = await import('../server/outreach/gmail.js');
const { ingest } = await import('../server/discovery/scheduler.js');
test.after(() => db.close());
const source = {
  id: 'fixture',
  name: 'Published source',
  kind: 'rss',
  scope: 'companies',
};
const item = {
  title: 'Example startup',
  url: 'https://example.com/funding',
  summary: 'Example makes developer tools.',
  published_at: null,
};
let companyId;
let contactId;

test('startup migration excludes NVIDIA, preserves legacy outreach and jobs, and is repeatable', async () => {
  const row = q.run(
    "INSERT INTO companies(name,norm_name,size,email_draft,notes) VALUES('NVIDIA','nvidia','unknown','Old generated text','Keep my research')"
  );
  const id = Number(row.lastInsertRowid);
  q.run(
    "INSERT INTO raw_items(source_id,url,url_hash,title,meta) VALUES('old-ats','https://example.com/jobs/legacy','legacy','Backend Engineer',?)",
    JSON.stringify({ job: { company: 'NVIDIA', location: 'Bengaluru' } })
  );
  q.run(
    "INSERT INTO outreach_log(company_id,status,subject,body,recipient_email) VALUES(?,'sent','Old subject','Old body','someone@example.com')",
    id
  );
  await setupWorkspace();
  assert.equal(
    q.get('SELECT startup_status FROM companies WHERE id=?', id).startup_status,
    'excluded'
  );
  assert.equal(
    q.get('SELECT notes FROM companies WHERE id=?', id).notes,
    'Keep my research'
  );
  assert.equal(q.get('SELECT count(*) n FROM jobs').n, 1);
  assert.equal(q.get('SELECT count(*) n FROM outreach_log').n, 1);
  await setupWorkspace();
  assert.equal(q.get('SELECT count(*) n FROM jobs').n, 1);
  await processDiscovery();
  assert.ok(
    q.get("SELECT count(*) n FROM companies WHERE startup_status='startup'").n >
      0
  );
  assert.equal(
    q.get(
      "SELECT count(*) n FROM companies WHERE name='NVIDIA' AND startup_status='startup'"
    ).n,
    0
  );
});

test('qualification uses recorded facts and unknown companies require review', () => {
  companyId = saveStartup(
    {
      name: 'Example',
      website: 'https://example.com',
      stage: 'Seed',
      team_size: 18,
    },
    item,
    source
  );
  assert.equal(
    q.get('SELECT startup_status FROM companies WHERE id=?', companyId)
      .startup_status,
    'startup'
  );
  saveStartup(
    { name: 'Example', website: 'https://example.com' },
    { ...item, url: 'https://example.com/news' },
    source
  );
  assert.equal(
    J(
      q.get('SELECT startup_evidence FROM companies WHERE id=?', companyId)
        .startup_evidence,
      {}
    ).teamSize,
    18
  );
  const unknown = saveStartup(
    { name: 'Unverified Startup' },
    { ...item, url: 'https://example.net/news' },
    source
  );
  assert.equal(
    q.get('SELECT startup_status FROM companies WHERE id=?', unknown)
      .startup_status,
    'review'
  );
  const large = saveStartup(
    { name: 'Large Employer', stage: 'Series D' },
    item,
    source
  );
  assert.equal(
    q.get('SELECT startup_status FROM companies WHERE id=?', large)
      .startup_status,
    'review'
  );
  const contact = q.run(
    "INSERT INTO contacts(company_id,name,norm_name,role,email,source) VALUES(?,'A Founder','afounder','Founder','founder@example.com','manual')",
    companyId
  );
  contactId = Number(contact.lastInsertRowid);
});

test('job ingestion never creates company signals or outreach targets', () => {
  const before = q.get('SELECT count(*) n FROM companies').n;
  const signals = q.get('SELECT count(*) n FROM events').n;
  const job = {
    title: 'Junior Backend Engineer',
    url: 'https://nvidia.com/job/test',
    meta: { job: { company: 'NVIDIA', location: 'Bengaluru' } },
  };
  assert.equal(ingest({ id: 'jobs', kind: 'ashby', scope: 'jobs' }, [job]), 1);
  assert.equal(ingest({ id: 'jobs', kind: 'ashby', scope: 'jobs' }, [job]), 0);
  assert.equal(q.get('SELECT count(*) n FROM companies').n, before);
  assert.equal(q.get('SELECT count(*) n FROM events').n, signals);
});

test('Gmail sending validates recipients, preserves UTF-8 and is idempotent under concurrent requests', async (t) => {
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.authorization, 'Bearer test-access-token');
    if (url.endsWith('/profile'))
      return Response.json({ emailAddress: 'owner@gmail.com' });
    assert.ok(url.endsWith('/messages/send'));
    sends++;
    const raw = Buffer.from(
      JSON.parse(options.body).raw,
      'base64url'
    ).toString();
    assert.match(raw, /To: founder@example.com/);
    const mimeBody = raw.split('\r\n\r\n')[1];
    assert.equal(
      Buffer.from(mimeBody, 'base64').toString(),
      'Hello — about your developer tools'
    );
    return Response.json({ id: 'sent-1', threadId: 'thread-1' });
  });
  const input = {
    companyId,
    contactId,
    recipient: 'founder@example.com',
    subject: 'A specific project',
    body: 'Hello — about your developer tools',
    requestId: 'request-id-sending-123456',
  };
  const result = await Promise.all([sendMessage(input), sendMessage(input)]);
  assert.equal(sends, 1);
  assert.ok(result.some((row) => row.status === 'sent'));
  assert.equal((await sendMessage(input)).status, 'sent');
  assert.equal(sends, 1);
  await assert.rejects(
    sendMessage({ ...input, body: 'Changed' }),
    /different message/
  );
  assert.throws(
    () =>
      validateMessage({
        ...input,
        recipient: 'one@example.com, other@example.com',
      }),
    /one valid/
  );
  assert.throws(
    () =>
      validateMessage({
        ...input,
        subject: 'Subject\r\nBcc: third@example.com',
      }),
    /subject/
  );
  const nvidia = q.get("SELECT id FROM companies WHERE name='NVIDIA'");
  await assert.rejects(
    sendMessage({
      ...input,
      companyId: nvidia.id,
      requestId: 'nvidia-request-123456',
    }),
    /excluded from outreach/
  );
});

test('lost Gmail send responses remain unconfirmed and are never sent twice', async (t) => {
  let sends = 0;
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/profile'))
      return Response.json({ emailAddress: 'owner@gmail.com' });
    sends++;
    throw new Error('Response lost');
  });
  const input = {
    recipient: 'test@example.com',
    subject: 'Test',
    body: 'Test body',
    requestId: 'ambiguous-request-123456',
  };
  assert.equal((await sendMessage(input)).status, 'unknown');
  assert.equal((await sendMessage(input)).status, 'unknown');
  assert.equal(sends, 1);
});

test('mailbox sync records replies and imports sent messages without duplication', async (t) => {
  const headers = (from, to) => [
    { name: 'From', value: from },
    { name: 'To', value: to },
    { name: 'Subject', value: 'A specific project' },
  ];
  const payload = (from, to, body) => ({
    mimeType: 'text/plain',
    headers: headers(from, to),
    body: { data: Buffer.from(body).toString('base64url') },
  });
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/profile'))
      return Response.json({ emailAddress: 'owner@gmail.com' });
    if (url.includes('/messages?'))
      return Response.json({
        messages: [{ id: 'sent-1', threadId: 'thread-1' }],
      });
    assert.ok(url.includes('/threads/thread-1'));
    return Response.json({
      id: 'thread-1',
      messages: [
        {
          id: 'sent-1',
          labelIds: ['SENT'],
          internalDate: String(Date.now() - 50000),
          payload: payload(
            'owner@gmail.com',
            'founder@example.com',
            'Original'
          ),
        },
        {
          id: 'reply-1',
          labelIds: ['INBOX'],
          internalDate: String(Date.now()),
          payload: payload(
            'A Founder <founder@example.com>',
            'owner@gmail.com',
            'Let’s talk'
          ),
        },
      ],
    });
  });
  await syncMailbox();
  await syncMailbox();
  assert.equal(
    q.get(
      "SELECT count(*) n FROM outreach_messages WHERE gmail_thread_id='thread-1'"
    ).n,
    2
  );
  assert.equal(
    userCompany(companyId).outreach_status,
    'replied'
  );
  assert.equal(
    q.get("SELECT body FROM outreach_messages WHERE gmail_message_id='reply-1'")
      .body,
    'Let’s talk'
  );
});
