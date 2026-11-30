export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
export const safeUrl = (value) => (/^https?:\/\//i.test(value || '') ? value : '#');
export const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const firstName = (name = '') => String(name).trim().split(/\s+/)[0] || '';
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

export const motionOk = () => matchMedia('(prefers-reduced-motion: no-preference)').matches;

// Swap a view's content inside a view transition when the browser supports it.
export function swap(element, html) {
  const apply = () => { element.innerHTML = html; };
  if (document.startViewTransition && motionOk() && element.isConnected) return document.startViewTransition(apply).finished.catch(() => {});
  apply();
  return Promise.resolve();
}

export function external(url, label, cls = '') {
  return `<a class="${cls}" href="${esc(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}

// Animate an element's height between two layouts (used for expanding rows).
export function animateHeight(element, change) {
  if (!motionOk()) return change();
  const from = element.getBoundingClientRect().height;
  change();
  const to = element.getBoundingClientRect().height;
  element.animate([{ height: from + 'px', overflow: 'hidden' }, { height: to + 'px', overflow: 'hidden' }], { duration: 280, easing: 'cubic-bezier(.22,1,.36,1)' });
}

// Busy state for a button: spinner, disabled, restored afterwards.
export async function busy(button, work, label) {
  if (!button || button.disabled) return;
  const original = button.innerHTML;
  button.disabled = true;
  button.innerHTML = `<span class="spinner"></span>${label ? esc(label) : original}`;
  try { return await work(); }
  finally { if (button.isConnected) { button.disabled = false; button.innerHTML = original; } }
}
