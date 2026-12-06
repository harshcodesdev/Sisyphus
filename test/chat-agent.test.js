import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
process.env.OPENROUTER_API_KEY = 'test-key';
process.env.AGENT_USER_DAILY_LIMIT = '2';
process.env.AGENT_ADMIN_DAILY_LIMIT = '50';
const { db, q } = await import('../server/core/db.js');
const { getPreferences, updatePreferences, companyFits } = await import('../server/core/preferences.js');
const { withAccount } = await import('../server/core/context.js');
const { chatTurn, accountUsage } = await import('../server/ai/openrouter.js');
const { runAgent, getThread, clearThread, TOOLS } = await import('../server/agent/chat.js');
test.after(() => db.close());

const message = (msg) => Response.json({ choices: [{ message: msg }], usage: { cost: 0 } });
const call = (name, args, id = name + '-1') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

test('a missing company can be imported and its listed contact can receive a reviewed application', (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Preparing an application must not send email'));
  const add = TOOLS.find(({ name }) => name === 'add_startup').run;
  const prepare = TOOLS.find(({ name }) => name === 'prepare_application').run;
  const post = {
    name: 'Fortech Engineering', domain: 'fortecheng.com', city: 'Waterloo, ON',
    description: 'Engineering firm building software for building design workflows.',
    contactName: 'Chen Qiu', contactEmail: 'cqiu@fortecheng.com',
  };
  const { id, contact } = withAccount({ account: { id: 'applicant' } }, () => {
    const first = add(post).data;
    const repeated = add(post).data;
    assert.equal(first.created, true);
    assert.equal(repeated.created, false);
    assert.equal(repeated.id, first.id);
    assert.equal(repeated.contact.id, first.contact.id);
    return first;
  });
  const email = { companyId: id, contactId: contact.id, subject: 'HN: Full-Stack Software Developer', body: 'Hi Chen, here is my application.' };
  withAccount({ account: { id: 'another-applicant' } }, () => {
    assert.throws(() => prepare(email), /active contact/);
    assert.equal(add({ name: post.name, domain: post.domain }).data.id, id);
  });
  withAccount({ account: { id: 'applicant' } }, () => {
    const draft = prepare(email).view;
    assert.equal(draft.kind, 'application');
    assert.equal(draft.item.email, 'cqiu@fortecheng.com');
    assert.equal(draft.item.subject, email.subject);
  });
  const originalToken = process.env.GMAIL_ACCESS_TOKEN;
  process.env.GMAIL_ACCESS_TOKEN = 'fixture';
  try {
    const batch = withAccount({ account: { id: 'applicant' }, admin: true }, () => prepare(email).view.batch);
    assert.equal(batch.status, 'ready');
    assert.deepEqual(batch.items.map(({ contactId, email }) => [contactId, email]), [[contact.id, post.contactEmail]]);
  } finally {
    if (originalToken === undefined) delete process.env.GMAIL_ACCESS_TOKEN;
    else process.env.GMAIL_ACCESS_TOKEN = originalToken;
  }
  assert.equal(q.get('SELECT count(*) AS n FROM outreach_messages WHERE company_id=?', id).n, 0);
});

test('preferences keep only valid values and report what changed', () => {
  const { preferences, changes } = updatePreferences({ categories: ['data', 'nonsense'], payMin: 40, payMax: 12, noticeDays: 400, dailyFounders: 20, bogus: 1 });
  assert.deepEqual(preferences.categories, ['data']);
  assert.deepEqual([preferences.payMin, preferences.payMax], [12, 40]);
  assert.equal(preferences.noticeDays, 90);
  assert.equal(preferences.dailyFounders, 20);
  assert.equal(preferences.bogus, undefined);
  assert.ok(changes.some((c) => c.key === 'dailyFounders' && c.to === '20'));
  assert.equal(updatePreferences({ dailyFounders: 20 }).changes.length, 0);
});

test('company size and funding stage filter only on known facts', () => {
  const p = { ...getPreferences(), companySize: ['startup'], fundingStage: ['early'] };
  assert.equal(companyFits({ teamSize: 30, stage: 'Seed' }, p), true);
  assert.equal(companyFits({ teamSize: 600 }, p), false);
  assert.equal(companyFits({ stage: 'Series D' }, p), false);
  assert.equal(companyFits({}, p), true);
});

test('each account has its own daily AI allowance; admins get more', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => message({ content: 'hi' }));
  const user = { account: { id: 'user-1' }, admin: false };
  await withAccount(user, () => chatTurn({ messages: [{ role: 'user', content: 'a' }] }));
  await withAccount(user, () => chatTurn({ messages: [{ role: 'user', content: 'b' }] }));
  await assert.rejects(withAccount(user, () => chatTurn({ messages: [{ role: 'user', content: 'c' }] })), /used its 2 AI calls/);
  const admin = { account: { id: 'admin-1' }, admin: true };
  await withAccount(admin, () => chatTurn({ messages: [{ role: 'user', content: 'd' }] }));
  assert.deepEqual(withAccount(admin, () => accountUsage()), { calls: 1, limit: 50, left: 49, admin: true });
});

test('the agent streams tool calls, updates preferences and saves the thread', async (t) => {
  clearThread();
  const replies = [
    message({ content: '', tool_calls: [call('update_preferences', { dailyFounders: 25 })] }),
    message({ content: 'Done. You will see **25 founders** a day.' }),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const events = [];
  const admin = { account: { id: 'admin-2' }, admin: true };
  await withAccount(admin, () => runAgent('show me 25 founders daily', (e) => events.push(e)));
  const types = events.map((e) => e.type);
  assert.ok(types.includes('tool_start') && types.includes('tool_end') && types.includes('text'));
  assert.equal(events.find((e) => e.type === 'tool_end').view.kind, 'diff');
  assert.equal(withAccount(admin, () => getPreferences().dailyFounders), 25);
  // Another account keeps its own preferences and its own (empty) thread.
  assert.notEqual(withAccount({ account: { id: 'someone-else' } }, () => getPreferences().dailyFounders), 25);
  assert.equal(withAccount({ account: { id: 'someone-else' } }, () => getThread().transcript.length), 0);
  const thread = withAccount(admin, () => getThread());
  assert.equal(thread.transcript.at(-1).role, 'agent');
  assert.ok(thread.messages.some((m) => m.role === 'tool'));
});

test('a follow-up question ends the turn with clickable options', async (t) => {
  clearThread();
  t.mock.method(globalThis, 'fetch', async () => message({ content: '', tool_calls: [call('ask_user', { question: 'How many founders?', options: ['5', '10', '20'] })] }));
  const events = [];
  await withAccount({ account: { id: 'admin-3' }, admin: true }, () => runAgent('email some founders', (e) => events.push(e)));
  const ask = events.find((e) => e.type === 'ask');
  assert.deepEqual(ask.options, ['5', '10', '20']);
  assert.equal(events.filter((e) => e.type === 'text').length, 0);
  assert.equal(globalThis.fetch.mock.callCount(), 1);
});

test('the agent cannot send email: prepare_send only builds a batch for the user to approve', async (t) => {
  clearThread();
  const replies = [
    message({ content: '', tool_calls: [call('prepare_send', { ids: [1, 2] })] }),
    message({ content: 'Connect Gmail first.' }),
  ];
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (String(url).includes('openrouter')) return replies.shift();
    throw new Error('No network in tests');
  });
  const events = [];
  await withAccount({ account: { id: 'admin-4' }, admin: true }, () => runAgent('send to 2 founders', (e) => events.push(e)));
  const end = events.find((e) => e.type === 'tool_end');
  assert.equal(end.ok, false);
  assert.match(end.summary, /Gmail is not connected/);
  assert.equal(q.get('SELECT count(*) n FROM outreach_messages').n, 0);
});
