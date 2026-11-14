// Company logos, fetched once per domain from Google's public favicon service and cached on disk.
// Unknown icons are remembered for a week so missing logos never cost repeated requests.
// The browser falls back to a monogram when a logo is unavailable.
import fs from 'node:fs';
import path from 'node:path';
import { dbDirectory } from '../core/db.js';

const dir = path.join(dbDirectory, 'logos');
fs.mkdirSync(dir, { recursive: true });
const MISSING_TTL = 7 * 86_400_000;
const inflight = new Map();
const validDomain = (d) => /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/i.test(d || '');

async function download(domain) {
  const url = 'https://t3.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=128&url='
    + encodeURIComponent('https://' + domain);
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.startsWith('image/')) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return bytes.length > 200 ? { bytes, type } : null;
}

export async function logoFor(domain) {
  domain = String(domain || '').toLowerCase().replace(/^www\./, '');
  if (!validDomain(domain)) return null;
  const file = path.join(dir, domain + '.png');
  const missing = path.join(dir, domain + '.missing');
  if (fs.existsSync(file)) return file;
  if (fs.existsSync(missing) && Date.now() - fs.statSync(missing).mtimeMs < MISSING_TTL) return null;
  if (!inflight.has(domain)) {
    inflight.set(domain, download(domain).then((logo) => {
      if (!logo) { fs.writeFileSync(missing, ''); return null; }
      fs.writeFileSync(file, logo.bytes);
      return file;
    }).catch(() => null).finally(() => inflight.delete(domain)));
  }
  return inflight.get(domain);
}

export const logoUrl = (domain) => (validDomain(domain) ? '/company-logos/' + String(domain).toLowerCase().replace(/^www\./, '') : null);

export function logoRoute(req, res) {
  logoFor(req.params.domain).then((file) => {
    if (!file) return res.status(404).set('Cache-Control', 'public, max-age=86400').end();
    res.set('Cache-Control', 'public, max-age=604800').type('image/png').sendFile(file);
  });
}
