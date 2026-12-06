import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveOrigin } from '../server/core/origin.js';

test('local development defaults to localhost on the listening port', () => {
  assert.equal(resolveOrigin({}, 4310), 'http://localhost:4310');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(resolveOrigin({ APP_ORIGIN: `http://${host}:4300` }), `http://${host}:4300`);
  }
});

test('Railway uses its public domain unless an explicit origin is configured', () => {
  const env = { RAILWAY_ENVIRONMENT: 'production', RAILWAY_PUBLIC_DOMAIN: 'app.up.railway.app' };
  assert.equal(resolveOrigin(env), 'https://app.up.railway.app');
  assert.equal(resolveOrigin({ ...env, APP_ORIGIN: ' https://custom.example/ ' }), 'https://custom.example');
  assert.equal(resolveOrigin({ ...env, APP_ORIGIN: '  ' }), 'https://app.up.railway.app');
  assert.throws(() => resolveOrigin({ ...env, APP_ORIGIN: 'http://localhost:4300' }), /remove APP_ORIGIN/);
});

test('every hosted mode requires a public HTTPS origin', () => {
  for (const env of [{ RAILWAY_ENVIRONMENT: 'production' }, { PUBLIC_MODE: '1' }, { NODE_ENV: 'production' }]) {
    assert.throws(() => resolveOrigin(env), /No public app origin is configured/);
    assert.throws(() => resolveOrigin({ ...env, APP_ORIGIN: 'http://localhost:4300' }), /HTTPS/);
    assert.equal(resolveOrigin({ ...env, APP_ORIGIN: 'https://app.example' }), 'https://app.example');
  }
});

test('invalid origins are rejected with configuration guidance', () => {
  for (const origin of ['app.example', 'http://app.example', 'ftp://localhost',
    'https://user:password@app.example', 'https://app.example/login',
    'https://app.example?query=1', 'https://app.example#fragment']) {
    assert.throws(() => resolveOrigin({ APP_ORIGIN: origin }), /Set APP_ORIGIN to your public HTTPS URL/);
  }
});

test('origin is canonicalized for comparison with browser Origin headers', () => {
  assert.equal(resolveOrigin({ APP_ORIGIN: 'https://APP.example:443/' }), 'https://app.example');
});
