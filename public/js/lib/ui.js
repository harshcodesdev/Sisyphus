// Toasts, animated modals and sheets, logos and relative time.
import { esc } from './dom.js';
import { icon } from './icons.js';

// ---- Toasts ----
let toastRoot;
// action: [label, fn] adds a button (for example Undo) that runs fn and closes the toast.
export function toast(message, { error = false, ms = 3800, action = null } = {}) {
  toastRoot ||= Object.assign(document.body.appendChild(document.createElement('div')), { className: 'toasts', role: 'status' });
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.innerHTML = icon(error ? 'x' : 'check') + `<span>${esc(message)}</span>${action ? `<button class="toast-action">${esc(action[0])}</button>` : ''}`;
  toastRoot.append(el);
  const leave = () => {
    if (el.classList.contains('leaving')) return;
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  };
  el.querySelector('.toast-action')?.addEventListener('click', () => { action[1](); leave(); });
  setTimeout(leave, action ? Math.max(ms, 6000) : ms);
}
export const fail = (error) => toast(error?.message || String(error), { error: true, ms: 6000 });

// ---- Modals and sheets: both open and close are animated, Escape and backdrop close them. ----
const stack = [];
export function openLayer({ kind = 'modal', html, label = 'Dialog', onClose, className = '' }) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const panel = document.createElement('section');
  panel.className = `${kind} ${className}`;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-label', label);
  panel.tabIndex = -1;
  panel.innerHTML = html;
  const previous = document.activeElement;
  document.body.append(overlay, panel);
  document.documentElement.style.overflow = 'hidden';
  let closed = false;
  const layer = {
    panel,
    close() {
      if (closed) return;
      closed = true;
      stack.splice(stack.indexOf(layer), 1);
      overlay.classList.add('leaving');
      panel.classList.add('leaving');
      panel.addEventListener('animationend', () => { overlay.remove(); panel.remove(); }, { once: true });
      setTimeout(() => { overlay.remove(); panel.remove(); }, 400);
      if (!stack.length) document.documentElement.style.overflow = '';
      previous?.focus?.({ preventScroll: true });
      onClose?.();
    },
  };
  stack.push(layer);
  overlay.onclick = () => layer.close();
  panel.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) layer.close(); });
  requestAnimationFrame(() => (panel.querySelector('[autofocus]') || panel).focus({ preventScroll: true }));
  return layer;
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length) stack.at(-1).close(); });
// Navigation closes every open modal and sheet, so none survives onto the next page.
export const closeAllLayers = () => { for (const layer of [...stack].reverse()) layer.close(); };

export const closeButton = () => `<button class="btn ghost icon-only close-x" data-close aria-label="Close">${icon('x')}</button>`;

export function confirmDialog({ title, body, confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let result = false;
    const layer = openLayer({
      label: title,
      onClose: () => resolve(result),
      html: `<div class="modal-head"><h2>${esc(title)}</h2>${closeButton()}</div><div class="modal-body"><p class="muted">${esc(body)}</p></div>
        <div class="modal-foot"><button class="btn" data-close autofocus>Cancel</button><button class="btn ${danger ? 'danger solid' : 'primary'}" data-ok>${esc(confirm)}</button></div>`,
    });
    layer.panel.querySelector('[data-ok]').onclick = () => { result = true; layer.close(); };
  });
}

// ---- Logos ----
const hue = (name = '') => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
export function logo(company, size = '') {
  const name = company?.name || company?.company || '?';
  const src = company?.logo;
  return `<span class="logo ${size}" style="--h:${hue(name)}" aria-hidden="true">${esc(name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase())}${src
    ? `<img src="${esc(src)}" alt="" loading="lazy" onload="this.classList.add('loaded')" onerror="this.remove()">` : ''}</span>`;
}

// Overlapping company logos. Each one names its company on hover or focus.
export function logoStack(companies, tilts = [-6, 4, -3, 5, -4]) {
  return `<div class="logo-stack">${companies.map((c, i) => {
    const name = c?.name || c?.company || '';
    return `<span class="stack-item" tabindex="0" role="img" aria-label="${esc(name)}" data-tip="${esc(name)}" style="--r:${tilts[i % tilts.length]}deg;--i:${i}">${logo(c)}</span>`;
  }).join('')}</div>`;
}

export function avatar(person, size = 36) {
  const name = person?.name || person?.email || '?';
  // Known people without a photo get their initial; only an anonymous guest gets the default picture.
  const src = person?.picture || (person?.guest && !person?.name ? '/profile.png' : '');
  const initial = esc(name.slice(0, 1).toUpperCase());
  return `<span class="avatar" style="--s:${size}px">${src
    ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" data-initial="${initial}" onerror="this.replaceWith(this.dataset.initial)">` : initial}</span>`;
}

// ---- Time ----
export function ago(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  const d = Math.floor(s / 86400);
  return d < 30 ? d + 'd ago' : new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
export const clock = (sec) => Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0');
