import { q } from '../core/db.js';
import { sha1 } from '../core/text.js';
import { publicUrl } from '../research/public-web.js';
import { fetchSource } from './sources/index.js';
import { ingest } from './scheduler.js';

const providers = new Map([
  ['boards.greenhouse.io', 'greenhouse'], ['job-boards.greenhouse.io', 'greenhouse'],
  ['jobs.lever.co', 'lever'], ['jobs.ashbyhq.com', 'ashby'],
]);

export async function addCustomSource({ url: rawUrl, name: rawName }) {
  const url = publicUrl(rawUrl);
  if (!url) throw new Error('Enter a public RSS or careers page URL');
  const board = url.pathname.split('/').filter(Boolean)[0];
  const provider = providers.get(url.hostname);
  if (provider && !/^[\w-]+$/.test(board || '')) throw new Error('Enter a careers board URL');
  const name = String(rawName || '').trim().slice(0, 80);
  const params = provider
    ? { provider, board, company: name || board, boardUrl: url.origin + '/' + board }
    : { url: url.href, ...(name ? { company: name } : {}) };
  const id = 'user-' + sha1(JSON.stringify(params)).slice(0, 12);
  if (q.get('SELECT id FROM sources WHERE id=?', id)) throw new Error('This source is already added.');
  const source = { id, kind: provider ? 'ats' : 'rss', scope: 'jobs', params, created_by: 'user' };
  const items = await fetchSource(source);
  const label = name || (provider ? board + ' careers' : url.hostname);
  q.run("INSERT INTO sources(id,name,kind,scope,category,params,cadence_min,created_by) VALUES(?,?,?,?,?,?,60,'user')",
    id, label, source.kind, source.scope, provider ? 'boards' : 'feeds', JSON.stringify(params));
  return { id, name: label, fresh: ingest(source, items), found: items.length };
}

export function removeCustomSource(id) {
  return Boolean(q.run("DELETE FROM sources WHERE id=? AND created_by='user'", id).changes);
}
