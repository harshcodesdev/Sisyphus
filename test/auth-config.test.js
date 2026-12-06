import { test } from 'node:test';
import assert from 'node:assert/strict';
import { googleAuthConfig, googleAuthEnabled } from '../server/auth/config.js';

const credentials = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret' };

test('hosted Google sign-in requires an allow list or open signups even with guest access', () => {
  for (const hosted of [{ RAILWAY_ENVIRONMENT: 'production' }, { NODE_ENV: 'production' }, { PUBLIC_MODE: '1' }]) {
    const env = { ...credentials, ...hosted, ALLOW_GUEST: '1' };
    assert.equal(googleAuthConfig(env).allowGuest, true);
    assert.equal(googleAuthEnabled(googleAuthConfig(env)), false);
    assert.equal(googleAuthEnabled(googleAuthConfig({ ...env, ALLOW_SIGNUPS: '1' })), true);
    assert.equal(googleAuthEnabled(googleAuthConfig({ ...env, GOOGLE_ALLOWED_EMAIL: 'person@example.com' })), true);
    assert.equal(googleAuthEnabled(googleAuthConfig({ ...env, GOOGLE_ALLOWED_EMAIL: ' , ' })), false);
  }
});

test('local development allows Google sign-in and guests', () => {
  const config = googleAuthConfig(credentials);
  assert.equal(googleAuthEnabled(config), true);
  assert.equal(config.allowGuest, true);
});

test('Google credentials are required regardless of signup policy', () => {
  for (const env of [{}, { GOOGLE_CLIENT_ID: 'client' }, { GOOGLE_CLIENT_SECRET: 'secret' }]) {
    assert.equal(googleAuthEnabled(googleAuthConfig({ ...env, ALLOW_SIGNUPS: '1' })), false);
  }
});

test('legacy Gmail client credentials can enable Google sign-in', () => {
  assert.equal(googleAuthEnabled(googleAuthConfig({
    NODE_ENV: 'production', GMAIL_CLIENT_ID: 'client', GMAIL_CLIENT_SECRET: 'secret',
    GOOGLE_ALLOWED_EMAIL: 'PERSON@example.com',
  })), true);
});
