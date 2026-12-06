import { XMLParser } from 'fast-xml-parser';
import { fetchText, fetchJson } from '../../core/http.js';
import { stripHtml, clip, toIso } from '../../core/text.js';
import { jobSources } from './jobs.js';
import { fetchBengaluruBoard } from './bengaluru.js';
import { fetchPublic } from '../../research/public-web.js';

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', processEntities: true, htmlEntities: true });
const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const txt = (x) => (x == null ? '' : typeof x === 'object' ? (x['#text'] ?? '') : String(x));

// Each item: { url, title, summary, published_at, meta? }
// meta.entity lets a structured source skip LLM extraction.
export function parseFeed(body) {
  const doc = xml.parse(body);
  if (doc.rss?.channel) {
    return arr(doc.rss.channel.item).map((it) => ({
      url: txt(it.link) || txt(it.guid),
      title: stripHtml(txt(it.title)),
      summary: clip(stripHtml(txt(it['content:encoded']) || txt(it.description)), 1500),
      published_at: toIso(txt(it.pubDate) || txt(it['dc:date'])),
      meta: { publisher: txt(it.source) || undefined, categories: arr(it.category).map(txt).slice(0, 8) },
    }));
  }
  if (doc.feed) {
    return arr(doc.feed.entry).map((e) => {
      const link = arr(e.link).find((l) => !l['@rel'] || l['@rel'] === 'alternate') || arr(e.link)[0];
      return {
        url: link?.['@href'] || txt(e.id),
        title: stripHtml(txt(e.title)),
        summary: clip(stripHtml(txt(e.content) || txt(e.summary)), 1500),
        published_at: toIso(txt(e.published)),
        meta: { author: txt(e.author?.name) || undefined },
      };
    });
  }
  if (doc['rdf:RDF']) {
    return arr(doc['rdf:RDF'].item).map((it) => ({
      url: txt(it.link), title: stripHtml(txt(it.title)), summary: clip(stripHtml(txt(it.description)), 1500), published_at: toIso(txt(it['dc:date'])),
    }));
  }
  throw new Error('Not an RSS/Atom feed');
}

let redditToken = null;
async function redditOAuth(p) {
  if (!redditToken || redditToken.exp < Date.now()) {
    const res = await fetch('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${process.env.REDDIT_CLIENT_ID}:${process.env.REDDIT_CLIENT_SECRET}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': 'SisyphusEngine/1.0',
      },
      body: 'grant_type=client_credentials',
    });
    const j = await res.json();
    if (!j.access_token) throw new Error(`Reddit auth failed: ${j.error || res.status}`);
    redditToken = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  }
  const path = p.comments
    ? `/r/${p.sub}/comments?limit=100`
    : p.search
      ? `${p.sub ? `/r/${p.sub}` : ''}/search?q=${encodeURIComponent(p.search)}&sort=new&t=month&limit=50${p.sub ? '&restrict_sr=1' : ''}`
      : `/r/${p.sub}/new?limit=50`;
  const data = await fetchJson(`https://oauth.reddit.com${path}`, { headers: { authorization: `bearer ${redditToken.token}` } });
  if (p.comments) {
    return (data?.data?.children || []).map((c) => c.data).filter((d) => d.body && d.link_title).map((d) => ({
      url: `https://www.reddit.com${d.permalink}`,
      title: d.link_title,
      summary: clip(d.body, 1500),
      published_at: new Date(d.created_utc * 1000).toISOString(),
      meta: { sub: d.subreddit, score: d.score, comment: true },
    }));
  }
  return (data?.data?.children || []).map((c) => c.data).filter((d) => !/^\[(for hire|meta|mod)\]/i.test(d.title)).map((d) => ({
    url: `https://www.reddit.com${d.permalink}`,
    title: d.title,
    summary: clip(d.selftext || '', 1500),
    published_at: new Date(d.created_utc * 1000).toISOString(),
    meta: { sub: d.subreddit, score: d.score, comments: d.num_comments },
  }));
}

const kinds = {
  ...jobSources,
  async startupdirectory() {
    const { default: companies } = await import('./startup-directory.json', { with: { type: 'json' } });
    return companies.map(company => ({ url: 'https://' + company.domain, title: company.name,
      summary: company.description || '', published_at: null, meta: { entity: { ...company, website: 'https://' + company.domain } } }));
  },
  bengaluru: fetchBengaluruBoard,
  async rss(p, source) {
    const { text } = source.created_by === 'user'
      ? await fetchPublic(p.url, {
        timeoutMs: 20000, maxBytes: 6_000_000, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
        contentType: /^(?:text\/|application\/(?:rss\+xml|atom\+xml|xml))/i,
      })
      : await fetchText(p.url);
    let items = parseFeed(text);
    if (p.mustMatch) {
      const re = new RegExp(p.mustMatch, 'i');
      items = items.filter((i) => re.test(`${i.title} ${i.summary}`));
    }
    return items;
  },

  async gnews(p) {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(p.query)}&hl=en-IN&gl=IN&ceid=IN:en`;
    const { text } = await fetchText(url);
    return parseFeed(text).map((i) => {
      // Titles look like "Headline - Publisher"; descriptions are just a link.
      const m = i.title.match(/^(.*)\s+-\s+([^-]{2,60})$/);
      return { ...i, title: m ? m[1] : i.title, summary: '', meta: { ...i.meta, publisher: m?.[2] || i.meta?.publisher, query: p.query } };
    });
  },

  async reddit(p) {
    // Prefer the official API when a (free) Reddit app is configured: far higher rate limits.
    if (process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET) return redditOAuth(p);
    const url = p.comments
      ? `https://www.reddit.com/r/${p.sub}/comments/.rss`
      : p.search
        ? `https://www.reddit.com/${p.sub ? `r/${p.sub}/` : ''}search.rss?q=${encodeURIComponent(p.search)}&sort=new&t=month${p.sub ? '&restrict_sr=1' : ''}`
        : `https://www.reddit.com/r/${p.sub}/new/.rss`;
    const { text } = await fetchText(url);
    // Comment feed titles read "/u/name on Post title"; keep only the post title (no usernames stored).
    if (p.comments) return parseFeed(text).map((i) => ({ ...i, title: i.title.replace(/^\/?u\/\S+ on /, ''), summary: clip(i.summary, 1500), meta: { sub: p.sub, comment: true } }));
    return parseFeed(text).filter((i) => !/^r\/\w+$/.test(i.title) && !/^\[(for hire|meta|mod)\]/i.test(i.title)).map((i) => ({ ...i, summary: clip(i.summary.replace(/submitted by .*$/i, '').trim(), 1500), meta: { ...i.meta, sub: p.sub } }));
  },

  async hn(p) {
    const since = Math.floor(Date.now() / 1000) - (p.days || 30) * 86400;
    const url = `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent(p.query)}&tags=${p.tags || 'story'}&numericFilters=created_at_i>${since}&hitsPerPage=50`;
    const data = await fetchJson(url);
    return (data.hits || []).filter((h) => h.title).map((h) => ({
      url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}`,
      title: h.title,
      summary: clip(stripHtml(h.story_text || ''), 1500),
      published_at: toIso(h.created_at),
      meta: { hn: `https://news.ycombinator.com/item?id=${h.objectID}`, points: h.points },
    }));
  },

  async yc(p) {
    const data = await fetchJson('https://yc-oss.github.io/api/companies/all.json', { timeoutMs: 60000, maxBytes: 60_000_000 });
    // Every active YC company from recent batches, worldwide. Set params.region to narrow it.
    const minYear = p.minYear || 2022;
    return data
      .filter((c) => c.status === 'Active' && (!p.region || (c.regions || []).includes(p.region)))
      .filter((c) => { const y = parseInt(String(c.batch || '').match(/\d{4}/)?.[0] || '0', 10); return y >= minYear; })
      .map((c) => ({
        url: c.url,
        title: `${c.name} (YC ${c.batch}): ${c.one_liner || ''}`.trim(),
        summary: clip(c.long_description || c.one_liner || '', 1200),
        published_at: c.launched_at ? new Date(c.launched_at * 1000).toISOString() : null,
        meta: {
          entity: {
            name: c.name,
            website: c.website,
            logo: c.small_logo_thumb_url,
            city: (c.all_locations || '').split(',')[0] || null,
            description: c.one_liner,
            industry: [c.industry, c.subindustry, ...(c.tags || [])].filter(Boolean).join(' / '),
            team_size: c.team_size,
            batch: c.batch,
            hiring: !!c.isHiring,
            stage: null,
            investors: ['Y Combinator'],
          },
        },
      }));
  },
};

export const SOURCE_KINDS = Object.keys(kinds);

export async function fetchSource(source) {
  const fn = kinds[source.kind];
  if (!fn) throw new Error(`Unknown source kind ${source.kind}`);
  const items = await fn(source.params, source);
  return items.filter((i) => i.url && i.title);
}

export { SEED_SOURCES, RETIRED_SOURCES } from './catalog.js';
