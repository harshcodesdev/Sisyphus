// Slide-to-send, in the spirit of the old iPhone unlock: a shimmering label, a knob that
// follows the finger, springs back if released early, and settles into a confirmed state.
// Tapping the track nudges the knob as a hint. Keyboard: arrows move it, End completes, Home resets.
import { icon } from '../lib/icons.js';
import { esc, motionOk } from '../lib/dom.js';

export function swipeHtml(label = 'slide to send', disabled = false) {
  return `<div class="swipe" role="slider" tabindex="${disabled ? -1 : 0}" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-disabled="${disabled}">
    <div class="swipe-fill"></div><span class="swipe-label">${esc(label)}</span>
    <span class="swipe-done">${icon('check')}<b>Sent</b></span>
    <div class="swipe-knob">${icon('arrow')}<span class="spinner"></span></div></div>`;
}

// onComplete must return a promise; resolve to keep the sent state, reject to reset.
export function bindSwipe(root, onComplete) {
  const knob = root.querySelector('.swipe-knob');
  const label = root.querySelector('.swipe-label');
  let pointer = null, start = 0, progress = 0, locked = false, moved = false;
  const travel = () => root.clientWidth - knob.offsetWidth - 8;
  const disabled = () => locked || root.getAttribute('aria-disabled') === 'true';

  function paint(p, animate = false) {
    progress = Math.max(0, Math.min(1, p));
    root.style.setProperty('--p', progress);
    root.classList.toggle('animating', animate);
    root.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
  }
  async function complete() {
    if (locked) return;
    locked = true;
    paint(1, true);
    root.dataset.state = 'sending';
    label.textContent = 'sending';
    navigator.vibrate?.(12);
    try {
      await onComplete();
      root.dataset.state = 'sent';
      root.setAttribute('aria-disabled', 'true');
      root.tabIndex = -1;
    } catch {
      root.dataset.state = '';
      label.textContent = root.getAttribute('aria-label');
      locked = false;
      paint(0, true);
      if (motionOk()) root.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 380, delay: 300 });
    }
  }
  root.addEventListener('pointerdown', (e) => {
    moved = false;
    if (disabled() || e.button !== 0 || !e.target.closest('.swipe-knob')) return;
    pointer = e.pointerId;
    start = e.clientX - progress * travel();
    knob.setPointerCapture(pointer);
    root.classList.add('dragging');
    e.preventDefault();
  });
  knob.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    const next = (e.clientX - start) / travel();
    if (Math.abs(next - progress) > 0.01) moved = true;
    paint(next);
  });
  const release = (e) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    root.classList.remove('dragging');
    if (progress > 0.88) complete();
    else paint(0, true);
  };
  knob.addEventListener('pointerup', release);
  knob.addEventListener('pointercancel', release);
  // A tap on the track (or the knob, without dragging) shows which way to slide.
  root.addEventListener('click', () => {
    if (disabled() || moved || progress) return;
    paint(0.16, true);
    setTimeout(() => { if (!locked && pointer === null) paint(0, true); }, 240);
  });
  root.addEventListener('keydown', (e) => {
    if (disabled()) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { paint(progress + 0.25, true); if (progress >= 1) complete(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'Home') paint(e.key === 'Home' ? 0 : progress - 0.25, true);
    else if (e.key === 'End' || e.key === 'Enter') complete();
    else return;
    e.preventDefault();
  });
  paint(0);
  return { reset() { locked = false; root.dataset.state = ''; label.textContent = root.getAttribute('aria-label'); paint(0, true); } };
}
