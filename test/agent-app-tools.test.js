import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { db, q } = await import('../server/core/db.js');
const { withAccount } = await import('../server/core/context.js');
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

test('pasted job cards deduplicate, move through stages and stay private', () => {
  const post = { title: 'Full-Stack Software Developer', employer: 'Fortech Engineering', location: 'Remote, Canada' };
  const id = withAccount({ account: { id: 'alice' } }, () => {
    const saved = tool('save_pasted_job').run(post).data;
    tool('move_tracker').run({ kind: 'jobs', id: saved.id, stage: 'Applied' });
    assert.equal(tool('save_pasted_job').run({ ...post, url: 'https://example.com/role' }).data.id, saved.id);
    const cards = tool('get_tracker').run({ kind: 'jobs' }).data.cards;
    assert.equal(cards.length, 1);
    assert.equal(cards[0].stage, 'Applied');
    return saved.id;
  });
  withAccount({ account: { id: 'bob' } }, () => {
    assert.equal(tool('get_tracker').run({ kind: 'jobs' }).data.cards.length, 0);
    assert.throws(() => tool('move_tracker').run({ kind: 'jobs', id, stage: 'Closed' }), /Job not found/);
  });
});

test('outreach tools track and move Email and LinkedIn DM independently', () => {
  const companyId = Number(q.run("INSERT INTO companies(name,norm_name) VALUES('Channel Fixture','channelfixture')").lastInsertRowid);
  const id = Number(q.run("INSERT INTO contacts(company_id,name,norm_name,source) VALUES(?,'Chen','chen','fixture')", companyId).lastInsertRowid);
  for (const channel of ['Email', 'LinkedIn DM']) tool('track_contact').run({ contactId: id, channel });
  assert.throws(() => tool('move_tracker').run({ kind: 'outreach', id, stage: 'Contacted' }), /Choose Email or LinkedIn DM/);
  tool('move_tracker').run({ kind: 'outreach', id, stage: 'Contacted', channel: 'LinkedIn DM' });
  const cards = tool('get_tracker').run({ kind: 'outreach' }).data.cards;
  assert.equal(cards.find((card) => card.channel === 'LinkedIn DM').stage, 'Contacted');
  assert.equal(cards.find((card) => card.channel === 'Email').stage, 'To contact');
});

test('contact edits and notes stay private and manual mail can be safely recorded twice', () => {
  const companyId = Number(q.run("INSERT INTO companies(name,norm_name) VALUES('Mail Fixture','mailfixture')").lastInsertRowid);
  const contactId = Number(q.run("INSERT INTO contacts(company_id,name,norm_name,email,source) VALUES(?,'Chen','chen','before@example.com','fixture')", companyId).lastInsertRowid);
  withAccount({ account: { id: 'alice' } }, () => {
    tool('update_contact').run({ contactId, email: 'corrected@example.com', doNotContact: true });
    tool('save_company_notes').run({ companyId, notes: 'My private note' });
    const result = tool('get_company').run({ companyId }).data;
    assert.equal(result.contacts[0].do_not_contact, 1);
    assert.equal(result.notes, 'My private note');
    const mail = { companyId, contactId, recipient: 'corrected@example.com', subject: 'Hello', body: 'Already sent.' };
    assert.equal(tool('record_manual_email').run(mail).summary, 'Email recorded');
    assert.equal(tool('record_manual_email').run(mail).summary, 'Email already recorded');
  });
  withAccount({ account: { id: 'bob' } }, () => {
    const result = tool('get_company').run({ companyId }).data;
    assert.equal(result.contacts[0].email, 'before@example.com');
    assert.equal(result.contacts[0].do_not_contact, 0);
    assert.equal(result.notes, '');
  });
});
