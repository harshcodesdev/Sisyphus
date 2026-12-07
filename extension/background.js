const production = 'https://sisyphus.up.railway.app';
const allowedOrigins = new Set([production, 'http://localhost:4300']);
const tabKey = (id) => 'tab:' + id;
const scripts = ['form.js', 'panel-style.js', 'content.js'];
const reads = new Map();

async function origin() {
  const { appOrigin } = await chrome.storage.local.get('appOrigin');
  return allowedOrigins.has(appOrigin) ? appOrigin : production;
}
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function api(path, { method = 'GET', body, anonymous = false } = {}) {
  const base = await origin();
  const { session } = await chrome.storage.session.get('session');
  if (!anonymous && (!session || session.origin !== base || session.expiresAt <= Date.now())) {
    throw new Error('Connect your Sisyphus account to continue.');
  }
  const headers = { 'X-Sisyphus-Extension': chrome.runtime.id };
  if (!anonymous) headers.Authorization = 'Bearer ' + session.token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(base + '/api/extension' + path, {
      method, headers, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(28000),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach Sisyphus at ' + base + '. Check the server in Extension options.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (!anonymous && response.status === 401) await chrome.storage.session.remove('session');
    throw Object.assign(new Error(data.error || 'Sisyphus request failed (' + response.status + ').'), { status: response.status });
  }
  return data;
}

let connecting;
function connect() {
  connecting ||= (async () => {
    const base = await origin();
    try {
      const { enabled } = await api('/status', { anonymous: true });
      if (enabled !== true) throw Object.assign(new Error(), { status: 404 });
    } catch (error) {
      if (error.status === 401 || error.status === 404) {
        throw new Error(base + ' does not have extension sign-in yet. Deploy the updated Sisyphus backend or select Local development in Extension options.');
      }
      if (error.status === 403) throw new Error('Add this browser’s extension ID to EXTENSION_IDS on the Sisyphus server, then restart it.');
      throw error;
    }
    if (typeof chrome.identity?.launchWebAuthFlow !== 'function') {
      throw new Error('This browser has disabled extension sign-in. In Brave, check Allow Google login for extensions in Settings.');
    }
    const verifier = random(), state = random();
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const url = new URL('/extension/authorize', base);
    url.search = new URLSearchParams({ extensionId: chrome.runtime.id, challenge, state });
    const target = chrome.identity.getRedirectURL('sisyphus');
    const result = new URL(await chrome.identity.launchWebAuthFlow({ url: url.href, interactive: true }));
    if (result.origin + result.pathname !== target || result.searchParams.get('state') !== state) throw new Error('The sign-in response did not match this request.');
    if (await origin() !== base) throw new Error('The Sisyphus server changed during sign-in. Try again.');
    const session = await api('/token', { method: 'POST', body: { code: result.searchParams.get('code'), verifier }, anonymous: true });
    await chrome.storage.session.set({ session: { ...session, origin: base } });
    return session.account;
  })().finally(() => { connecting = null; });
  return connecting;
}

async function inject(tabId) {
  await chrome.scripting.executeScript({ target: { tabId }, files: scripts });
}
async function activate(tab) {
  if (!tab.id || !/^https?:\/\//.test(tab.url || '')) throw new Error('Open a job or application page first.');
  // Keep only explicitly activated tabs. Chrome withdraws activeTab on a different origin.
  const key = tabKey(tab.id);
  const saved = (await chrome.storage.session.get(key))[key];
  const pageOrigin = new URL(tab.url).origin;
  if (!saved || saved.origin !== pageOrigin) {
    const previous = saved?.active && saved.job ? { job: saved.job, card: saved.card, attempted: saved.attempted } : saved?.previous;
    await chrome.storage.session.set({ [key]: { origin: pageOrigin, active: false, ...(previous ? { previous } : {}) } });
  }
  await inject(tab.id);
  await chrome.tabs.sendMessage(tab.id, { type: 'sisyphus:show' });
  await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
}
chrome.action.onClicked.addListener((tab) => {
  activate(tab).catch(() => chrome.action.setBadgeText({ tabId: tab.id, text: '!' }));
});
chrome.tabs.onRemoved.addListener((id) => { void chrome.storage.session.remove(tabKey(id)); });
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.status !== 'complete' || !tab.url?.startsWith('http')) return;
  const key = tabKey(id);
  chrome.storage.session.get(key).then(async (state) => {
    const saved = state[key];
    if (!saved) return;
    if (new URL(tab.url).origin !== saved.origin) return;
    if (saved.active || saved.attempted) await inject(id);
  }).catch(() => {});
});

async function handle(message, sender) {
  const id = sender.tab?.id;
  if (!id || sender.frameId !== 0 || !/^https?:\/\//.test(sender.url || '')) throw new Error('Open Sisyphus on a job page.');
  const key = tabKey(id), saved = (await chrome.storage.session.get(key))[key];
  if (!saved || new URL(sender.url).origin !== saved.origin) throw new Error('Click the Sisyphus toolbar icon to continue.');
  switch (message.type) {
    case 'sisyphus:ashby': {
      const { path, operation, answer, run } = message;
      if (!/^\/[\w-]+\/[0-9a-f-]{36}$/i.test(path || '') || !['scan', 'fill', 'open'].includes(operation)) {
        throw new Error('Invalid embedded application.');
      }
      if (operation === 'fill' && !saved.active) throw new Error('Start autofill first.');
      return chrome.tabs.sendMessage(id, { type: 'sisyphus:ashby-frame', path, operation, answer, run });
    }
    case 'sisyphus:resume': return { ...saved, appOrigin: await origin() };
    case 'sisyphus:account': return api('/me');
    case 'sisyphus:details': return api('/details', { method: 'POST', body: message.details });
    case 'sisyphus:connect': return connect();
    case 'sisyphus:logout':
      try { await api('/logout', { method: 'POST' }); }
      finally { await chrome.storage.session.remove('session'); }
      return {};
    case 'sisyphus:start':
      await chrome.storage.session.set({ [key]: { ...saved, active: true, job: saved.job || message.job } });
      return {};
    case 'sisyphus:continue': {
      if (!saved.previous) throw new Error('There is no previous application to continue.');
      const next = { origin: saved.origin, active: true, ...saved.previous };
      await chrome.storage.session.set({ [key]: next });
      return next;
    }
    case 'sisyphus:submit-intent':
      if (saved.active || saved.card) await chrome.storage.session.set({ [key]: { ...saved, attempted: true } });
      return {};
    case 'sisyphus:plan': {
      // The content script owns the run, even if the toolbar or its panel is closed.
      const requestKey = id + ':' + (sender.documentId || sender.url);
      if (reads.has(requestKey)) throw new Error('A form analysis is already running.');
      const task = (async () => {
        await chrome.storage.session.set({ [key]: { ...saved, active: true, job: saved.job || message.job } });
        return api(message.generate ? '/plan?async=1' : '/plan', { method: 'POST', body: { fields: message.fields, job: saved.job || message.job, generate: message.generate } });
      })();
      reads.set(requestKey, task);
      try { return await task; } finally { reads.delete(requestKey); }
    }
    case 'sisyphus:poll-plan':
      if (!/^[A-Za-z0-9_-]{43}$/.test(message.planId || '')) throw new Error('Invalid autofill session.');
      return api('/plan/' + message.planId);
    case 'sisyphus:file':
      if (!/^[a-f0-9]{8}$/.test(message.documentId || '')) throw new Error('Select a valid résumé.');
      return api('/documents/' + message.documentId);
    case 'sisyphus:track': {
      const job = message.job || saved.job;
      if (!job || (new URL(job.url).origin !== saved.origin && job.url !== saved.job?.url)) throw new Error('Choose a job URL on this site.');
      const card = await api('/jobs', { method: 'POST', body: { job, applied: message.applied === true } });
      await chrome.storage.session.set({ [key]: { ...saved, job, card, active: message.applied === true ? false : saved.active, attempted: message.applied === true ? false : saved.attempted } });
      return card;
    }
    case 'sisyphus:reset':
      await chrome.storage.session.set({ [key]: { origin: saved.origin, active: false } });
      return {};
    default: throw new Error('Unknown extension action.');
  }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.type?.startsWith('sisyphus:') || sender.id !== chrome.runtime.id) return false;
  handle(message, sender).then((data) => respond({ data }), (error) => respond({ error: error.message }));
  return true;
});
