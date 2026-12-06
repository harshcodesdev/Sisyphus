// Admin only: every startup in the database in one searchable list, with a CSV export.
// The server checks admin access on every request; this panel is only reachable from a button
// that Sources shows to admins.
import { esc, host, plural } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openLayer, closeButton, logo, ago, fail } from '../lib/ui.js';
import { get } from '../lib/api.js';

const TONE = { eligible: 'green', qualified: 'green', review: 'gold', excluded: 'red', unchecked: 'outline' };
const label = (s) => s.charAt(0).toUpperCase() + s.slice(1);

const rowHtml = (c) => `<li class="admin-row">
  ${logo(c, 'sm')}
  <div class="admin-main"><div class="admin-name"><b>${esc(c.name)}</b>
      ${c.website || c.domain ? `<a class="small muted" href="${esc(c.website || 'https://' + c.domain)}" target="_blank" rel="noopener">${esc(c.domain || host(c.website))}${icon('external')}</a>` : ''}</div>
    <span class="small muted">${esc([c.sector, c.city, c.stage].filter(Boolean).join(' · ') || 'No details yet')}</span>
    ${c.sources.length ? `<span class="small faint">From ${esc(c.sources.slice(0, 3).join(', '))}${c.sources.length > 3 ? ` +${c.sources.length - 3}` : ''}</span>` : ''}</div>
  <div class="admin-meta"><span class="badge ${TONE[c.status] || 'outline'}" ${c.reason ? `title="${esc(c.reason)}"` : ''}>${esc(label(c.status))}</span>
    <span class="small faint">${c.contacts ? plural(c.contacts, 'contact') + ' · ' : ''}seen ${esc(ago(c.firstSeen))}</span></div>
</li>`;

export function openStartupsAdmin() {
  const layer = openLayer({ kind: 'sheet', className: 'admin-sheet', label: 'All startups', html: `
    <header class="modal-head"><div><h2>All startups</h2><p class="small muted admin-total">Loading…</p></div>${closeButton()}</header>
    <div class="admin-tools">
      <label class="source-search">${icon('search')}<input class="bare" type="search" name="search" placeholder="Name, domain, city or sector" aria-label="Search startups" autocomplete="off" autofocus></label>
      <select class="select" name="status" aria-label="Status"><option value="">Every status</option></select>
      <select class="select" name="sort" aria-label="Sort"><option value="newest">Newest</option><option value="active">Recently active</option><option value="score">Score</option><option value="name">Name</option></select>
      <a class="btn sm" data-csv>${icon('file')}CSV</a>
    </div>
    <div class="modal-body admin-body"><ul class="admin-list"></ul><button class="btn ghost admin-more" hidden>Load more</button></div>` });
  const $ = (s) => layer.panel.querySelector(s);
  const list = $('.admin-list');
  const more = $('.admin-more');
  let rows = [];
  let total = 0;
  let ticket = 0;

  const params = (offset) => new URLSearchParams({ search: $('[name=search]').value, status: $('[name=status]').value, sort: $('[name=sort]').value, offset, limit: 100 });
  async function load(reset) {
    const mine = ++ticket;
    if (reset) { rows = []; list.innerHTML = '<li class="card skeleton" style="height:64px"></li>'.repeat(4); }
    more.disabled = true;
    try {
      const data = await get('/admin/startups?' + params(rows.length));
      if (mine !== ticket) return;
      total = data.total;
      rows = rows.concat(data.rows);
      const select = $('[name=status]');
      if (select.options.length === 1) for (const s of data.statuses) select.add(new Option(`${label(s.status)} (${s.n})`, s.status));
      list.innerHTML = rows.length ? rows.map(rowHtml).join('') : '<li class="empty"><h3>No startups match</h3><p>Try another search or status.</p></li>';
      $('.admin-total').textContent = `${total.toLocaleString()} ${total === 1 ? 'startup' : 'startups'}${rows.length < total ? `, showing ${rows.length.toLocaleString()}` : ''}`;
      more.hidden = rows.length >= total;
      const csv = params(0); csv.delete('offset'); csv.delete('limit');
      $('[data-csv]').href = '/api/admin/startups.csv?' + csv;
    } catch (error) { if (mine === ticket) { list.innerHTML = ''; fail(error); } }
    finally { more.disabled = false; }
  }
  let timer;
  $('[name=search]').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(true), 250); });
  $('[name=status]').onchange = () => load(true);
  $('[name=sort]').onchange = () => load(true);
  more.onclick = () => load(false);
  load(true);
}
