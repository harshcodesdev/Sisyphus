import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchSource, SEED_SOURCES } from '../server/discovery/sources/index.js';

const sources = SEED_SOURCES.filter(s => s.params.boardUrl);
const sourceFor = provider => sources.find(s => s.kind === 'bengaluru' && s.params.provider === provider);
const title = 'Junior Backend Engineer';
const url = 'https://www.example.org/jobs/42';
const location = 'Bengaluru';
const published = '2026-11-19T13:45:30.000Z';

test('map catalog has one source per employer, including the existing India-wide Ashby boards', () => {
  assert.equal(new Set(sources.map(s => s.params.domain)).size, sources.length);
  for (const slug of ['sarvam', 'composio']) {
    const s = sources.find(s => s.id === 'ashby-' + slug);
    assert.equal(s.kind, 'ashby');
    assert.equal(s.params.board, slug);
  }
  assert.ok(sources.every(s => s.params.provider !== 'careers'));
});

test('ATS feeds preserve local offices, job links and publication evidence', async t => {
  const fixtures = [
    ['greenhouse', { jobs: [
      { title, absolute_url: url, location: { name: 'London' }, offices: [{ name: location }], updated_at: published },
      { title, absolute_url: url + '/foreign', location: { name: 'Mumbai' } },
      { title, absolute_url: 'javascript:invalid', location: { name: location } },
    ] }, null],
    ['lever', [{ text: title, hostedUrl: url, categories: { location: 'London', allLocations: [location] },
      createdAt: Date.parse(published) }], published],
    ['ashby', { jobs: [
      { title, jobUrl: url, publishedAt: published, secondaryLocations: [{ location }] },
      { title, jobUrl: url + '/private', location, isListed: false },
    ] }, published],
    ['smartrecruiters', { content: [{ id: '42', name: title, location: { city: location }, releasedDate: published }] }, published],
    ['workable', { jobs: [{ title, url, city: 'Mysuru', state: 'Karnataka', published_on: '2026-11-19' }] }, '2026-11-19T00:00:00.000Z'],
    ['phonepe', { results: [
      { title, applyUrl: url, location, status: 'PUBLIC', updatedAt: published },
      { title, applyUrl: url + '/draft', location, status: 'DRAFT' },
    ] }, null],
    ['amazon', { jobs: [{ title, job_path: '/en/jobs/42', location, posted_date: published }] }, published],
  ];
  for (const [provider, payload, date] of fixtures) {
    await t.test(provider, async t => {
      const source = sourceFor(provider) || { kind: 'bengaluru', params: { company: 'Example', provider, boardUrl: 'https://apply.workable.com/example' } };
      t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
      const jobs = await fetchSource(source);
      assert.equal(jobs.length, 1);
      assert.match(jobs[0].url, /42$/);
      assert.equal(jobs[0].published_at, date);
      assert.equal(jobs[0].meta.job.company, source.params.company);
    });
  }
});

test('Workday submits both spellings, deduplicates by application URL and marks relative dates', async t => {
  const source = sourceFor('workday');
  const searches = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const board = new URL(source.params.boardUrl);
    assert.equal(url, board.origin + '/wday/cxs/' + board.hostname.split('.')[0] + board.pathname + '/jobs');
    assert.equal(options.method, 'POST');
    searches.push(JSON.parse(options.body).searchText);
    return Response.json({ jobPostings: [{ title, externalPath: '/job/BLR/42', locationsText: location, postedOn: 'Posted Yesterday' }] });
  });
  const jobs = await fetchSource(source);
  assert.deepEqual(searches, ['Bangalore', 'Bengaluru']);
  assert.equal(jobs.length, 1);
  assert.ok(jobs[0].meta.job.approximate);
  assert.equal(jobs[0].published_at.slice(0, 10), new Date(Date.now() - 86400000).toISOString().slice(0, 10));
});

test('Google pagination preserves stable application links', async t => {
  const source = sourceFor('google');
  t.mock.method(globalThis, 'fetch', async input => {
    const page = new URL(input).searchParams.get('page');
    return new Response('<main><a aria-label="Learn more about Junior Backend Engineer" href="jobs/results/42-role?page=' + page + '">Apply</a>'
      + (page === '1' ? '<a href="?page=2">Next</a>' : '') + '</main>');
  });
  const jobs = await fetchSource(source);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].url, 'https://www.google.com/about/careers/applications/jobs/results/42-role');
  assert.equal(jobs[0].published_at, null);
});

test('scheduled job scans reach the independent job inbox and distinguish empty boards from errors', async t => {
  process.env.DB_PATH = ':memory:';
  const { db, q } = await import('../server/core/db.js');
  t.after(() => db.close());
  const { runSource } = await import('../server/discovery/scheduler.js');
  const { work } = await import('../server/api/work.js');
  const source = sources.find(s => s.params.domain === 'truefoundry.com');
  q.run('INSERT INTO sources(id, kind, name, params) VALUES(?, ?, ?, ?)', source.id, source.kind, source.name, JSON.stringify(source.params));
  const first = new Date(Date.now() - 60000).toISOString();
  const job = { title, absolute_url: url, location: { name: location }, first_published: first };
  let payload = { jobs: [job, { ...job, title: 'Senior Backend Engineer', absolute_url: url + '/senior' }] };
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  assert.deepEqual(await runSource(source.id), { fetched: 2, fresh: 2 });
  assert.deepEqual(await runSource(source.id), { fetched: 2, fresh: 0 });
  const handler = work.stack.find(layer => layer.route?.path === '/jobs').route.stack[0].handle;
  let inbox;
  await handler({ query: { days: '1' } }, { json(data) { inbox = data; } });
  assert.deepEqual(inbox.jobs.map(j => j.url), [url, url + '/senior']);
  payload = { jobs: [] };
  assert.deepEqual(await runSource(source.id), { fetched: 0, fresh: 0 });
  payload = {};
  assert.match((await runSource(source.id)).error, /listings format/);
  assert.equal(q.get('SELECT last_status FROM sources WHERE id=?', source.id).last_status, 'error');
  assert.equal(q.get('SELECT COUNT(*) n FROM raw_items').n, 0);
  assert.equal(q.get('SELECT COUNT(*) n FROM companies').n, 0);
  assert.equal(q.get('SELECT COUNT(*) n FROM jobs').n, 2);
});
