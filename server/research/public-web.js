import { lookup } from 'node:dns';
import { Agent, fetch } from 'undici';
import ipaddr from 'ipaddr.js';

function publicAddress(value) {
  try { return ipaddr.process(value).range() === 'unicast'; } catch { return false; }
}
export function publicUrl(value) {
  if (!value) return null;
  try {
    const raw = String(value).trim();
    const url = new URL(/^[\w+.-]+:/.test(raw) ? raw : 'https://' + raw);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
        (ipaddr.isValid(host) ? !publicAddress(host) : !host.includes('.') || host.endsWith('.local'))) return null;
    url.hash = '';
    return url;
  } catch { return null; }
}
const dispatcher = new Agent({ connect: { lookup(host, options, done) {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error || !addresses?.length || addresses.some(({ address }) => !publicAddress(address)))
      return done(error || new Error('This website has no public address.'));
    if (options.all) return done(null, addresses);
    done(null, addresses[0].address, addresses[0].family);
  });
} } });
export async function fetchPublic(value, { timeoutMs, maxBytes, accept = 'text/html, text/plain', contentType = /text\/|application\/xhtml/i }) {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = publicUrl(value);
  for (let hop = 0; url && hop < 5; hop++) {
    const res = await fetch(url, { dispatcher, signal, redirect: 'manual', headers: { accept } });
    if ([301,302,303,307,308].includes(res.status) && res.headers.has('location')) {
      await res.body?.cancel();
      url = publicUrl(new URL(res.headers.get('location'), url).href);
      continue;
    }
    if (!res.ok || !contentType.test(res.headers.get('content-type') || '')) {
      await res.body?.cancel();
      throw new Error('Public page unavailable (HTTP ' + res.status + ').');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      chunks.push(chunk.subarray(0, maxBytes - size));
      size += chunk.length;
      if (size >= maxBytes) break;
    }
    return { text: Buffer.concat(chunks).toString(), finalUrl: url.href };
  }
  throw new Error('This page has an unsupported address or redirect.');
}
