import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
process.env.OPENROUTER_API_KEY = 'test-key';
process.env.AGENT_DAILY_CALL_LIMIT = '40';
const { db, q, setSetting } = await import('../server/core/db.js');
const { saveConfig } = await import('../server/core/config.js');
const { runTask, aiStatus } = await import('../server/ai/openrouter.js');
const { findMatches } = await import('../server/outreach/matching.js');
const { writeDrafts, saveDraft, draftFor } = await import('../server/outreach/drafts.js');
test.after(() => db.close());

test('opening the Founders dashboard reuses a stale shortlist without a model request', async (t) => {
  const { withAccount } = await import('../server/core/context.js');
  const id = Number(q.run("INSERT INTO companies(name,norm_name,startup_status) VALUES('Dashboard Fixture','dashboardfixture','review')").lastInsertRowid);
  t.mock.method(globalThis, 'fetch', () => assert.fail('Dashboard reads must not make a network request'));
  await withAccount({ account: { id: 'dashboard-user' } }, async () => {
    setSetting('shortlist', { matches: [{ id, reason: 'Saved reason' }], rules: -1, personalized: true });
    const result = await findMatches({ readOnly: true });
    assert.equal(result.matches[0].reason, 'Saved reason');
    assert.equal(result.personalized, true);
  });
  q.run('DELETE FROM companies WHERE id=?', id);
});

const reply = (content, extra = {}) => Response.json({ choices: [{ message: { content: JSON.stringify(content), ...extra } }], usage: { cost: 0.001 } });

test('identical tasks are paid for once, share one in-flight call and respect the budget', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    calls++;
    await new Promise((r) => setTimeout(r, 10));
    return reply({ value: JSON.parse(options.body).messages[1].content[0].text.length });
  });
  const task = (input) => ({ key: 'test:echo', system: 'Echo.', input, shape: { value: 1 }, validate: (v) => ({ value: v.value }) });
  const [a, b] = await Promise.all([runTask(task({ n: 1 })), runTask(task({ n: 1 }))]);
  assert.equal(a.value, b.value);
  assert.equal(calls, 1);
  assert.equal((await runTask(task({ n: 1 }))).cached, true);
  assert.equal(calls, 1);
  await runTask(task({ n: 2 }));
  assert.equal(calls, 2);
  assert.equal(aiStatus().calls, 2);
  assert.equal(aiStatus().cacheHits, 1);
  process.env.AGENT_DAILY_CALL_LIMIT = '2';
  await assert.rejects(runTask(task({ n: 3 })), /daily agent budget/);
  process.env.AGENT_DAILY_CALL_LIMIT = '40';
});

test('a tool loop runs requested tools and returns web citations', async (t) => {
  let turn = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    turn++;
    if (turn === 1) {
      assert.equal(body.plugins[0].id, 'web');
      return Response.json({ choices: [{ message: { content: '', tool_calls: [{ id: 'c1', function: { name: 'lookup', arguments: '{"q":"x"}' } }],
        annotations: [{ url_citation: { url: 'https://example.com/a?utm_source=openai', title: 'A' } }] } }] });
    }
    assert.equal(body.messages.at(-1).role, 'tool');
    assert.equal(body.tool_choice, 'none');
    return reply({ answer: JSON.parse(body.messages.at(-1).content).found });
  });
  const result = await runTask({ key: 'test:tools', system: 'Use tools.', input: {}, shape: { answer: 'x' }, web: { maxResults: 2 }, maxSteps: 2,
    tools: [{ name: 'lookup', description: 'Look up', parameters: { type: 'object', properties: {} }, run: async () => ({ found: 'yes' }) }],
    validate: (v) => ({ answer: v.answer }) });
  assert.equal(result.answer, 'yes');
  assert.deepEqual(result.citations.map((c) => c.url), ['https://example.com/a']);
});

test('matches rank only companies with fitting openings, persist, and drafts are written once', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls++;
    const input = JSON.parse(JSON.parse(options.body).messages[1].content[0].text);
    if (input.companies) return reply({ matches: [{ id: 9999, reason: 'Unknown' }, { id: 1, reason: 'Your API work fits.', details: 'Lead with it.' }] });
    return reply({ emails: [{ id: 1, subject: 'Backend intern role', body: 'Hi Jane,\n\nSaw the backend intern opening at Acme. Is reconciliation for payouts still done by hand on your side?\n\nI built a payments API in Node that settles test transfers in under a second and handles retries without double charging, used by two student projects.\n\nCode is here: https://github.com/example/payments-api\n\nOpen to a 15 minute chat this week?\n\nAsha' }] });
  });
  saveConfig({ candidate: { name: 'Asha Rao', targetRoles: ['Software & AI'], experience: 'Student or new grad', skills: ['Node'] } });
  setSetting('candidate_knowledge', { inputKey: 'k1', brief: { summary: 'Builds APIs.', skills: [{ name: 'Node' }] }, sources: [] });
  q.run("INSERT INTO companies(id,name,norm_name,domain,description,startup_status) VALUES(1,'Example','example','example.com','Payments APIs','startup')");
  q.run("INSERT INTO companies(id,name,norm_name,description,startup_status) VALUES(2,'Bigco','bigco','Ads','excluded')");
  const now = new Date().toISOString();
  q.run("INSERT INTO jobs(url_hash,url,title,employer,description,source_id,published_at,first_seen_at,last_seen_at) VALUES('a','https://example.com/j','Backend Engineering Intern','Example','Node APIs','s',?,?,?)", now, now, now);
  q.run("INSERT INTO jobs(url_hash,url,title,employer,source_id,published_at,first_seen_at,last_seen_at) VALUES('b','https://bigco.com/j','Backend Intern','Bigco','s',?,?,?)", now, now, now);
  q.run("INSERT INTO contacts(id,company_id,name,norm_name,role,email,source) VALUES(1,1,'Jane Doe','janedoe','Founder','jane@example.com','manual')");

  const first = await findMatches();
  assert.deepEqual(first.matches.map((m) => m.id), [1]);
  assert.equal(first.matches[0].opening.title, 'Backend Engineering Intern');
  assert.equal(calls, 1);
  // New openings arriving later do not trigger another ranking call.
  q.run("INSERT INTO jobs(url_hash,url,title,employer,source_id,published_at,first_seen_at,last_seen_at) VALUES('c','https://example.com/k','SDE 1','Example','s',?,?,?)", now, now, now);
  await findMatches();
  assert.equal(calls, 1);

  await writeDrafts([1]);
  await writeDrafts([1]);
  assert.equal(calls, 2);
  assert.equal(draftFor(1).subject, 'Backend intern role');
  saveDraft(1, { subject: 'My subject', body: 'My own words for Jane.' });
  await writeDrafts([1]);
  assert.equal(draftFor(1).subject, 'My subject');
  assert.equal(draftFor(1).edited, true);
  assert.equal(calls, 2);
});
