// Live research feed: the searches the agent runs, the pages it finds and what it learns,
// arriving one at a time. Between real events a quiet "thinking" line describes what the
// current step is doing, so a long model call never looks like a stalled screen.
import { esc, motionOk } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

const KIND = {
  query: ['search', 'Searching'], page: ['globe', 'Found'], fact: ['sparkle', 'Noted'], repo: ['code', 'Repository'],
  read: ['file', 'Reading'], found: ['check', 'Learned'], skills: ['bolt', 'Skills'],
};
// What each step is doing while it waits on the network or the model.
const THINK = {
  search: ['Searching the open web', 'Matching results to {name}', 'Setting aside pages about other people', 'Looking for talks and hackathons', 'Checking press and blog mentions', 'Collecting links worth reading'],
  read: ['Skimming README files', 'Noting languages and stacks', 'Following links from your pages', 'Looking at what you shipped recently'],
  brief: ['Cross-checking facts against sources', 'Grouping projects and experience', 'Pulling out what you do best', 'Citing a source for every fact', 'Writing your summary'],
};
const MAX = 6;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function mark(f) {
  const h = String(f.host || '');
  if (h === 'github.com') return icon('github');
  if (/linkedin\.com$/.test(h)) return icon('linkedin');
  if (h && ['page', 'read', 'fact'].includes(f.kind)) return `<img src="/company-logos/${esc(h)}" alt="" onerror="this.outerHTML=this.dataset.f" data-f="${esc(icon(KIND[f.kind][0]))}">`;
  return icon((KIND[f.kind] || KIND.fact)[0]);
}

export function researchFeed(el, { name = '' } = {}) {
  el.innerHTML = `<div class="rfeed"><div class="rfeed-head"><span class="rfeed-live"><i></i><span>Live</span></span><span class="rfeed-stats"></span></div>
    <ol class="rfeed-list" aria-live="polite"></ol><div class="rfeed-think" aria-hidden="true"><span class="rf-dots"><i></i><i></i><i></i></span><span class="rf-think-text"></span></div></div>`;
  const root = el.firstElementChild;
  const list = root.querySelector('.rfeed-list');
  const thinkText = root.querySelector('.rf-think-text');
  const stats = root.querySelector('.rfeed-stats');
  const shown = new Set();
  const queue = [];
  let draining = false;
  let lastAt = 0;
  let step = 'search';
  let running = true;
  let turn = 0;
  let stopped = false;

  function think() {
    if (stopped) return;
    const idle = Date.now() - lastAt > 2200;
    root.classList.toggle('idle', running && idle);
    if (!running || !idle) return;
    const lines = THINK[step] || THINK.search;
    const next = lines[turn++ % lines.length].replace('{name}', name || 'you');
    thinkText.classList.remove('swap');
    void thinkText.offsetWidth;
    thinkText.textContent = next;
    thinkText.classList.add('swap');
  }
  const timer = setInterval(think, 2400);

  function type(node, text) {
    if (!motionOk()) { node.textContent = text; return; }
    let i = 0;
    node.classList.add('typing');
    const t = setInterval(() => {
      i = Math.min(text.length, i + Math.max(1, Math.round(text.length / 18)));
      node.textContent = text.slice(0, i);
      if (i >= text.length) { clearInterval(t); node.classList.remove('typing'); }
    }, 28);
  }

  function add(f) {
    const [, label] = KIND[f.kind] || KIND.fact;
    const li = document.createElement('li');
    li.className = 'rf-item k-' + f.kind;
    li.innerHTML = `<span class="rf-icon">${mark(f)}</span><span class="rf-body"><span class="rf-label">${label}${f.host && f.kind !== 'query' ? ` · <span>${esc(f.host)}</span>` : ''}</span>
      <span class="rf-text"></span>${f.detail ? `<span class="rf-detail">${esc(f.detail)}</span>` : ''}</span>`;
    const text = li.querySelector('.rf-text');
    if (f.kind === 'skills') text.innerHTML = f.text.split(/,\s*/).map((s, i) => `<em style="--i:${i}">${esc(s)}</em>`).join('');
    else if (f.kind === 'query') type(text, f.text);
    else text.textContent = f.text;
    list.append(li);
    const live = [...list.children].filter((c) => !c.classList.contains('out'));
    for (const old of live.slice(0, Math.max(0, live.length - MAX))) {
      old.classList.add('out');
      setTimeout(() => old.remove(), 320);
    }
    lastAt = Date.now();
    root.classList.remove('idle');
  }

  // A burst of results is spaced out so each item lands on its own.
  async function drain() {
    draining = true;
    while (queue.length && !stopped) {
      add(queue.shift());
      await wait(queue.length > 8 ? 110 : 260);
    }
    draining = false;
  }

  return {
    update(r) {
      if (!r || stopped) return;
      running = Boolean(r.running);
      step = r.steps?.find((s) => s.state === 'active')?.id || step;
      for (const f of r.feed || []) {
        if (shown.has(f.id)) continue;
        shown.add(f.id);
        queue.push(f);
      }
      if (queue.length && !draining) drain();
      const pages = r.pages?.length || 0;
      const facts = (r.feed || []).filter((f) => ['fact', 'found', 'repo'].includes(f.kind)).length;
      stats.textContent = [pages && `${pages} page${pages === 1 ? '' : 's'}`, facts && `${facts} finding${facts === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
      root.classList.toggle('done', !running);
      if (running && !lastAt) { lastAt = Date.now() - 2000; setTimeout(think, 250); }
    },
    stop() { stopped = true; clearInterval(timer); },
  };
}
