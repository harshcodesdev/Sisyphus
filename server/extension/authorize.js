const status = document.getElementById('status');
const signIn = document.getElementById('sign-in');
const allow = document.getElementById('allow');
const key = 'sisyphus-extension-connection';

async function start() {
  const query = new URLSearchParams(location.search);
  let request;
  if (query.has('extensionId')) {
    request = Object.fromEntries(['extensionId', 'challenge', 'state'].map((key) => [key, query.get(key)]));
    sessionStorage.setItem(key, JSON.stringify(request));
    history.replaceState(null, '', location.pathname);
  } else request = JSON.parse(sessionStorage.getItem(key) || 'null');
  if (!request) throw new Error('Restart sign-in from the Chrome extension.');
  const { account } = await (await fetch('/extension/account')).json();
  if (!account) {
    status.textContent = 'Sign in with the Google account you use for Sisyphus.';
    signIn.hidden = false;
    return;
  }
  status.textContent = 'Connect as ' + account.email + '.';
  allow.hidden = false;
  allow.onclick = async () => {
    allow.disabled = true;
    try {
      const response = await fetch('/extension/authorize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      sessionStorage.removeItem(key);
      location.replace(result.redirect);
    } catch (error) { status.textContent = error.message; allow.disabled = false; }
  };
}

start().catch((error) => { status.textContent = error.message; });
