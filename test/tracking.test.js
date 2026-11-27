import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH=':memory:';
const {q,db}=await import('../server/core/db.js');
const {saveJob,saveContact,moveCard,readBoard}=await import('../server/outreach/board.js');
test.after(()=>db.close());

test('application stages survive re-saving the same opening',()=>{
  q.run("INSERT INTO jobs(source_id,id,title,url_hash,url,first_seen_at,last_seen_at) VALUES('fixture',1,'Engineer','j1','https://example.org/jobs/1','2026-01-01','2026-01-01')");
  saveJob(1);
  moveCard('jobs',1,{stage:'Interview'});
  saveJob(1);
  assert.deepEqual(readBoard('jobs').cards.map(c=>c.stage),['Interview']);
  assert.throws(()=>moveCard('jobs',1,{stage:'Replied'}));
});
test('historical and new mail feed email tracking independently of manual DMs',()=>{
  q.run("INSERT INTO companies(id,name,norm_name) VALUES(1,'Example','example')");
  q.run("INSERT INTO contacts(id,company_id,name,norm_name,source) VALUES(1,1,'Jane','jane','manual')");
  q.run("INSERT INTO outreach_messages(id,contact_id,account,recipient,subject,body,status,created_at) VALUES('out',1,'me','to','Hello','Hello','sent','2020-01-01')");
  saveContact(1,'Email');
  saveContact(1,'LinkedIn DM');
  moveCard('outreach',1,{channel:'LinkedIn DM',stage:'Follow up'});
  assert.equal(readBoard('outreach').cards.find(c=>c.channel==='Email').stage,'Contacted');
  q.run("INSERT INTO outreach_messages(id,contact_id,account,recipient,subject,body,status,direction,created_at) VALUES('in',1,'me','to','Re','Thanks','received','inbound','2020-01-02')");
  const board=readBoard('outreach');
  assert.equal(board.cards.find(c=>c.channel==='Email').stage,'Replied');
  assert.equal(board.cards.find(c=>c.channel==='LinkedIn DM').stage,'Follow up');
  moveCard('outreach',1,{channel:'Email',stage:'Closed'});
  saveContact(1,'Email');
  assert.equal(readBoard('outreach').cards.find(c=>c.channel==='Email').stage,'Closed');
});
