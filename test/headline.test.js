import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitHeadline, withoutHeadline } from '../server/discovery/headline.js';

test('splits an HN hiring headline into its parts', () => {
  const line = 'DocsDocs Technologies | Software Engineer (AI / Automation) | REMOTE (US or India) | Full-time | US: $20/hr + equity; India: USD 1,500/month | https://docs-docs.com';
  assert.deepEqual(splitHeadline(line), {
    title: 'Software Engineer (AI / Automation)', company: 'DocsDocs Technologies', location: 'Remote (US or India)',
    type: 'Full-time', pay: 'US: $20/hr + equity; India: USD 1,500/month', url: 'https://docs-docs.com',
  });
});

test('drops the YC batch from the company and joins places', () => {
  const head = splitHeadline('Acme (YC S21) | Founding Engineer | San Francisco, CA | ONSITE | $180k-$250k');
  assert.equal(head.company, 'Acme');
  assert.equal(head.title, 'Founding Engineer');
  assert.equal(head.location, 'San Francisco, CA · Onsite');
  assert.equal(head.pay, '$180k-$250k');
});

test('reads role-first headlines', () => {
  assert.deepEqual(splitHeadline('Senior Engineer | Acme | Remote'), { title: 'Senior Engineer', company: 'Acme', location: 'Remote',
    type: undefined, pay: undefined, url: undefined });
});

test('leaves ordinary titles and role-less lines alone', () => {
  assert.deepEqual(splitHeadline('Senior Software Engineer'), { title: 'Senior Software Engineer' });
  assert.deepEqual(splitHeadline('We are hiring | lots of roles'), { title: 'We are hiring | lots of roles' });
});

test('removes a repeated headline from the description', () => {
  assert.equal(withoutHeadline('Acme | Engineer | Remote We build tools.', 'Acme | Engineer | Remote'), 'We build tools.');
  assert.equal(withoutHeadline('We build tools.', 'Acme | Engineer'), 'We build tools.');
});
