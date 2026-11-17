import { load } from 'cheerio';
import { profileLinks } from './links.js';
import { fetchJson } from '../core/http.js';
import { fetchPublic, publicUrl } from './public-web.js';
export const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
export const excerpt = (value, limit = 1800) => clean(value).slice(0, limit);
function parsePage(html, url) {
  const $ = load(html);
  const links = $('a[href]').map((_, anchor) => {
    try {
      return { url: new URL($(anchor).attr('href'), url), label: $(anchor).text() };
    } catch { return null; }
  }).get();
  $('script,style,nav,footer,header,noscript').remove();
  const content = $('main').first().length ? $('main').first() : $('body');
  const text = [$('title').text(), $('meta[name="description"]').attr('content'), content.text()].filter(Boolean).join(' ');
  return {text,links};
}

export async function researchWebsite(value, discover = () => {}) {
  const url = publicUrl(value);
  if (!url) return [];
  const homepage = await fetchPublic(url.href, { timeoutMs: 10000, maxBytes: 1_000_000 });
  const { text, links } = parsePage(homepage.text, homepage.finalUrl);
  // For portfolios, follow GitHub profiles linked by the page itself.
  discover(profileLinks(links.map(link => link.url.href).join('\n')).filter(link => link.kind === 'github'));
  const origin = new URL(homepage.finalUrl).origin;
  const internal = links.filter(({url,label}) => url.origin===origin && !url.search &&
    url.href!==homepage.finalUrl && /blog|writing|project|work|about|publication|research/i.test(label + url.pathname));
  const childUrls = [...new Set(internal.map(({url}) => url.href.split('#')[0]))].slice(0,3);
  const children = await Promise.allSettled(childUrls.map(async url => {
    const page = await fetchPublic(url,{timeoutMs:7000,maxBytes:700_000});
    return {url:page.finalUrl,text:parsePage(page.text,page.finalUrl).text};
  }));
  return [{url:homepage.finalUrl,text},...children.filter(p=>p.status==='fulfilled').map(p=>p.value)]
    .filter(page=>clean(page.text).length>80)
    .map(page=>({kind:'website',url:page.url,excerpt:excerpt(page.text)}));
}

export async function researchGithub(value, discover = () => {}) {
  const url = publicUrl(value);
  if (!url || !/(^|\.)github\.com$/i.test(url.hostname)) return [];
  const username = url.pathname.split('/').filter(Boolean)[0];
  if (!username) return [];
  const api = 'https://api.github.com';
  const userPath = '/users/' + encodeURIComponent(username);
  const options = { headers: { accept: 'application/vnd.github+json' }, timeoutMs: 9000, maxBytes: 1_000_000 };
  const [user,repos] = await Promise.all([
    fetchJson(api+userPath, options),
    fetchJson(api+userPath+'/repos?sort=updated&per_page=16',options).catch(()=>[]),
  ]);
  const profile = [user.name || username,user.bio,user.company,user.location,user.blog].filter(Boolean).join(' · ');
  const evidence = [{kind:'github',url:user.html_url,excerpt:excerpt(profile)}];
  discover(profileLinks(user.bio || ''));
  const blog = publicUrl(user.blog);
  if (blog && !/(^|\.)github\.com$/i.test(blog.hostname)) discover([{kind:'website',url:blog.href}]);
  const owned = (Array.isArray(repos) ? repos : []).filter(repo=>!repo.fork && !repo.archived).slice(0,6);
  for (const repo of owned) {
    evidence.push({kind:'github_repository',url:repo.html_url,title:repo.name,
      excerpt:excerpt([repo.description,repo.language,repo.topics?.join(', ')].filter(Boolean).join(' · '))});
  }
  const names = [...new Set([username,...owned.slice(0,3).map(repo=>repo.name)])];
  const readmes = await Promise.allSettled(names.map(async name => {
    const readme = await fetchJson(api+'/repos/'+encodeURIComponent(username)+'/'+encodeURIComponent(name)+'/readme',options);
    const markdown = Buffer.from(readme.content || '', 'base64').toString('utf8')
      .replace(/```[\s\S]*?```/g,' ').replace(/!\[[^\]]*\]\([^)]*\)/g,' ').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1');
    return {kind:'github_readme',url:readme.html_url,title:name,excerpt:excerpt(markdown,1600)};
  }));
  evidence.push(...readmes.filter(r=>r.status==='fulfilled' && r.value.excerpt && r.value.url).map(r=>r.value));
  return evidence;
}
