import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { db } = await import('../server/core/db.js');
const { APP_TOOLS } = await import('../server/agent/app-tools.js');
test.after(() => db.close());
const tool = (name) => APP_TOOLS.find((t) => t.name === name);

test('app tools read every part of an empty workspace without failing', async () => {
  const overview = await tool('app_overview').run({});
  assert.equal(overview.ok, true);
  assert.equal(overview.view.kind, 'stats');
  const board = await tool('get_tracker').run({ kind: 'outreach' });
  assert.deepEqual(board.data.counts.map((c) => c.stage), ['To contact', 'Contacted', 'Follow up', 'Replied', 'Closed']);
  assert.equal((await tool('get_followups').run({})).ok, true);
  assert.equal((await tool('get_replies').run({})).ok, true);
  assert.equal((await tool('list_sources').run({})).ok, true);
  assert.equal((await tool('toggle_source').run({ id: 'nope', enabled: false })).ok, false);
  assert.equal((await tool('save_job').run({ ids: [999] })).ok, false);
  assert.throws(() => tool('move_tracker').run({ kind: 'jobs', id: 1, stage: 'Nowhere' }), /valid stage/);
});
