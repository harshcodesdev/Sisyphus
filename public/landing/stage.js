// A small playhead for scripted landing scenes. Script time only advances while the
// scene is on screen, the tab is visible, motion is allowed and nothing holds it; running Web Animations
// inside the scene pause and resume with it.
export function stage(root, { play, still }) {
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const waiters = [];
  let time = 0, last = 0, frame = 0, visible = false, running = false, started = false, held = false;

  const wait = ms => new Promise(resolve => waiters.push({ at: time + ms, resolve }));

  function tick(now) {
    time += Math.min(now - (last || now), 64);
    last = now;
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].at <= time) waiters.splice(i, 1)[0].resolve();
    }
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    const next = visible && !document.hidden && motion.matches && !held;
    if (next === running) return;
    running = next;
    cancelAnimationFrame(frame);
    last = 0;
    // CSS transitions (hover, tab colours) are UI feedback, not part of the script.
    for (const animation of root.getAnimations({ subtree: true }).filter(a => !(a instanceof CSSTransition))) {
      if (running && animation.playState === 'paused') animation.play();
      if (!running && animation.playState === 'running') animation.pause();
    }
    if (!running) return;
    frame = requestAnimationFrame(tick);
    if (!started) { started = true; play(wait); }
  }

  const control = { hold(on) { held = on; sync(); } };
  if (!motion.matches) { still(); return control; }
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; sync(); }, { threshold: .2 }).observe(root);
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  return control;
}

// Run an animation to its end and keep its final frame as inline style.
export async function settle(el, frames, options) {
  const animation = el.animate(frames, { fill: 'forwards', ...options });
  await animation.finished;
  animation.commitStyles();
  animation.cancel();
}

// FLIP: measure elements, apply a DOM change, then glide each element from its old box.
export function flip(elements, change, options = {}) {
  const before = new Map([...elements].map(el => [el, el.getBoundingClientRect()]));
  change();
  const runs = [];
  for (const [el, box] of before) {
    if (!el.isConnected) continue;
    const now = el.getBoundingClientRect();
    const dx = box.left - now.left, dy = box.top - now.top;
    if (Math.abs(dx) < .5 && Math.abs(dy) < .5) continue;
    const lift = el === options.lifted;
    const frames = lift
      ? [{ transform: `translate(${dx}px,${dy}px)` }, { transform: `translate(${dx / 2}px,${dy / 2 - 14}px) scale(1.07) rotate(-2.5deg)`, boxShadow: '0 18px 30px -10px #1d3a2f59', offset: .45 }, { transform: 'none' }]
      : [{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }];
    runs.push(el.animate(frames, { duration: lift ? 760 : 520, easing: 'cubic-bezier(.3,.7,.2,1)' }).finished);
  }
  return Promise.all(runs);
}
