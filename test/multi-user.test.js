import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
const { db, q, getSetting, setSetting, userCompany, setCompanyNotes, setContactOverride, assignLegacyData } = await import('../server/core/db.js');
const { withAccount } = await import('../server/core/context.js');
const { saveDraft, draftFor } = await import('../server/outreach/drafts.js');
const { readBoard, moveCard, saveJob } = await import('../server/outreach/board.js');
const { getPreferences, updatePreferences } = await import('../server/core/preferences.js');
const { eraseWorkspace } = await import('../server/auth/account.js');
test.after(() => db.close());

const as = (id, fn) => withAccount({ account: { id } }, fn);
const company = Number(q.run("INSERT INTO companies(name,norm_name,domain) VALUES('Acme','acme','acme.dev')").lastInsertRowid);
const founder = Number(q.run("INSERT INTO contacts(company_id,name,norm_name,role,email,source) VALUES(?,'Asha','asha','Founder','asha@acme.dev','discovery')", company).lastInsertRowid);
const job = Number(q.run("INSERT INTO jobs(title,url,url_hash,employer,source_id,first_seen_at,last_seen_at) VALUES('Engineer','https://acme.dev/jobs/1','h1','Acme','fixture',datetime('now'),datetime('now'))").lastInsertRowid);

test('single-user data moves to the first account once', () => {
  setSetting('preferences', { dailyFounders: 7 });
  q.run("INSERT INTO users(id,google_sub,email,name,created_at) VALUES('alice','guest:alice','','',1)");
  assignLegacyData();
  assert.equal(as('alice', () => getPreferences().dailyFounders), 7);
  assert.notEqual(as('bob', () => getPreferences().dailyFounders), 7);
  assert.equal(q.get("SELECT count(*) n FROM settings WHERE key='preferences' OR key='user:default:preferences'").n, 0);
});

test('settings, drafts, notes and trackers are private to each account', () => {
  as('alice', () => {
    updatePreferences({ dailyFounders: 30 });
    saveDraft(company, { subject: 'Hello', body: 'Alice writes.' });
    setCompanyNotes(company, 'Alice notes');
    saveJob(job);
    moveCard('outreach', founder, { stage: 'Contacted' });
    setSetting('claimed_companies', [company]);
  });
  as('bob', () => {
    assert.notEqual(getPreferences().dailyFounders, 30);
    assert.equal(draftFor(company), null);
    assert.equal(userCompany(company).notes, '');
    assert.equal(readBoard('jobs').cards.length, 0);
    assert.equal(readBoard('outreach').cards.length, 0);
    assert.deepEqual(getSetting('claimed_companies', []), []);
    saveDraft(company, { subject: 'Hi', body: 'Bob writes.' });
  });
  as('alice', () => {
    assert.equal(draftFor(company).body, 'Alice writes.');
    assert.equal(readBoard('jobs').cards.length, 1);
    assert.equal(readBoard('outreach').cards[0].stage, 'Contacted');
  });
});

test('shared founders take per-account corrections and opt-outs', () => {
  as('alice', () => setContactOverride(founder, { email: 'asha@personal.dev', doNotContact: true }));
  const seen = (id) => as(id, () => q.get('SELECT email,do_not_contact FROM my_contacts WHERE id=?', founder));
  assert.deepEqual({ ...seen('alice') }, { email: 'asha@personal.dev', do_not_contact: 1 });
  assert.deepEqual({ ...seen('bob') }, { email: 'asha@acme.dev', do_not_contact: 0 });
});

test('people one account adds are invisible to others', () => {
  as('alice', () => q.run("INSERT INTO contacts(company_id,name,norm_name,source,owner_id) VALUES(?,'Ravi','ravi#alice','manual',me())", company));
  assert.equal(as('alice', () => q.all('SELECT id FROM my_contacts WHERE company_id=?', company).length), 2);
  assert.equal(as('bob', () => q.all('SELECT id FROM my_contacts WHERE company_id=?', company).length), 1);
});

test('sent mail belongs to the account that sent it', () => {
  as('alice', () => q.run(`INSERT INTO outreach_messages(id,user_id,company_id,contact_id,account,recipient,subject,body,status,created_at)
    VALUES('m1',me(),?,?,'a','asha@acme.dev','s','b','sent',datetime('now'))`, company, founder));
  assert.equal(as('alice', () => q.get('SELECT count(*) n FROM outreach_messages WHERE user_id=me()').n), 1);
  assert.equal(as('bob', () => q.get('SELECT count(*) n FROM outreach_messages WHERE user_id=me()').n), 0);
});

test('deleting an account erases only that workspace and keeps shared data', () => {
  q.run("INSERT INTO users(id,google_sub,email,name,created_at) VALUES('bob','guest:bob','','',2)");
  eraseWorkspace('alice');
  assert.equal(q.get("SELECT count(*) n FROM users WHERE id='alice'").n, 0);
  assert.equal(q.get("SELECT count(*) n FROM settings WHERE key GLOB 'user:alice:*'").n, 0);
  assert.equal(q.get("SELECT count(*) n FROM outreach_messages").n, 0);
  assert.equal(q.get("SELECT count(*) n FROM contacts WHERE owner_id='alice'").n, 0);
  assert.equal(as('bob', () => draftFor(company).body), 'Bob writes.');
  assert.ok(q.get('SELECT id FROM contacts WHERE id=?', founder), 'discovered founders stay');
  assert.ok(q.get('SELECT id FROM jobs WHERE id=?', job), 'scraped jobs stay');
});
