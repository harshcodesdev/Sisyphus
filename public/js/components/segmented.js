// Segmented control whose white thumb slides between options.
import { esc } from '../lib/dom.js';

export const segmentedHtml = (options, value, name) => `<div class="segmented" role="group" data-segmented="${esc(name)}"><span class="thumb"></span>${
  options.map(([v, label]) => `<button type="button" data-value="${esc(v)}" aria-pressed="${v === value}">${esc(label)}</button>`).join('')}</div>`;

export function bindSegmented(root, onChange) {
  const thumb = root.querySelector('.thumb');
  const place = (animate) => {
    const active = root.querySelector('[aria-pressed=true]');
    if (!active) return;
    if (!animate) thumb.style.transition = 'none';
    thumb.style.width = active.offsetWidth + 'px';
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    if (!animate) requestAnimationFrame(() => { thumb.style.transition = ''; });
  };
  root.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-value]');
    if (!button || button.getAttribute('aria-pressed') === 'true') return;
    for (const b of root.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
    place(true);
    onChange(button.dataset.value);
  });
  requestAnimationFrame(() => place(false));
  document.fonts?.ready.then(() => place(false));
}
