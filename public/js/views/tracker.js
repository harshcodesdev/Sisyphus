// Tracker: two kanban boards, applications (saved jobs) and cold outreach (founders you wrote to).
// Cards drag between stages; every move animates from where the card was (FLIP).
import { esc, swap, safeUrl, motionOk } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, ago, fail, toast } from '../lib/ui.js';
import { get, put } from '../lib/api.js';
import { segmentedHtml, bindSegmented } from '../components/segmented.js';

const BOARDS = { jobs: 'Applications', outreach: 'Cold outreach' };
const TONE = { Saved: '', Applied: 'blue', Interview: 'gold', Offer: 'green', Closed: 'muted', 'To contact': '', Contacted: 'blue', 'Follow up': 'gold', Replied: 'green' };

const cardKey = (c) => `${c.id}:${c.channel || ''}`;

function cardHtml(kind, c, stages) {
  const href = kind === 'jobs' ? safeUrl(c.url) : `#founders/${c.companyId}`;
  return `<article class="kcard" draggable="true" data-key="${esc(cardKey(c))}">
    <div class="kcard-top">${logo({ name: c.subtitle || c.title, logo: c.logo }, 'sm')}<span class="kcard-company">${esc(c.subtitle || '')}</span>
      ${c.channel && c.channel !== 'Email' ? `<span class="badge outline">${icon('linkedin')}DM</span>` : ''}</div>
    ${kind === 'jobs' && !c.url ? `<span class="kcard-title">${esc(c.title)}</span>` : `<a class="kcard-title" href="${esc(href)}" draggable="false" ${kind === 'jobs' ? 'target="_blank" rel="noopener noreferrer"' : ''}>${esc(c.title)}</a>`}
    ${c.location ? `<span class="small muted">${esc(c.location)}</span>` : ''}
    <div class="kcard-foot"><span>${icon('clock')}${esc(ago(c.updatedAt))}</span>
      <label class="kcard-move" title="Move to stage"><span>${esc(c.stage)}</span>${icon('down')}<select aria-label="Move ${esc(c.title)} to stage">${stages.map((s) => `<option ${s === c.stage ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label></div>
  </article>`;
}

export async function trackerView({ root, id, isCurrent }) {
  let kind = BOARDS[id] ? id : 'jobs';
  await swap(root, `<div class="page"><header class="page-head row-between"><div><h1 class="display">Tracker</h1>
      <p class="muted">Drag a card to another stage, or use its stage menu. Replies from Gmail move founders to Replied on their own.</p></div>
      ${segmentedHtml(Object.entries(BOARDS), kind, 'board')}</header>
    <div id="boardEmpty"></div><div id="board" class="board"></div></div>`);
  const boardEl = root.querySelector('#board');
  const emptyEl = root.querySelector('#boardEmpty');
  let data, entering = true, loads = 0;

  async function load() {
    const ticket = ++loads;
    emptyEl.innerHTML = '';
    boardEl.innerHTML = Array.from({ length: 5 }, (_, i) => `<div class="kcol"><div class="skeleton" style="height:20px;width:55%"></div>${'<div class="skeleton" style="height:92px;border-radius:14px"></div>'.repeat(Math.max(0, 2 - (i >> 1)))}</div>`).join('');
    const next = await get('/tracking/' + kind);
    if (!isCurrent() || ticket !== loads) return;
    data = next; entering = true; draw();
  }

  // Columns fade in on load only; later redraws keep them still so FLIP can move the cards.
  function draw() {
    const counts = Object.fromEntries(data.stages.map((s) => [s, data.cards.filter((c) => c.stage === s)]));
    boardEl.classList.toggle('is-empty', !data.cards.length);
    boardEl.innerHTML = data.stages.map((stage, i) => `<section class="kcol${entering ? ' enter' : ''}" data-stage="${esc(stage)}" style="--i:${i}">
        <header><span class="kdot ${TONE[stage] || ''}"></span><b>${esc(stage)}</b><span class="kcount">${counts[stage].length}</span></header>
        <div class="kcards" data-hint="${data.cards.length ? 'Drop here' : ''}">${counts[stage].map((c) => cardHtml(kind, c, data.stages)).join('')}</div>
      </section>`).join('');
    emptyEl.innerHTML = data.cards.length ? '' : `<div class="board-empty card${entering ? ' enter' : ''}">${icon(kind === 'jobs' ? 'briefcase' : 'mail')}<div><h3>Nothing tracked yet</h3>
      <p class="muted">${kind === 'jobs' ? 'Save openings from Jobs and they land in Saved.' : 'Founders appear here once you email them or save them.'}</p></div>
      <a class="btn" href="${kind === 'jobs' ? '#jobs' : '#founders'}">${kind === 'jobs' ? 'Browse jobs' : 'See founders'}${icon('arrow')}</a></div>`;
    entering = false;
  }

  // FLIP: remember where every card is, change the DOM, then animate from old to new positions.
  function flip(change) {
    const before = new Map([...boardEl.querySelectorAll('.kcard')].map((el) => [el.dataset.key, el.getBoundingClientRect()]));
    const counts = [...boardEl.querySelectorAll('.kcount')].map((el) => el.textContent);
    change();
    if (!motionOk()) return;
    for (const el of boardEl.querySelectorAll('.kcard')) {
      const was = before.get(el.dataset.key);
      if (!was) continue;
      const now = el.getBoundingClientRect();
      const dx = was.left - now.left, dy = was.top - now.top;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
    boardEl.querySelectorAll('.kcount').forEach((el, i) => {
      if (el.textContent !== counts[i]) el.animate([{ transform: 'scale(1.3)', background: 'var(--lime)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.34,1.4,.64,1)' });
    });
  }

  async function move(key, stage) {
    const card = data.cards.find((c) => cardKey(c) === key);
    if (!card || card.stage === stage) return;
    const previous = card.stage;
    flip(() => { card.stage = stage; card.updatedAt = new Date().toISOString(); data.cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); draw(); });
    try {
      await put(`/tracking/${kind}/${card.id}`, { stage, channel: card.channel });
      if (stage === 'Offer') toast('Congratulations on the offer');
    } catch (error) {
      flip(() => { card.stage = previous; draw(); });
      fail(error);
    }
  }

  let dragging = null;
  boardEl.addEventListener('dragstart', (e) => {
    const el = e.target.closest('.kcard');
    if (!el) return;
    dragging = el.dataset.key;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragging);
    requestAnimationFrame(() => { el.classList.add('dragging'); boardEl.classList.add('dragging'); });
  });
  boardEl.addEventListener('dragend', (e) => {
    e.target.closest('.kcard')?.classList.remove('dragging');
    for (const col of boardEl.querySelectorAll('.kcol.over')) col.classList.remove('over');
    boardEl.classList.remove('dragging');
    dragging = null;
  });
  boardEl.addEventListener('dragleave', (e) => {
    const col = e.target.closest('.kcol');
    if (col && !col.contains(e.relatedTarget)) col.classList.remove('over');
  });
  boardEl.addEventListener('dragover', (e) => {
    const col = e.target.closest('.kcol');
    if (!col || !dragging) return;
    e.preventDefault();
    for (const other of boardEl.querySelectorAll('.kcol.over')) if (other !== col) other.classList.remove('over');
    col.classList.add('over');
  });
  boardEl.addEventListener('drop', (e) => {
    const col = e.target.closest('.kcol');
    if (!col || !dragging) return;
    e.preventDefault();
    col.classList.remove('over');
    move(dragging, col.dataset.stage);
  });
  // Touch and keyboard: the stage menu on each card.
  boardEl.addEventListener('change', (e) => {
    const select = e.target.closest('.kcard-move select');
    if (select) move(select.closest('.kcard').dataset.key, select.value);
  });

  bindSegmented(root.querySelector('[data-segmented=board]'), (v) => {
    kind = v;
    history.replaceState(null, '', '#tracker/' + v);
    load().catch(fail);
  });
  await load();
}
