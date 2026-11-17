import { publicUrl } from './public-web.js';

export function profileLinks(text) {
  const links = new Map();
  for (const match of String(text).matchAll(/https?:\/\/[^\s<>"\])]+/gi)) {
    let url = publicUrl(match[0].replace(/[.,;]+$/, ''));
    if (url && /(^|\.)linkedin\.com$/i.test(url.hostname) && url.pathname === '/redir/redirect') {
      url = publicUrl(url.searchParams.get('url'));
    }
    if (!url) continue;
    const host = url.hostname.replace(/^www\./, '');
    let kind = 'website';
    if (host === 'github.com') {
      const owner = url.pathname.split('/')[1];
      if (!owner || !/^[\w-]+$/.test(owner) || /^(topics|orgs|features|login|explore|sponsors)$/i.test(owner)) continue;
      url = new URL('https://github.com/' + owner);
      kind = 'github';
    } else if (/(^|\.)(linkedin.com|licdn.com|microsoft.com|google.com|youtube.com|apple.com|facebook.com|instagram.com|lnkd.in)$/.test(host) ||
      /\.(jpg|png|svg|gif|pdf|webp|zip)$/i.test(url.pathname)) continue;
    links.set(url.href, { kind, url: url.href });
  }
  return [...links.values()].sort((a,b) => Number(b.kind === 'github') - Number(a.kind === 'github'));
}
