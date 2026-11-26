import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { db } = await import('../server/core/db.js');
const { coldReachable } = await import('../server/discovery/startups.js');
test.after(() => db.close());

const company = (name, evidence = {}, status = 'review') => ({ name, startup_status: status, startup_evidence: JSON.stringify(evidence) });

test('founder matches keep only teams a cold email can reach', () => {
  assert.equal(coldReachable(company('Ema', { stage: 'Series A' }, 'startup')).ok, true);
  assert.equal(coldReachable(company('Tiny YC team', { teamSize: 12 })).ok, true);
  assert.equal(coldReachable(company('Unknown stage')).ok, true);
  assert.equal(coldReachable(company('OpenAI', { stage: 'Late stage' })).ok, false);
  assert.equal(coldReachable(company('CRED', { stage: 'Series G' })).ok, false);
  assert.equal(coldReachable(company('Sigmoid', { stage: 'Growth' })).ok, false);
  assert.equal(coldReachable(company('Big YC alum', { teamSize: 900 })).ok, false);
  assert.equal(coldReachable(company('Razorpay')).ok, false, 'household names are left out even without a stage');
  assert.equal(coldReachable(company('Listed Co', { public: true })).ok, false);
  assert.equal(coldReachable(null).ok, false);
});
