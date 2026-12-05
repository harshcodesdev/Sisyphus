// "Paper trail": an airmail envelope to a founder collects a postmark at each stage
// of the outreach, then is posted off and the next envelope slides onto the desk.
import { stage, settle } from './stage.js';

const LETTERS = [
  { to: 'Maya Chen', line: 'Founder, Fieldnote', city: 'HSR Layout, Bengaluru', source: 'INC42', dates: ['02 DEC', '02 DEC', '03 DEC', '05 DEC', '21 DEC'] },
  { to: 'Arjun Rao', line: 'CTO, Tidepool', city: 'Koramangala, Bengaluru', source: 'YOURSTORY', dates: ['04 JAN', '04 JAN', '05 JAN', '06 JAN', '19 JAN'] },
  { to: 'Sara Iqbal', line: 'Co-founder, Loomwell', city: 'Baner, Pune', source: 'HN', dates: ['11 FEB', '12 FEB', '12 FEB', '15 FEB', '02 MAR'] },
];

// Where each postmark lands on the envelope, in percent, and its ink.
const MARKS = [
  { ring: l => `FOUND · ${l.source} ·`, ink: '#2f6b52', left: 4, top: 8, width: 19, turn: -14 },
  { ring: () => 'RESEARCHED · 3 SOURCES ·', ink: '#355f8c', left: 20, top: 4, width: 19, turn: 9 },
  { ring: () => 'INTRODUCED · GMAIL ·', ink: '#234d3f', right: 2, top: 7, width: 33, turn: -5, waves: true },
  { ring: () => 'FOUNDER REPLIED ·', ink: '#8f4a2c', left: 9, bottom: 17, width: 19, turn: 11 },
  { offer: true, ink: '#b23a2a', right: 5, bottom: 8, width: 31, turn: -7 },
];

let uid = 0;
function postmark(mark, letter, index) {
  const date = letter.dates[index];
  if (mark.offer) {
    return `<svg viewBox="0 0 200 84"><g filter="url(#trailInk)" fill="none" stroke="currentColor">
      <rect x="4" y="4" width="192" height="76" rx="7" stroke-width="3.5"/><rect x="11" y="11" width="178" height="62" rx="3" stroke-width="1.4"/>
      <text x="100" y="48" text-anchor="middle" fill="currentColor" stroke="none" class="mark-big">OFFER</text>
      <text x="100" y="65" text-anchor="middle" fill="currentColor" stroke="none" class="mark-small">${date} · LETTER ATTACHED</text></g></svg>`;
  }
  const id = `ring${uid++}`;
  const waves = mark.waves ? '<path d="M118 44q10-7 20 0t20 0t20 0t20 0M118 60q10-7 20 0t20 0t20 0t20 0M118 76q10-7 20 0t20 0t20 0t20 0" stroke-width="2.6"/>' : '';
  return `<svg viewBox="0 0 ${mark.waves ? 210 : 120} 120"><g filter="url(#trailInk)" fill="none" stroke="currentColor">
    <circle cx="60" cy="60" r="54" stroke-width="3"/><circle cx="60" cy="60" r="35" stroke-width="1.6"/>${waves}
    <path id="${id}" d="M60 60m-44 0a44 44 0 1 1 88 0a44 44 0 1 1-88 0" stroke="none"/>
    <text class="mark-ring" fill="currentColor" stroke="none"><textPath href="#${id}" textLength="268">${mark.ring(letter)}</textPath></text>
    <text x="60" y="58" text-anchor="middle" fill="currentColor" stroke="none" class="mark-date">${date.slice(0, 2)}</text>
    <text x="60" y="76" text-anchor="middle" fill="currentColor" stroke="none" class="mark-month">${date.slice(3)}</text></g></svg>`;
}

function init(root) {
  const desk = root.querySelector('.trail-desk');
  const steps = [...root.querySelectorAll('.trail-steps li')];
  const rail = root.querySelector('.trail-rail i');

  function envelope(letter) {
    const slot = document.createElement('div');
    slot.className = 'env-slot';
    slot.innerHTML = `<div class="envelope">
      <div class="env-postage" aria-hidden="true"><img src="/landing/mark.svg" alt=""><span>SISYPHUS</span></div>
      <p class="env-from">From: you, via Sisyphus</p>
      <address><span>To</span><b>${letter.to}</b>${letter.line}<br>${letter.city}</address>
      <span class="env-airmail">PAR AVION · BY AIR MAIL</span></div>`;
    slot.letter = letter;
    return slot;
  }

  function stamp(slot, index, animate) {
    const mark = MARKS[index], el = document.createElement('div');
    el.className = 'env-mark';
    el.style.cssText = `color:${mark.ink};width:${mark.width}%;${['left', 'right', 'top', 'bottom'].filter(k => k in mark).map(k => `${k}:${mark[k]}%`).join(';')};rotate:${mark.turn}deg`;
    el.innerHTML = postmark(mark, slot.letter, index);
    slot.querySelector('.envelope').append(el);
    if (!animate) return;
    el.animate([
      { transform: 'translateY(-34px) scale(1.8)', opacity: 0, easing: 'cubic-bezier(.55,0,.9,.4)' },
      { transform: 'scale(.95)', opacity: .95, offset: .7 },
      { transform: 'none', opacity: .9 },
    ], { duration: 460 });
    setTimeout(() => slot.querySelector('.envelope').animate(
      [{ transform: 'none' }, { transform: 'translateY(4px) scale(.992)' }, { transform: 'none' }], { duration: 240, easing: 'ease-out' }), 320);
  }

  function progress(count) {
    steps.forEach((step, i) => step.classList.toggle('is-done', i < count));
    rail.style.scale = `${Math.max(count - 1, 0) / (steps.length - 1)} 1`;
  }

  function still() {
    const slot = envelope(LETTERS[0]);
    desk.append(slot);
    MARKS.forEach((_, i) => stamp(slot, i, false));
    progress(MARKS.length);
  }

  async function play(wait) {
    let slot = envelope(LETTERS[0]), n = 1;
    desk.append(slot);
    for (;;) {
      await wait(700);
      for (let i = 0; i < MARKS.length; i++) {
        stamp(slot, i, true);
        progress(i + 1);
        await wait(i === MARKS.length - 1 ? 2800 : 1250);
      }
      // Post it off and bring the next letter in.
      const next = envelope(LETTERS[n++ % LETTERS.length]);
      desk.append(next);
      const out = settle(slot, [{ transform: 'none' }, { transform: 'translate(calc(-50vw - 100%),-30px) rotate(-9deg)' }], { duration: 900, easing: 'cubic-bezier(.6,0,.4,1)' });
      await wait(220);
      progress(0);
      await settle(next, [{ transform: 'translate(calc(50vw + 100%),40px) rotate(8deg)' }, { transform: 'none' }], { duration: 900, easing: 'cubic-bezier(.3,.8,.2,1)' });
      await out;
      slot.remove();
      slot = next;
    }
  }

  stage(root, { play, still });
}

const root = document.querySelector('.trail');
if (root) init(root);
