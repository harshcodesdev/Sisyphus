// "Finding founders" loading state: real startup logos glide through a focus slot, one at a time,
// as if the agent were reading each one, above a checklist that follows the agent's progress.
import { esc, motionOk } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo } from '../lib/ui.js';
import { on } from '../lib/stream.js';

const STEPS = [
  { test: /match/i, label: 'Matching your work against live openings' },
  { test: /rank/i, label: 'Ranking startups that could hire you' },
  { test: /founder|address/i, label: 'Finding the founders to write to' },
];
const VISIBLE = 5;

export function scanDeckHtml(title) {
  return `<div class="ob-finding">
    <div class="scan-deck" aria-hidden="true"><div class="scan-track"></div><span class="scan-lens"></span></div>
    <h1 class="title">${esc(title)}</h1>
    <ol class="rsteps scan-steps">${STEPS.map((s, i) => `<li class="${i ? 'waiting' : 'active'}"><span class="rstate">${i ? '<i></i>' : '<span class="spinner"></span>'}</span>
      <span><b>${esc(s.label)}</b><span class="faint small rdetail"></span></span></li>`).join('')}</ol></div>`;
}

// Starts the motion and the progress. Returns stop().
export function bindScanDeck(root) {
  const track = root.querySelector('.scan-track');
  const steps = [...root.querySelectorAll('.scan-steps li')];
  let companies = [];
  let next = 0;
  let timer = null;
  let current = 0;

  const tile = (c) => `<span class="scan-tile">${logo(c, 'lg')}<small>${esc(c.name)}</small></span>`;
  const take = () => companies[next++ % companies.length];
  const focus = (at = Math.floor(VISIBLE / 2)) => [...track.children].forEach((el, i) => el.classList.toggle('focus', i === at));
  function step() {
    // The incoming tile grows into focus while it slides, so the motion reads as one gesture.
    focus(Math.floor(VISIBLE / 2) + 1);
    // Slide one slot left, then recycle the tile that left onto the end.
    track.classList.add('moving');
    track.style.transform = 'translateX(calc(-1 * var(--slot)))';
    const settle = (e) => {
      // Tiles have their own transitions; only the track's slide ends the step.
      if (e.target !== track || e.propertyName !== 'transform') return;
      track.removeEventListener('transitionend', settle);
      track.classList.remove('moving');
      track.style.transform = '';
      track.firstElementChild.remove();
      track.insertAdjacentHTML('beforeend', tile(take()));
      focus();
    };
    track.addEventListener('transitionend', settle);
  }
  fetch('/featured-startups').then((r) => r.json()).catch(() => []).then((list) => {
    companies = (list.length ? list : [{ name: 'Startup' }]).slice(0, 12);
    while (companies.length < VISIBLE + 1) companies = companies.concat(companies);
    track.innerHTML = Array.from({ length: VISIBLE + 1 }, () => tile(take())).join('');
    focus();
    if (motionOk() && root.isConnected) timer = setInterval(step, 1150);
  });

  // Each agent update moves the checklist forward; it never moves back.
  const mark = (index, detail) => {
    if (index < current) return;
    steps.forEach((li, i) => {
      const state = i < index ? 'done' : i === index ? 'active' : 'waiting';
      if (li.className === state) return;
      li.className = state;
      li.querySelector('.rstate').innerHTML = state === 'done' ? icon('check') : state === 'active' ? '<span class="spinner"></span>' : '<i></i>';
    });
    current = index;
    if (detail) { const d = steps[index].querySelector('.rdetail'); d.textContent = detail; d.classList.remove('tick'); void d.offsetWidth; d.classList.add('tick'); }
  };
  const off = on('agent', (e) => {
    if (e.done) return mark(STEPS.length, '');
    const index = STEPS.findIndex((s) => s.test.test(e.label || ''));
    if (index >= 0) mark(index, e.label === STEPS[index].label ? '' : e.label);
  });
  return () => { clearInterval(timer); off(); };
}
