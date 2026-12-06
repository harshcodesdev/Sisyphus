import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

process.env.DB_PATH = ':memory:';
const { db, q } = await import('../server/core/db.js');
const { jobSearchWords, matchesJobSearch } = await import('../server/discovery/job-search.js');
const { work } = await import('../server/api/work.js');
const { founders } = await import('../server/api/founders.js');
const { TOOLS } = await import('../server/agent/chat.js');
test.after(() => db.close());

test('search completes word prefixes without matching suffixes or mixing skills', () => {
  assert.equal(matchesJobSearch({ employer: 'Turing' }, jobSearchWords('tur')), true);
  assert.equal(matchesJobSearch({ description: 'Robotic human cell manufacturing' }, jobSearchWords('turing')), false);
  assert.equal(matchesJobSearch({ title: 'C# Developer' }, jobSearchWords('C++')), false);
  assert.equal(matchesJobSearch({ title: 'Full-Stack Engineer' }, jobSearchWords('full stack eng')), true);
});

test('Jobs, the company sheet and the agent agree for listings stored under a board alias', async (t) => {
  const id = Number(q.run("INSERT INTO companies(name,norm_name,domain,startup_status) VALUES('Sarvam AI','sarvamai','sarvam.ai','startup')").lastInsertRowid);
  const add = (slug, employer, source, age) => q.run(`INSERT INTO jobs(url,url_hash,title,employer,source_id,first_seen_at,last_seen_at)
    VALUES(?,?,?,?,?,datetime('now',?),datetime('now'))`,
  `https://example.com/${slug}`, slug, slug, employer, source, age);
  add('Backend Engineer', 'Sarvam', 'ashby-sarvam', '-3 days');
  add('Research Engineer', 'Sarvam AI', 'hn-hiring-comments', '-2 days');
  add('Frontend Engineer', 'Sarvam', 'hn-hiring-comments', '-1 day');
  add('Old job', 'Sarvam', 'ashby-sarvam', '-40 days');
  add('Unrelated', 'Sarvam Industries', 'hn-hiring-comments', '-1 day');

  const server = express().use(work).use(founders).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const search = await (await fetch(base + '/jobs?days=7&q=sarvam+ai')).json();
  const profile = await (await fetch(base + '/companies/' + id)).json();
  const found = TOOLS.find((tool) => tool.name === 'search_startups').run({ query: 'Sarvam AI', hiringOnly: true });
  const agent = TOOLS.find((tool) => tool.name === 'search_jobs').run({ companyId: id });
  const expected = ['Frontend Engineer', 'Research Engineer', 'Backend Engineer'];
  assert.deepEqual(search.jobs.map((job) => job.title), expected);
  assert.ok(search.jobs.every((job) => job.company === 'Sarvam AI' && job.companyId === id));
  assert.equal(profile.openingsCount, 3);
  assert.deepEqual(profile.openings.map((job) => job.title), expected);
  assert.equal(found.data.companies.find((company) => company.id === id).openings, 3);
  assert.deepEqual(agent.data.jobs.map((job) => job.title), expected);
});

test('Jobs searches imported rows before applying the feed limit and keeps the selected date filter', async (t) => {
  q.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<3001)
    INSERT INTO jobs(url,url_hash,title,employer,description,source_id,first_seen_at,last_seen_at)
    SELECT 'https://example.com/'||i,'noise-'||i,'Developer','Other','Manufacturing','fixture',datetime('now','-1 day'),datetime('now') FROM n`);
  const insert = (slug, employer, title, age, description = '') =>
    q.run(`INSERT INTO jobs(url,url_hash,title,employer,description,source_id,first_seen_at,last_seen_at)
      VALUES(?,?,?,?,?,'fixture',datetime('now',?),datetime('now'))`,
    'https://example.com/' + slug, slug, title, employer, description, age);
  insert('turing', 'Turing', 'Software Engineer', '-2 days');
  insert('older', 'Turing', 'Research Engineer', '-8 days');
  insert('long', 'Other', 'Web Developer', '-2 days', 'Details. '.repeat(100) + 'Requires Rust and PostgreSQL.');

  const app = express().use(work);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const titles = async (query) => {
    const res = await fetch(base + '/jobs?' + new URLSearchParams(query));
    assert.equal(res.status, 200);
    return (await res.json()).jobs.map((job) => job.title);
  };
  assert.deepEqual(await titles({ days: '7', q: 'turing' }), ['Software Engineer']);
  assert.deepEqual(await titles({ days: '30', q: 'turing' }), ['Software Engineer', 'Research Engineer']);
  assert.deepEqual(await titles({ days: '7', q: 'postgresql' }), ['Web Developer']);
});
