import crypto from 'node:crypto';
import { getSetting, setSetting } from '../core/db.js';
import { userId, currentAccount } from '../core/context.js';

const scopes = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];
// OAuth state -> { expiry, user }, so a callback can only connect the account that started it.
const pendingStates = new Map();
// Access tokens and refreshes in flight, per account.
const accessTokens = new Map();
const refreshes = new Map();
// A mailbox configured in the server environment (GMAIL_REFRESH_TOKEN) belongs to admins only.
// Work outside any account (scripts, tests) is the operator's own.
const envMailbox = () => { const ctx = currentAccount(); return (!ctx || Boolean(ctx.admin)) && !getSetting('disable_env_mailbox', false); };

function encryptionKey() {
  const secret = process.env.GMAIL_TOKEN_SECRET || process.env.SESSION_SECRET;
  if (!secret)
    throw new Error(
      'Set GMAIL_TOKEN_SECRET or SESSION_SECRET to store the Gmail connection securely'
    );
  return crypto.createHash('sha256').update(secret).digest();
}
function savedTokens() {
  const saved = getSetting('gmail_tokens', null);
  if (!saved) return {};
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encryptionKey(),
    Buffer.from(saved.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(saved.tag, 'base64'));
  return JSON.parse(
    Buffer.concat([
      decipher.update(Buffer.from(saved.data, 'base64')),
      decipher.final(),
    ]).toString()
  );
}
function saveTokens(tokens) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(tokens)),
    cipher.final(),
  ]);
  setSetting('gmail_tokens', {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  });
}
async function exchange(params) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal: AbortSignal.timeout(20000),
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token)
    throw new Error('Gmail authorization failed. Reconnect the account.');
  return data;
}
function cacheToken(data, user = userId()) {
  accessTokens.set(user, {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000 - 60000,
  });
}
async function token() {
  const user = userId();
  const cached = accessTokens.get(user);
  if (cached?.expiresAt > Date.now()) return cached.token;
  if (
    envMailbox() && process.env.GMAIL_ACCESS_TOKEN &&
    !process.env.GMAIL_REFRESH_TOKEN &&
    !getSetting('gmail_tokens', null)
  )
    return process.env.GMAIL_ACCESS_TOKEN;
  if (!refreshes.has(user)) {
    refreshes.set(user, (async () => {
      const refresh =
        savedTokens().refresh_token || (envMailbox() && process.env.GMAIL_REFRESH_TOKEN);
      if (!refresh)
        throw new Error('Connect Gmail before sending or syncing messages');
      const data = await exchange({
        client_id: process.env.GMAIL_CLIENT_ID || '',
        client_secret: process.env.GMAIL_CLIENT_SECRET || '',
        refresh_token: refresh,
        grant_type: 'refresh_token',
      });
      cacheToken(data, user);
      return data.access_token;
    })().finally(() => refreshes.delete(user)));
  }
  return refreshes.get(user);
}
export function connectionStatus() {
  const credentials = !!(
    process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET
  );
  return {
    configured: credentials,
    connected: !!(
      getSetting('gmail_tokens', null) ||
      (envMailbox() && (process.env.GMAIL_REFRESH_TOKEN || process.env.GMAIL_ACCESS_TOKEN))
    ),
    account: getSetting('gmail_account', null),
    redirectUri: process.env.GMAIL_REDIRECT_URI || null,
    canConnect:
      credentials &&
      !!process.env.GMAIL_REDIRECT_URI &&
      !!(process.env.GMAIL_TOKEN_SECRET || process.env.SESSION_SECRET),
  };
}
export function authorizationUrl() {
  if (!connectionStatus().canConnect)
    throw new Error(
      'Configure Gmail OAuth client, redirect URI and token encryption secret'
    );
  for (const [state, pending] of pendingStates)
    if (pending.expiry < Date.now()) pendingStates.delete(state);
  const state = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, { expiry: Date.now() + 10 * 60000, user: userId() });
  return (
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID,
      redirect_uri: process.env.GMAIL_REDIRECT_URI,
      response_type: 'code',
      scope: scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
    })
  );
}
export async function finishAuthorization(code, state) {
  const pending = pendingStates.get(state);
  pendingStates.delete(state);
  if (!pending || pending.expiry < Date.now() || pending.user !== userId() || !code)
    throw new Error('Gmail connection expired. Start Connect Gmail again.');
  const data = await exchange({
    code,
    client_id: process.env.GMAIL_CLIENT_ID,
    client_secret: process.env.GMAIL_CLIENT_SECRET,
    redirect_uri: process.env.GMAIL_REDIRECT_URI,
    grant_type: 'authorization_code',
  });
  const granted = (data.scope || '').split(' ');
  if (!scopes.every((scope) => granted.includes(scope)))
    throw new Error(
      'Gmail needs both read and send permissions. Connect again and grant both.'
    );
  if (!data.refresh_token)
    throw new Error('Google did not issue offline access. Connect again.');
  const response = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { authorization: 'Bearer ' + data.access_token }, signal: AbortSignal.timeout(20000),
  });
  const account = response.ok && (await response.json()).emailAddress;
  if (!account) throw new Error('Google could not open your mailbox. Check that the Gmail API is enabled and reconnect.');
  saveTokens({ refresh_token: data.refresh_token });
  setSetting('gmail_account', account.toLowerCase());
  cacheToken(data);
}
export async function gmail(path, { method = 'GET', body } = {}) {
  const response = await fetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/' + path,
    {
      method,
      signal: AbortSignal.timeout(25000),
      headers: {
        authorization: 'Bearer ' + (await token()),
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    }
  );
  if (!response.ok) {
    if (response.status === 401) accessTokens.delete(userId());
    const error = new Error(
      'Gmail request failed (HTTP ' + response.status + ')'
    );
    error.status = response.status;
    throw error;
  }
  return response.json();
}
export async function profile() {
  const result = await gmail('profile');
  if (!result.emailAddress)
    throw new Error('Gmail did not return an account address');
  setSetting('gmail_account', result.emailAddress.toLowerCase());
  return result.emailAddress.toLowerCase();
}
export function validateMessage({ recipient, subject, body }) {
  if (
    typeof recipient !== 'string' ||
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(recipient)
  )
    throw new Error('Enter one valid recipient email');
  if (
    typeof subject !== 'string' ||
    !subject.trim() ||
    /[\r\n]/.test(subject) ||
    subject.length > 250
  )
    throw new Error('Enter a subject of up to 250 characters');
  if (typeof body !== 'string' || !body.trim() || body.length > 30000)
    throw new Error('Enter a message of up to 30,000 characters');
}
export function encodeMessage({
  recipient,
  subject,
  body,
  account,
  messageId,
  inReplyTo,
}) {
  const headers = [
    'From: ' + account,
    'To: ' + recipient,
    'Subject: =?UTF-8?B?' + Buffer.from(subject).toString('base64') + '?=',
    'Message-ID: ' + messageId,
    // A follow-up continues the original thread in the founder's inbox.
    ...(/^<[^<>\s]+>$/.test(inReplyTo || '') ? ['In-Reply-To: ' + inReplyTo, 'References: ' + inReplyTo] : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  const encodedBody =
    Buffer.from(body)
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') || '';
  return Buffer.from(headers.join('\r\n') + '\r\n\r\n' + encodedBody).toString(
    'base64url'
  );
}

export function clearMailboxSession(user = userId()) {
  for (const [state, pending] of pendingStates) if (pending.user === user) pendingStates.delete(state);
  accessTokens.delete(user);
}

export function disconnectMailbox() {
  setSetting('gmail_tokens', null);
  setSetting('gmail_account', null);
  setSetting('disable_env_mailbox', true);
  clearMailboxSession();
}
