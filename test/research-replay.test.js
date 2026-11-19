import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
process.env.OPENROUTER_API_KEY = 'test-key';
const { db, q, getSetting } = await import('../server/core/db.js');
const { saveConfig, getConfig } = await import('../server/core/config.js');
const { bus } = await import('../server/core/bus.js');
const { startResearch, researchState, inputKey } = await import('../server/research/index.js');
test.after(() => db.close());

const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await new Promise((r) => setTimeout(r, 5)); };

test('the same inputs replay the saved run without network or model calls', async (t) => {
  saveConfig({ candidate: { name: 'Asha Rao', githubUrl: 'https://github.com/example' } });
  const step = (state) => [{ id: 'search', label: 'Searching the web for you', state }];
  const knowledge = { brief: { summary: 'Builds payment APIs.' }, pages: [{ url: 'https://example.com', title: 'Example' }] };
  q.run("INSERT INTO ai_cache(key,hash,result,model,created_at) VALUES('research:run:default',?,?,'recording',?)", inputKey(getConfig().candidate),
    JSON.stringify({ timeline: [{ t: 0, steps: step('running'), pages: [] }, { t: 900, steps: step('done'), pages: knowledge.pages }], knowledge }), new Date().toISOString());
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('no network expected'); });
  const events = [];
  const listen = (state) => events.push(state);
  bus.on('research', listen);
  t.after(() => bus.off('research', listen));

  startResearch();
  await until(() => !researchState().running);
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.equal(researchState().error, null);
  assert.equal(researchState().summary, 'Builds payment APIs.');
  assert.equal(researchState().timeline, undefined);
  assert.ok(events.some((e) => e.steps[0].state === 'running') && events.some((e) => e.pages.length === 1), 'progress is replayed step by step');
  assert.equal(getSetting('candidate_knowledge').brief.summary, 'Builds payment APIs.');
});
