import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import express from 'express';

process.env.DB_PATH = ':memory:';
const { db, q } = await import('../server/core/db.js');
const { asUser } = await import('../server/core/context.js');
const { addDocument } = await import('../server/research/documents.js');
const { saveConfig } = await import('../server/core/config.js');
const { updatePreferences } = await import('../server/core/preferences.js');
const { planApplication, saveApplicationProfile } = await import('../server/api/extension-mapping.js');
const { extensionRouters } = await import('../server/api/extension.js');
const { readBoard } = await import('../server/outreach/board.js');
test.after(() => db.close());

const id = 'abcdefghijklmnopabcdefghijklmnop';
const sha = (text) => createHash('sha256').update(text).digest('base64url');
const token = () => randomBytes(32).toString('base64url');
const origin = 'http://localhost:4300';

test('field mapping respects confirmed profile facts and leaves sensitive answers and consents for manual entry', async () => {
  await asUser('mapping', async () => {
    saveConfig({ candidate: { name: 'Asha Rao', linkedinUrl: 'https://www.linkedin.com/in/example', location: 'United States' } });
    saveApplicationProfile({ country: 'Canada' });
    const [doc] = addDocument({ name: 'Resume.pdf', kind: 'resume', data: Buffer.from('%PDF-fixture').toString('base64') });
    const result = await planApplication({ account: { email: 'asha@example.com' }, generate: false, rawFields: [
      { id: 'name', label: 'First name', type: 'text', autocomplete: 'given-name' },
      { id: 'email', label: 'Email address', type: 'email' },
      { id: 'country', label: 'Country', type: 'select', options: [{ label: 'Canada', value: 'CA' }] },
      { id: 'resume', label: 'Upload Résumé', type: 'file' },
      { id: 'word', label: 'Upload Résumé', type: 'file', acceptsPdf: false },
      { id: 'certify', label: 'I certify the information is correct', type: 'checkbox' },
      { id: 'visa', label: 'Will you need visa sponsorship?', type: 'radio', options: [{ label: 'No', value: 'n' }] },
      { id: 'salary', label: 'Salary expectations', type: 'textarea' },
      { id: 'ctc', label: 'What is your Current CTC?*', type: 'text' },
    ] });
    assert.deepEqual(result.suggestions.map(({ id, value }) => [id, value]), [['name', 'Asha'], ['email', 'asha@example.com'], ['country', 'CA'], ['resume', 'Resume.pdf']]);
    assert.equal(result.suggestions.find(({ id }) => id === 'resume').documentId, doc.id);
    assert.deepEqual(result.manual, ['word', 'certify', 'visa', 'salary', 'ctc']);
    assert.equal(result.needsAI, false);
  });
});

test('the model maps ambiguous controls to saved facts and cannot invent factual answers', async (t) => {
  const before = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'fixture';
  t.after(() => { if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; });
  let requested;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requested = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answers: [
      { id: 'where', fact: 'city', value: 'Fabricated city' },
      { id: 'date', value: '2026-12-07' },
      { id: 'why', value: 'I build APIs.' },
      { id: 'debug', value: 'I trace requests to isolate the failing dependency.' },
      { id: 'onsite', value: 'Yes' },
      { id: 'reference', fact: 'email' },
    ] }) } }] });
  });
  await asUser('model-mapping', async () => {
    saveApplicationProfile({ city: 'Toronto' });
    const result = await planApplication({ account: { email: 'asha@example.com' }, rawFields: [
      { id: 'where', type: 'combobox', label: 'Where do you currently live?' },
      { id: 'date', type: 'date', label: 'Available start date' },
      { id: 'why', type: 'textarea', label: 'Why this role?' },
      { id: 'debug', type: 'text', label: 'How do you debug a production incident?', maxLength: 100 },
      { id: 'onsite', type: 'textarea', label: 'Are you open to working on-site five days a week?' },
      { id: 'reference', type: 'email', label: 'Reference email' },
      { id: 'done', type: 'email', label: 'Email address', filled: true },
    ] });
    assert.ok(requested.model);
    const input = JSON.stringify(requested.messages[1].content);
    assert.ok(!input.includes('Reference email') && !input.includes('Email address') && !input.includes('working on-site'));
    assert.deepEqual(result.suggestions.map(({ id, value }) => [id, value]), [
      ['where', 'Toronto'], ['why', 'I build APIs.'], ['debug', 'I trace requests to isolate the failing dependency.'],
    ]);
    assert.deepEqual(result.manual, ['date', 'onsite', 'reference']);
  });
});

test('screening questions use saved application context and require opt-in to fill current pay', async (t) => {
  const before = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'fixture';
  t.after(() => { if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; });
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answers: [
      { id: 'onsite', fact: 'workplace' },
      { id: 'start', value: 'I can start tomorrow' },
      { id: 'current', fact: 'expectedPay', value: '999 LPA' },
      { id: 'expected', fact: 'expectedPay' },
    ] }) } }] });
  });
  const rawFields = [
    { id: 'onsite', label: 'Are you open to working on-site five days a week? *' },
    { id: 'start', label: 'What would be your earliest availability or preferred start date if selected? *' },
    { id: 'current', label: 'What is your Current CTC?*' },
    { id: 'expected', label: 'What is your Expected CTC?*' },
  ].map((field) => ({ ...field, type: 'text', maxLength: 200 }));
  const account = { email: 'candidate@example.com' };
  await asUser('screening', async () => {
    updatePreferences({ currentPay: 14, locations: ['Bengaluru'] });
    const fresh = await planApplication({ account, rawFields });
    assert.deepEqual(fresh.suggestions, []);
    assert.equal(request, undefined);
    updatePreferences({ workplace: ['onsite'], noticeDays: 30, payMin: 18, payMax: 25 });
    const basic = await planApplication({ account, rawFields, generate: false });
    assert.equal(basic.needsAI, true);
    const result = await planApplication({ account, rawFields });
    assert.ok(request.model);
    assert.ok(!JSON.stringify(request.messages).includes('Current CTC'));
    const values = ({ suggestions }) => Object.fromEntries(suggestions.map(({ id, value }) => [id, value]));
    assert.deepEqual(values(result), {
      onsite: 'I am open to on-site work and can discuss the schedule.',
      start: 'I can start after my 30-day notice period.',
      expected: '18–25 LPA',
    });
    updatePreferences({ autofillCurrentPay: true, noticeDays: 0 });
    const optedIn = values(await planApplication({ account, rawFields }));
    assert.equal(optedIn.start, 'I am available to start immediately.');
    assert.equal(optedIn.current, '14 LPA');
    assert.ok(!JSON.stringify(request.messages).includes('14 LPA'));
  });
});

test('extension sign-in binds a single-use code to the existing Google account and scopes résumé and tracker access', async (t) => {
  const session = token(), verifier = token(), state = token();
  const userId = 'ext-user';
  q.run("INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,'google-fixture','asha@example.com','Asha',?)", userId, Date.now());
  q.run('INSERT INTO sessions VALUES(?,?,?)', sha(session), userId, Date.now() + 60_000);
  const own = asUser(userId, () => addDocument({ name: 'Private resume.pdf', data: Buffer.from('%PDF-own').toString('base64') })[0]);
  const other = asUser('other', () => addDocument({ name: 'Other.pdf', data: Buffer.from('%PDF-other').toString('base64') })[0]);
  const routers = extensionRouters({ origin, allowedIds: id });
  const server = express().use(express.json()).use('/extension', routers.web).use('/api/extension', routers.app).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const extensionHeaders = { 'X-Sisyphus-Extension': id, Origin: 'chrome-extension://' + id };
  const status = await fetch(base + '/api/extension/status', { headers: extensionHeaders });
  assert.deepEqual(await status.json(), { enabled: true });
  assert.equal((await fetch(base + '/api/extension/status')).status, 403);
  const post = (route, body, headers) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const request = { extensionId: id, challenge: sha(verifier), state };
  assert.equal((await post('/extension/authorize', request, { Origin: 'https://example.com', Cookie: 'sisyphus_session=' + session })).status, 403);
  const response = await post('/extension/authorize', request, { Origin: origin, Cookie: 'sisyphus_session=' + session });
  assert.equal(response.status, 200);
  const callback = new URL((await response.json()).redirect);
  assert.equal(callback.origin, 'https://' + id + '.chromiumapp.org');
  assert.equal(callback.searchParams.get('state'), state);
  const code = callback.searchParams.get('code');
  assert.equal((await post('/api/extension/token', { code, verifier: token() }, extensionHeaders)).status, 401);
  assert.equal((await post('/api/extension/token', { code, verifier }, { ...extensionHeaders, Origin: 'https://example.com' })).status, 403);
  const exchange = await post('/api/extension/token', { code, verifier }, extensionHeaders);
  assert.equal(exchange.status, 200);
  const connected = await exchange.json();
  assert.equal(connected.account.email, 'asha@example.com');
  assert.equal((await post('/api/extension/token', { code, verifier }, extensionHeaders)).status, 401);
  const credentials = { ...extensionHeaders, Authorization: 'Bearer ' + connected.token };
  const queued = await post('/api/extension/plan?async=1', { fields: [{ id: 'email', type: 'email', label: 'Email address' }] }, credentials);
  assert.equal(queued.status, 202);
  const { planId } = await queued.json();
  assert.equal((await fetch(base + '/api/extension/plan/' + planId, { headers: extensionHeaders })).status, 401);
  const plan = await (await fetch(base + '/api/extension/plan/' + planId, { headers: credentials })).json();
  assert.equal(plan.suggestions[0].value, connected.account.email);
  assert.equal((await fetch(base + '/api/extension/documents/' + own.id, { headers: credentials })).status, 200);
  assert.equal((await fetch(base + '/api/extension/documents/' + other.id, { headers: credentials })).status, 404);
  const job = { title: 'Engineer', employer: 'Fixture', url: 'https://example.com/job?utm_source=portal' };
  const saved = await (await post('/api/extension/jobs', { job }, credentials)).json();
  assert.equal(saved.stage, 'Saved');
  const applied = await (await post('/api/extension/jobs', { job: { ...job, title: 'Different headline', url: 'https://example.com/job' }, applied: true }, credentials)).json();
  assert.equal(applied.id, saved.id);
  assert.equal(applied.stage, 'Applied');
  assert.equal(asUser(userId, () => readBoard('jobs').cards.length), 1);
  assert.equal(asUser('other', () => readBoard('jobs').cards.length), 0);
  await post('/api/extension/logout', {}, credentials);
  assert.equal((await fetch(base + '/api/extension/me', { headers: credentials })).status, 401);
  assert.ok(q.get('SELECT id FROM users WHERE id=?', userId));
});
