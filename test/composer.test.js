import { test } from 'node:test';
import assert from 'node:assert/strict';

// Small DOM fixture for the composer handlers; no browser or network is needed.
class Element {
  constructor(value = '') {
    this.value = value;
    this.listeners = {};
    this.attributes = {};
    this.style = { setProperty() {} };
    this.dataset = {};
    this.classList = { add() {}, remove() {}, toggle() {} };
    this.children = [];
  }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  setAttribute(key, value) { this.attributes[key] = value; }
  getAttribute(key) { return this.attributes[key]; }
  append(el) { this.children.push(el); }
  appendChild(el) { this.append(el); return el; }
  querySelector(selector) { return this.nodes?.[selector] || null; }
}

const body = new Element();
globalThis.document = { body, addEventListener() {}, createElement: () => new Element() };
globalThis.requestAnimationFrame = () => {};
const { composerHtml, bindComposer } = await import('../public/js/components/composer.js');

function fixture(item, gmail) {
  const root = new Element();
  const email = new Element('founder@example.com');
  const mark = new Element();
  const swipe = new Element();
  swipe.setAttribute('aria-disabled', 'true');
  swipe.nodes = { '.swipe-knob': new Element(), '.swipe-label': new Element() };
  root.nodes = {
    '[name=subject]': new Element('Hello'), '[name=body]': new Element('A message'),
    '[name=email]': email, '.composer-to': new Element(), '.composer-fields': new Element(),
    '.swipe': gmail.connected ? swipe : null, '.send-hint': new Element(),
    '[data-open-gmail]': gmail.connected ? null : new Element(),
    '[data-copy]': new Element(), '[data-mark]': mark,
  };
  bindComposer(root, item, { gmail });
  return { root, email, swipe, mark };
}

test('typing an email in the unsaved founder form keeps Gmail sending disabled', () => {
  const item = { id: 1, name: 'Acme' };
  const html = composerHtml(item, { gmail: { connected: true } });
  assert.match(html, /aria-disabled="true"/);
  const { root, email, swipe } = fixture(item, { connected: true });
  email.listeners.input();
  assert.equal(swipe.getAttribute('aria-disabled'), 'true');
  assert.match(root.nodes['.send-hint'].innerHTML, /Add the founder contact/);
});

test('manual send without a saved contact shows an actionable error and makes no API call', async (t) => {
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected API request'); });
  const { mark } = fixture({ id: 1, name: 'Acme' }, { connected: false });
  await mark.onclick({ target: { closest: () => mark } });
  assert.equal(fetchMock.mock.callCount(), 0);
  assert.match(body.children.at(-1).children.at(-1).innerHTML, /then click Add/);
});

test('a saved contact enables sending and supplies its ID to manual tracking', async (t) => {
  t.mock.method(globalThis, 'setTimeout', () => 0);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return Response.json({ error: 'Fixture stops before success animation' }, { status: 400 });
  });
  const item = { id: 7, name: 'Acme', contact: { id: 42, name: 'Founder', email: 'founder@example.com' } };
  const gmail = fixture(item, { connected: true });
  gmail.email.listeners.input();
  assert.equal(gmail.swipe.getAttribute('aria-disabled'), 'false');
  const manual = fixture(item, { connected: false });
  await manual.mark.onclick({ target: { closest: () => manual.mark } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/outreach/manual');
  assert.deepEqual(requests[0].body, {
    companyId: 7, contactId: 42, recipient: 'founder@example.com', subject: 'Hello', body: 'A message',
  });
});
