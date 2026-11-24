import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
process.env.DB_PATH = ':memory:';
delete process.env.HUNTER_API_KEY;
const { db, q } = await import('../server/core/db.js');
const { candidates, patternOf, smtpCheck, resolveEmails, nameParts } = await import('../server/outreach/email-finder.js');
test.after(() => db.close());

// A tiny mail server: answers RCPT with 250 for known mailboxes (or all, when acceptAll) and 550 otherwise.
function fakeMx({ mailboxes = [], acceptAll = false }) {
  const seen = { data: false };
  const server = net.createServer((socket) => {
    socket.write('220 mx.test ESMTP\r\n');
    socket.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
        if (line.startsWith('EHLO')) socket.write('250-mx.test\r\n250 SIZE 1000\r\n');
        else if (line.startsWith('MAIL')) socket.write('250 OK\r\n');
        else if (line.startsWith('RCPT')) { const a = line.slice(9, -1); socket.write(acceptAll || mailboxes.includes(a) ? '250 OK\r\n' : '550 No such user\r\n'); }
        else if (line.startsWith('DATA')) { seen.data = true; socket.write('554 no\r\n'); }
        else if (line === 'QUIT') { socket.end('221 Bye\r\n'); }
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port, seen })));
}
const resolveMx = async () => [{ exchange: '127.0.0.1', priority: 10 }];

test('patterns come from the name and known addresses teach the company format', () => {
  assert.deepEqual(nameParts('Dr. Priya S. Raman'), { first: 'priya', last: 'raman' });
  const list = candidates('Priya Raman', 'acme.dev').map((c) => c.email);
  assert.equal(list[0], 'priya@acme.dev');
  assert.ok(list.includes('priya.raman@acme.dev') && list.includes('praman@acme.dev'));
  assert.equal(patternOf('p.raman@acme.dev', 'Priya Raman'), 'f.last');
  assert.equal(patternOf('ceo@acme.dev', 'Priya Raman'), null);
});

test('a mailbox check finds the real address and never sends', async (t) => {
  const { server, port, seen } = await fakeMx({ mailboxes: ['priya.raman@acme.dev'] });
  t.after(() => server.close());
  const check = await smtpCheck('acme.dev', candidates('Priya Raman', 'acme.dev'), { resolveMx, port });
  assert.equal(check.hit.email, 'priya.raman@acme.dev');
  assert.equal(seen.data, false);
});

test('accept-all domains are recognised instead of trusted', async (t) => {
  const { server, port } = await fakeMx({ acceptAll: true });
  t.after(() => server.close());
  assert.equal((await smtpCheck('acme.dev', candidates('Priya Raman', 'acme.dev'), { resolveMx, port })).acceptAll, true);
});

test('guesses are upgraded: company pattern first, then the mailbox check', async (t) => {
  const { server, port } = await fakeMx({ mailboxes: ['ravi@solo.dev'] });
  t.after(() => { server.close(); delete process.env.EMAIL_VERIFY; });
  process.env.EMAIL_VERIFY = 'smtp';
  q.run("INSERT INTO companies(id,name,norm_name,domain) VALUES(1,'Acme','acme','acme.dev'),(2,'Solo','solo','solo.dev')");
  q.run(`INSERT INTO contacts(company_id,name,norm_name,role,email,email_status,source) VALUES
    (1,'Arjun Mehta','arjun mehta','CTO','a.mehta@acme.dev','public','web'),
    (1,'Priya Raman','priya raman','CEO','priya@acme.dev','guessed','web'),
    (2,'Ravi Kumar','ravi kumar','Founder','ravi@solo.dev','guessed','web')`);
  await resolveEmails([1, 2], { resolveMx, port });
  const priya = q.get("SELECT email,email_status FROM contacts WHERE norm_name='priya raman'");
  assert.deepEqual({ ...priya }, { email: 'p.raman@acme.dev', email_status: 'pattern' });
  const ravi = q.get("SELECT email,email_status FROM contacts WHERE norm_name='ravi kumar'");
  assert.deepEqual({ ...ravi }, { email: 'ravi@solo.dev', email_status: 'verified' });
  assert.equal(q.get("SELECT email FROM contacts WHERE norm_name='arjun mehta'").email, 'a.mehta@acme.dev', 'published addresses are never touched');
});
