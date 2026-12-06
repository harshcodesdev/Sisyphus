import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_PATH = ':memory:';
delete process.env.ADMIN_EMAILS;
const { db, q } = await import('../server/core/db.js');
const { isAdmin, admin } = await import('../server/api/admin.js');
const express = (await import('express')).default;
test.after(() => db.close());

test('only the admin Google account can list startups', async () => {
  assert.equal(isAdmin({ google_sub: 'g-1', email: 'HarshCodes.Dev@gmail.com' }), true);
  assert.equal(isAdmin({ google_sub: 'g-2', email: 'someone@example.com' }), false);
  assert.equal(isAdmin({ google_sub: 'local', email: 'harshcodes.dev@gmail.com' }), false, 'a guest has no verified email');

  q.run("INSERT INTO companies(name,norm_name,domain,city,startup_status) VALUES('Acme Pay','acme pay','acme.dev','Bengaluru','review'),('=Evil','=evil',NULL,NULL,NULL)");
  const app = express();
  let account = null;
  app.use((req, res, next) => { req.account = account; next(); });
  app.use(admin);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    account = { google_sub: 'g-2', email: 'someone@example.com' };
    assert.equal((await fetch(base + '/admin/startups')).status, 403);
    account = { google_sub: 'g-1', email: 'harshcodes.dev@gmail.com' };
    const all = await (await fetch(base + '/admin/startups')).json();
    assert.equal(all.total, 2);
    const found = await (await fetch(base + '/admin/startups?search=bengaluru')).json();
    assert.deepEqual(found.rows.map((r) => r.name), ['Acme Pay']);
    const unchecked = await (await fetch(base + '/admin/startups?status=unchecked')).json();
    assert.deepEqual(unchecked.rows.map((r) => r.status), ['unchecked']);
    const csv = await (await fetch(base + '/admin/startups.csv')).text();
    assert.match(csv, /^id,name,domain/);
    assert.match(csv, /'=Evil/, 'formula cells are neutralised');
  } finally { server.close(); }
});
