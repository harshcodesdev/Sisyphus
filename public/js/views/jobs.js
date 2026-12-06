// Jobs: openings from startup career boards and hiring feeds, scored against your profile locally.
// Applying here goes through the posting; cold outreach to founders lives on the Founders page.
import { esc, swap, safeUrl, plural } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, ago, toast, fail } from '../lib/ui.js';
import { get, post } from '../lib/api.js';
import { on } from '../lib/stream.js';
import { segmentedHtml, bindSegmented } from '../components/segmented.js';

const prefs = { days: '7', sort: 'match', q: '', remote: false, saved: false };
const PAGE = 40;
const DAY = 86400000;
let stopLive = null;

const level = (score) => (score >= 9 ? 3 : score >= 6 ? 2 : score > 0 ? 1 : 0);
const LEVELS = ['', 'Some overlap', 'Good match', 'Strong match'];
const meter = (score) => {
  const n = level(score);
  return n ? `<span class="match" data-level="${n}" title="${LEVELS[n]} with your profile"><span class="meter"><i></i><i></i><i></i></span>${n > 1 ? `<span>${n === 3 ? 'Strong' : 'Good'}</span>` : ''}</span>` : '';
};

// Feeds list every office and spelling ("Gurugram, HR, IN / Gurugram, Haryana, IN / Remote (IN)"): show one city plus a count.
function place(loc = '') {
  const cities = [...new Set(loc.split(' / ').map((s) => s.trim()).filter((s) => s && !/^remote\b/i.test(s)).map((s) => s.split(',')[0].trim()))];
  if (!cities.length) return loc.match(/remote \(([^,;)]+)/i)?.[1] || '';
  return cities[0] + (cities.length > 1 ? ` +${cities.length - 1}` : '');
}

const savedLink = (stage, cls = '') => `<a class="btn sm saved ${cls}" aria-label="${esc(stage)}, open tracker" href="#tracker/jobs">${icon('check')}<span>${esc(stage)}</span></a>`;

function jobRow(j, i) {
  const where = place(j.location || '');
  return `<article class="job" data-id="${j.id}" style="--i:${i % 20}">
    ${logo(j)}
    <div class="job-main">
      <a class="job-title" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer">${esc(j.title)}${icon('external')}</a>
      <p class="job-meta"><b>${esc(j.company || 'Company not listed')}</b>
        ${where ? `<span title="${esc(j.location)}">${icon('pin')}${esc(where)}</span>` : ''}
        ${j.remote ? `<span class="remote">${icon('globe')}Remote</span>` : ''}
        ${j.employment ? `<span>${esc(j.employment)}</span>` : ''}
        ${j.pay ? `<span class="job-pay" title="${esc(j.pay)}">${esc(j.pay.length > 34 ? j.pay.slice(0, 32).trim() + '…' : j.pay)}</span>` : ''}
        <span title="${j.approximate ? 'Approximate, from when the posting was first seen' : esc(new Date(j.posted).toLocaleString())}">${icon('clock')}${j.approximate ? '~' : ''}${esc(ago(j.posted))}</span></p>
      ${j.summary ? `<p class="job-summary" title="${esc(j.summary)}">${esc(j.summary)}</p>` : ''}
    </div>
    <div class="job-side">${meter(j.score)}
      ${j.stage ? savedLink(j.stage) : `<button class="btn sm" data-save aria-label="Save to tracker">${icon('bookmark')}<span>Save</span></button>`}</div>
  </article>`;
}

const skeleton = () => `<div class="card job-list">${Array.from({ length: 6 }, (_, i) => `<div class="job" style="opacity:${1 - i * 0.13}"><div class="skeleton" style="width:44px;height:44px;border-radius:12px"></div>
  <div class="job-main"><div class="skeleton" style="height:16px;width:${48 - i * 3}%"></div><div class="skeleton" style="height:12px;width:${34 + i * 2}%"></div></div></div>`).join('')}</div>`;

// Newest first reads best in days; best match splits strong matches from the rest.
function sections(shown) {
  if (prefs.sort === 'match') {
    const strong = shown.filter((j) => level(j.score) >= 2);
    const rest = shown.filter((j) => level(j.score) < 2);
    return [[strong.length ? 'Strong matches for you' : '', strong], [strong.length ? 'More openings' : '', rest]];
  }
  const today = new Date().setHours(0, 0, 0, 0);
  const bucket = (j) => { const t = Date.parse(j.posted); return t >= today ? 'Today' : t >= today - DAY ? 'Yesterday' : t >= today - 6 * DAY ? 'This week' : 'Earlier'; };
  const groups = new Map();
  for (const j of shown) groups.set(bucket(j), [...(groups.get(bucket(j)) || []), j]);
  return [...groups];
}

export async function jobsView({ root, isCurrent }) {
  stopLive?.();
  await swap(root, `<div class="page"><header class="page-head row-between"><div><h1 class="display">Jobs</h1>
      <p class="muted">Openings on startup career boards and hiring feeds. Apply on the posting, or save it to track.</p></div>
      <a class="btn" href="#founders">${icon('sparkle')}Write to founders instead</a></header>
    <div class="toolbar card glass">
      <label class="search">${icon('search')}<input id="jobSearch" type="search" placeholder="Search role, company or skill" value="${esc(prefs.q)}" autocomplete="off" aria-label="Search jobs"><kbd>/</kbd></label>
      <div class="filters">
        ${segmentedHtml([['1', '24 hours'], ['7', '7 days'], ['30', '30 days']], prefs.days, 'days')}
        ${segmentedHtml([['match', 'Best match'], ['new', 'Newest']], prefs.sort, 'sort')}
        <button class="chip" data-toggle="remote" aria-pressed="${prefs.remote}">${icon('globe')}Remote</button>
        <button class="chip" data-toggle="saved" aria-pressed="${prefs.saved}">${icon('bookmark')}Saved</button>
      </div>
    </div>
    <button class="new-pill" hidden>${icon('arrow')}<span></span></button>
    <div id="jobList" aria-live="polite">${skeleton()}</div></div>`);

  // Controls work while the first page loads; draw waits for data.
  let data = null;
  let limit = PAGE;
  let request = 0;
  let searchTimer;
  const list = root.querySelector('#jobList');
  const search = root.querySelector('#jobSearch');

  function filtered() {
    return data.jobs.filter((j) => (!prefs.remote || j.remote) && (!prefs.saved || j.stage))
      .sort((a, b) => (prefs.sort === 'match' ? b.score - a.score : 0) || Date.parse(b.posted) - Date.parse(a.posted));
  }
  const filtering = () => prefs.q.trim() || prefs.remote || prefs.saved;

  function draw() {
    if (!data) return;
    const jobs = filtered();
    if (!jobs.length) {
      list.innerHTML = filtering()
        ? `<div class="card empty enter">${icon('search')}<h3>No openings match</h3><p>${prefs.saved ? 'Nothing saved in this window yet.' : 'Try another search, a wider window or fewer filters.'}</p><div class="row-gap center">${prefs.days !== '30' ? '<button class="btn" data-widen>Search 30 days</button>' : ''}<button class="btn" data-clear>Clear filters</button></div></div>`
        : `<div class="card empty enter">${icon('briefcase')}<h3>No openings ${prefs.days === '30' ? 'yet' : 'in this window'}</h3><p>${prefs.days === '30' ? 'Sources are collecting openings now. They appear here live.' : 'Try a wider window. Sources keep collecting in the background.'}</p>
          ${prefs.days === '30' ? `<a class="btn" href="#sources">${icon('sources')}Sources</a>` : '<button class="btn" data-widen>Show 30 days</button>'}</div>`;
      return;
    }
    const shown = jobs.slice(0, limit);
    const strong = jobs.filter((j) => level(j.score) >= 2).length;
    const ranked = prefs.sort === 'match' && data.terms?.length ? `<span>Ranked for ${esc(data.terms.slice(0, 4).join(', '))}</span>` : '';
    let n = 0;
    list.innerHTML = `<p class="count"><span>${plural(jobs.length, 'opening')}${strong ? ` · ${strong} strong ${strong === 1 ? 'match' : 'matches'}` : ''}</span>${ranked}</p>
      ${sections(shown).filter(([, group]) => group.length).map(([title, group]) => `${title ? `<h2 class="section-title">${esc(title)}<span>${group.length}</span></h2>` : ''}
        <div class="card job-list stagger">${group.map((j) => jobRow(j, n++)).join('')}</div>`).join('')}
      ${jobs.length > limit ? `<div class="center"><button class="btn" data-more-jobs>Show ${Math.min(PAGE, jobs.length - limit)} more</button></div>` : ''}`;
  }
  async function reload() {
    clearTimeout(searchTimer);
    const ticket = ++request;
    const { days, q } = prefs;
    if (data) list.classList.add('loading');
    try {
      const next = await get('/jobs?' + new URLSearchParams({ days, q: q.trim() }));
      if (!isCurrent() || ticket !== request || days !== prefs.days || q !== prefs.q) return;
      data = next; limit = PAGE; draw();
    } catch (error) { if (isCurrent() && ticket === request) fail(error); }
    finally { if (ticket === request) list.classList.remove('loading'); }
  }

  bindSegmented(root.querySelector('[data-segmented=days]'), (v) => { prefs.days = v; reload(); });
  list.addEventListener('click', async (e) => {
    const rowEl = e.target.closest('.job');
    const job = rowEl && data.jobs.find((j) => j.id === Number(rowEl.dataset.id));
    const save = e.target.closest('[data-save]');
    if (save && job) {
      save.disabled = true;
      try {
        await post(`/tracking/jobs/${job.id}/save`);
        job.stage = 'Saved';
        save.outerHTML = savedLink('Saved', 'pop');
        toast(`Saved ${job.title} to your applications`);
      } catch (error) { save.disabled = false; fail(error); }
    }
    if (e.target.closest('[data-more-jobs]')) { limit += PAGE; draw(); }
    if (e.target.closest('[data-clear]')) {
      Object.assign(prefs, { q: '', remote: false, saved: false });
      search.value = '';
      for (const chip of root.querySelectorAll('[data-toggle]')) chip.setAttribute('aria-pressed', 'false');
      await reload();
    }
    if (e.target.closest('[data-widen]')) root.querySelector('[data-segmented=days] [data-value="30"]').click();
  });
  reload();
  search.oninput = () => {
    clearTimeout(searchTimer);
    prefs.q = search.value;
    if (data) list.classList.add('loading');
    searchTimer = setTimeout(reload, 180);
  };
  bindSegmented(root.querySelector('[data-segmented=sort]'), (v) => { prefs.sort = v; draw(); });
  for (const chip of root.querySelectorAll('[data-toggle]')) chip.onclick = () => {
    prefs[chip.dataset.toggle] = !prefs[chip.dataset.toggle];
    chip.setAttribute('aria-pressed', String(prefs[chip.dataset.toggle]));
    limit = PAGE; draw();
  };

  // "/" jumps to search from anywhere on the page.
  const onKey = (e) => {
    if (!isCurrent()) { document.removeEventListener('keydown', onKey); return; }
    if (e.key === '/' && !e.target.closest('input,textarea,select,[contenteditable]')) { e.preventDefault(); search.focus(); }
  };
  document.addEventListener('keydown', onKey);

  // New openings found while this page is open.
  const pill = root.querySelector('.new-pill');
  let fresh = 0;
  const offLive = on('source', (e) => {
    if (!isCurrent()) { stopLive(); return; }
    if (e.fresh > 0) { fresh += e.fresh; pill.querySelector('span').textContent = `${plural(fresh, 'new opening')} · Show`; pill.hidden = false; pill.classList.remove('leaving'); }
  });
  stopLive = () => { clearTimeout(searchTimer); offLive(); document.removeEventListener('keydown', onKey); };
  pill.onclick = async () => {
    pill.classList.add('leaving');
    pill.addEventListener('animationend', () => { pill.hidden = true; }, { once: true });
    fresh = 0;
    await reload();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
}
