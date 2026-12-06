// Use one canonical origin for OAuth callbacks, cookies and same-origin checks.
export function resolveOrigin(env = process.env, port = 4300) {
  const hosted = Boolean(env.RAILWAY_ENVIRONMENT || env.PUBLIC_MODE === '1' || env.NODE_ENV === 'production');
  const configured = env.APP_ORIGIN?.trim();
  const domain = env.RAILWAY_PUBLIC_DOMAIN?.trim();
  const help = 'Set APP_ORIGIN to your public HTTPS URL (for example https://your-app.up.railway.app), with no path, query or fragment. On Railway, you can instead remove APP_ORIGIN and configure a public domain so RAILWAY_PUBLIC_DOMAIN is available. HTTP localhost is allowed only in development.';
  if (hosted && !configured && !domain) {
    throw new Error(`No public app origin is configured. ${help}`);
  }
  let url;
  try {
    url = new URL(configured || (domain ? `https://${domain}` : `http://localhost:${port}`));
  } catch {
    throw new Error(`APP_ORIGIN is not a valid URL. ${help}`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && (!local || hosted || url.protocol !== 'http:'))) {
    throw new Error(`APP_ORIGIN must be an HTTPS origin when hosted. ${help}`);
  }
  return url.origin;
}
