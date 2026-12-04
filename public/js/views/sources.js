// Sources: where openings and startups come from. Grouped, each toggleable, runnable on demand,
// with a live feed of what is being fetched right now.
import { esc, swap, busy, plural, host } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, ago, fail, toast } from '../lib/ui.js';
import { get, post, patch, del } from '../lib/api.js';
import { on } from '../lib/stream.js';
import { state } from '../state.js';
import { openStartupsAdmin } from './admin-startups.js';

const KIND = { ats: 'Careers page', rss: 'RSS feed' };
const GROUP_NOTE = {
  boards: 'Startup careers pages, read directly. The most reliable openings.',
  feeds: 'Job feeds and aggregators, filtered to startups in India and remote.',
  companies: 'Directories used to discover startups and their founders.',
};
let stopLive = [];

// "CRED · Bengaluru" reads as "CRED" inside a group that is already about Bengaluru boards.
const shortName = (s) => s.kind === 'bengaluru' ? s.name.replace(/\s·\sBengaluru$/, '') : s.name;
const cadence = (min) => !min ? '' : min < 60 ? `every ${min} min` : min === 60 ? 'hourly' : min < 1440 ? `every ${Math.round(min / 60)}h` : 'daily';

const statusOf = (s) => s.running ? ['running', 'Fetching now']
  : !s.enabled ? ['off', 'Off'] : s.status === 'error' ? ['error', 'Last run failed']
  : s.status === 'deferred' ? ['idle', 'Rate limited, retrying soon']
  : s.lastRun ? ['ok', `Ran ${ago(s.lastRun)}`] : ['idle', 'Not run yet'];

function sourceRow(s) {
  const [tone, label] = statusOf(s);
  const meta = [s.found ? plural(s.found, 'opening') : '', s.enabled ? cadence(s.cadence) : '', s.custom ? KIND[s.kind] || '' : ''].filter(Boolean);
  return `<div class="source ${s.enabled ? '' : 'off'}" data-id="${esc(s.id)}">
    ${logo({ name: shortName(s), logo: s.logo }, 'sm')}
    <div class="source-main"><b>${esc(shortName(s))}</b>
      <span class="small muted" ${s.status === 'error' && s.error ? `title="${esc(s.error)}"` : ''}><span class="status ${tone}"><i></i>${esc(label)}</span>${meta.map((m) => ` · ${esc(m)}`).join('')}</span></div>
    <div class="source-actions">
      ${s.url ? `<a class="btn ghost icon-only sm" href="${esc(s.url)}" target="_blank" rel="noopener" aria-label="Open ${esc(s.name)}" title="Open page">${icon('external')}</a>` : ''}
      ${s.custom ? `<button class="btn ghost icon-only sm" data-remove aria-label="Remove ${esc(s.name)}" title="Remove">${icon('trash')}</button>` : ''}
      <button class="btn ghost icon-only sm" data-run aria-label="Run ${esc(s.name)} now" title="Run now" ${s.enabled && !s.running ? '' : 'disabled'}>${s.running ? '<span class="spinner"></span>' : icon('play')}</button>
      <input type="checkbox" class="switch" data-toggle aria-label="${esc(s.name)} enabled" ${s.enabled ? 'checked' : ''}>
    </div></div>`;
}

const time = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const feedLine = (a) => `<li class="feed-line ${a.type === 'error' ? 'error' : ''}"><span class="faint">${esc(time(a.ts))}</span><span>${esc(a.msg)}</span></li>`;

export async function sourcesView({ root, isCurrent }) {
  for (const stop of stopLive) stop();
  stopLive = [];
  await swap(root, `<div class="page sources-page"><header class="page-head row-between"><div><h1 class="display">Sources</h1>
      <p class="muted">Choose where openings come from. Each source runs on its own schedule, and you can run any of them now.</p></div>
      <span class="row-gap">${state.me?.admin ? `<button class="btn" data-admin-startups>${icon('box')}All startups</button>` : ''}<button class="btn primary" data-scan>${icon('refresh')}Run all now</button></span></header>
    <div class="sources-layout"><div class="sources-col">
        <div class="sources-tools"><label class="source-search">${icon('search')}<input class="bare" type="search" placeholder="Filter sources" aria-label="Filter sources" autocomplete="off"></label>
          <span class="small muted sources-summary"></span></div>
        <div id="groups">${'<div class="card skeleton" style="height:76px"></div>'.repeat(3)}</div></div>
      <aside class="card live-feed"><div class="card-head"><span><i class="dot-live idle"></i>Live activity</span><span class="small muted feed-state">Idle</span></div>
        <ul class="now"></ul><ul class="feed"></ul></aside></div></div>`);
  let data = await get('/sources');
  if (!isCurrent()) return;
  const groupsEl = root.querySelector('#groups');
  const open = new Set(['boards']);
  const showOff = new Set();
  let query = '';

  const matches = (s) => !query || `${s.name} ${s.url || ''}`.toLowerCase().includes(query);
  function groupBody(key) {
    const list = data.sources.filter((s) => s.group === key && matches(s));
    if (query) return list.length ? list.map(sourceRow).join('') : '<p class="small faint group-empty">No matching sources</p>';
    const enabled = list.filter((s) => s.enabled);
    const off = list.filter((s) => !s.enabled);
    const more = showOff.has(key);
    return enabled.map(sourceRow).join('') + (off.length ? `<button class="more-sources" data-more aria-expanded="${more}">${icon('down')}${more ? 'Hide' : 'Show'} ${off.length} turned off</button>
      <div class="collapse ${more ? 'open' : ''}"><div>${off.map(sourceRow).join('')}</div></div>` : '');
  }
  function groupHead(key, title) {
    const list = data.sources.filter((s) => s.group === key);
    const count = list.filter((s) => s.enabled).length;
    const found = list.reduce((n, s) => n + s.found, 0);
    return `<button class="group-toggle" aria-expanded="${open.has(key) || Boolean(query)}">${icon('down')}<span><b>${esc(title)}</b>
        <span class="small muted">${count} of ${list.length} on${found ? ` · ${plural(found, 'opening')}` : ''}</span></span></button>
      <input type="checkbox" class="switch" data-group-toggle aria-label="All ${esc(title)}" ${count ? 'checked' : ''}>`;
  }
  function summary() {
    const count = data.sources.filter((s) => s.enabled).length;
    const found = data.sources.reduce((n, s) => n + s.found, 0);
    root.querySelector('.sources-summary').textContent = `${count} of ${data.sources.length} on${found ? ` · ${plural(found, 'opening')} found` : ''}`;
  }

  function draw(animate) {
    summary();
    groupsEl.innerHTML = Object.entries(data.groups).map(([key, title], i) => {
      if (!data.sources.some((s) => s.group === key)) return '';
      const isOpen = open.has(key) || Boolean(query);
      return `<section class="card group ${animate ? 'enter' : ''}" data-group="${key}" style="--i:${i}">
        <header class="group-head">${groupHead(key, title)}</header>
        <div class="collapse ${isOpen ? 'open' : ''}"><div><p class="small faint group-note">${esc(GROUP_NOTE[key] || '')}</p>
          <div class="sources">${groupBody(key)}</div></div></div></section>`;
    }).join('') + `<form class="card add-source ${animate ? 'enter' : ''}" style="--i:4"><span class="add-icon">${icon('plus')}</span>
        <input class="bare" name="url" placeholder="Add a careers page (Greenhouse, Lever, Ashby) or RSS feed" required autocomplete="off" aria-label="Source URL">
        <button class="btn sm brand">Add</button></form>`;
  }
  // Refresh in place: counts and rows update without replaying entrance animations.
  // Toggling a single source keeps rows where they are; only counts change until the next full redraw.
  function redrawGroup(key, rows) {
    const el = groupsEl.querySelector(`.group[data-group="${key}"]`);
    if (!el) return draw(false);
    el.querySelector('.group-head').innerHTML = groupHead(key, data.groups[key]);
    if (rows) el.querySelector('.sources').innerHTML = groupBody(key);
    summary();
  }
  draw(true);
  const refresh = async (rows = true) => {
    data = await get('/sources');
    if (isCurrent()) for (const key of Object.keys(data.groups)) redrawGroup(key, rows);
  };
  let refreshTimer;
  const soon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refresh(false), 600); };
  const setOpen = (button, isOpen) => {
    button.setAttribute('aria-expanded', String(isOpen));
    button.nextElementSibling?.classList.toggle('open', isOpen);
  };

  root.querySelector('.source-search input').addEventListener('input', (e) => {
    query = e.target.value.trim().toLowerCase();
    draw(false);
  });
  groupsEl.addEventListener('click', async (e) => {
    const toggle = e.target.closest('.group-toggle');
    if (toggle && !query) {
      const group = toggle.closest('.group');
      const isOpen = !open.has(group.dataset.group);
      if (isOpen) open.add(group.dataset.group); else open.delete(group.dataset.group);
      toggle.setAttribute('aria-expanded', String(isOpen));
      group.querySelector(':scope > .collapse').classList.toggle('open', isOpen);
    }
    const more = e.target.closest('[data-more]');
    if (more) {
      const key = more.closest('.group').dataset.group;
      const isOpen = !showOff.has(key);
      if (isOpen) showOff.add(key); else showOff.delete(key);
      setOpen(more, isOpen);
      more.lastChild.textContent = `${isOpen ? 'Hide' : 'Show'} ${more.lastChild.textContent.replace(/^(Hide|Show) /, '')}`;
    }
    const row = e.target.closest('.source');
    if (!row) return;
    const s = data.sources.find((x) => x.id === row.dataset.id);
    if (e.target.closest('[data-run]')) {
      s.running = true;
      row.outerHTML = sourceRow(s);
      try {
        const r = await post(`/sources/${encodeURIComponent(s.id)}/run`);
        if (r?.error) toast(`${shortName(s)}: ${r.error}`, { error: true });
        else if (!r?.skipped) toast(`${shortName(s)}: ${r?.fresh ? plural(r.fresh, 'new opening') : 'no new openings'}`);
      } catch (error) { fail(error); }
      refresh();
    }
    if (e.target.closest('[data-remove]')) {
      try { await del('/sources/' + encodeURIComponent(s.id)); row.classList.add('removing'); setTimeout(refresh, 260); }
      catch (error) { fail(error); }
    }
  });
  groupsEl.addEventListener('change', async (e) => {
    if (e.target.matches('[data-toggle]')) {
      const row = e.target.closest('.source');
      const s = data.sources.find((x) => x.id === row.dataset.id);
      // Update in place so the switch keeps its own transition.
      const apply = (enabled) => {
        s.enabled = enabled;
        e.target.checked = enabled;
        row.classList.toggle('off', !enabled);
        row.querySelector('[data-run]').disabled = !enabled || s.running;
        const [tone, label] = statusOf(s);
        row.querySelector('.status').className = 'status ' + tone;
        row.querySelector('.status').lastChild.textContent = label;
      };
      apply(e.target.checked);
      try { await patch('/sources/' + encodeURIComponent(s.id), { enabled: s.enabled }); soon(); }
      catch (error) { apply(!s.enabled); fail(error); }
    }
    if (e.target.matches('[data-group-toggle]')) {
      const group = e.target.closest('.group').dataset.group;
      try { await patch('/sources', { group, enabled: e.target.checked }); await refresh(); }
      catch (error) { e.target.checked = !e.target.checked; fail(error); }
    }
  });
  groupsEl.addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    busy(form.querySelector('button'), async () => {
      try {
        const r = await post('/sources', { url: form.url.value });
        toast(`Added ${host(form.url.value) || 'source'}: ${plural(r.found, 'item')}, ${r.fresh} new`);
        form.reset();
        await refresh();
      } catch (error) { fail(error); }
    }, 'Checking');
  });
  root.querySelector('[data-admin-startups]')?.addEventListener('click', openStartupsAdmin);
  root.querySelector('[data-scan]').onclick = (e) => busy(e.currentTarget, async () => {
    try { await post('/scan'); toast('Running every enabled source'); } catch (error) { fail(error); }
  }, 'Starting');

  // Live feed: sources fetching right now on top, then the recent log with streamed entries.
  const feed = root.querySelector('.feed');
  const now = root.querySelector('.now');
  const drawNow = () => {
    const running = data.sources.filter((x) => x.running);
    const shown = new Set([...now.children].map((li) => li.dataset.id));
    for (const li of now.querySelectorAll('li:not(.leaving)')) {
      if (running.some((x) => x.id === li.dataset.id)) continue;
      li.classList.add('leaving');
      setTimeout(() => li.remove(), 260);
    }
    for (const s of running) if (!shown.has(s.id)) {
      now.insertAdjacentHTML('beforeend', `<li data-id="${esc(s.id)}"><span class="spinner"></span><span>Fetching <b>${esc(shortName(s))}</b></span>${s.url ? `<span class="faint">${esc(host(s.url))}</span>` : ''}</li>`);
    }
    root.querySelector('.feed-state').textContent = running.length ? `${plural(running.length, 'source')} running` : 'Idle';
    root.querySelector('.live-feed .dot-live').classList.toggle('idle', !running.length);
  };
  drawNow();
  const recent = await get('/activity').catch(() => []);
  if (!isCurrent()) return;
  feed.innerHTML = recent.length ? recent.slice(0, 40).map(feedLine).join('') : '<li class="feed-empty">Fetches show up here as they happen.</li>';
  stopLive.push(on('activity', (a) => {
    if (!isCurrent()) return;
    feed.querySelector('.feed-empty')?.remove();
    feed.insertAdjacentHTML('afterbegin', feedLine(a));
    feed.firstElementChild.classList.add('enter');
    while (feed.children.length > 60) feed.lastElementChild.remove();
  }));
  stopLive.push(on('source', (e) => {
    if (!isCurrent()) return;
    const s = data.sources.find((x) => x.id === e.id);
    if (!s) return;
    s.running = e.status === 'running';
    if (!s.running) {
      s.status = e.status;
      if (e.status !== 'deferred') s.lastRun = new Date().toISOString();
      s.found += e.fresh || 0;
    }
    const row = groupsEl.querySelector(`.source[data-id="${CSS.escape(e.id)}"]`);
    if (row) {
      row.outerHTML = sourceRow(s);
      if (!s.running) groupsEl.querySelector(`.source[data-id="${CSS.escape(e.id)}"]`)?.classList.add('flash');
    }
    drawNow();
    if (!s.running) soon();
  }));
}
