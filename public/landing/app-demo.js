// Hero preview: the Sisyphus agent at work. It reads your profile, scans fresh
// funding news, matches a startup to your experience, finds the founder and drafts
// a cited introduction. You only approve it; replies and the offer land in the thread.
// The Startups and Jobs tabs are browsable and hold the preview while open.
import { stage, settle } from './stage.js';

const CHIPS = { agents: 'Agent workflows', evals: 'LLM evals', realtime: 'Go · WebSockets', fullstack: 'Next.js · Postgres' };
const SOURCES = [
  ['rss', '#e8833a', '<svg viewBox="0 0 16 16"><path d="M3 3a10 10 0 0 1 10 10M3 7a6 6 0 0 1 6 6" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="4" cy="12" r="1.6" fill="#fff"/></svg>'],
  ['reddit', '#ff5a1f', 'r/'], ['x', '#151515', 'X'], ['linkedin', '#0a66c2', 'in'],
  ['hn', '#ff6600', 'Y'], ['news', '#2f6b52', '₹'], ['blog', '#355f8c', '✎'],
  // Job boards.
  ['wellfound', '#111111', 'W'], ['naukri', '#4a90e2', 'N'], ['indeed', '#2557a7', 'i'], ['instahyre', '#1aa35b', 'IH'],
];
const ICONS = {
  scan: '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="2.4"/><path d="M8 8l4.3-4.3"/>',
  find: '<rect x="2" y="3" width="12" height="10" rx="1.6"/><path d="M5 6.2h6M5 8.8h6M5 11.2h3.4"/>',
  match: '<path d="M6.6 9.4l2.8-2.8M5.6 7.4 4 9a2.4 2.4 0 0 0 3.4 3.4L9 10.8M10.4 8.6 12 7a2.4 2.4 0 0 0-3.4-3.4L7 5.2"/>',
  person: '<circle cx="8" cy="5.6" r="2.7"/><path d="M2.9 14c.6-2.7 2.7-4.2 5.1-4.2s4.5 1.5 5.1 4.2"/>',
  write: '<path d="M3 13l1-3.4 7-7 2.4 2.4-7 7z"/><path d="M9.6 4l2.4 2.4"/>',
  inbox: '<rect x="2" y="3.5" width="12" height="9" rx="1.6"/><path d="M2.6 4.6 8 8.8l5.4-4.2"/>',
};
const icon = name => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;

const SKILLS = { agents: 'agent workflow work', evals: 'LLM eval work', realtime: 'Go and WebSocket work', fullstack: 'Next.js and Postgres work' };

const TEAMS = [
  { name: 'Fieldnote', meta: 'Seed · $4M · Bengaluru', color: '#2f6b52', score: 94, skill: 'agents', source: 'Inc42', pain: 'Voice agent loses context',
    news: 'raised $4M; their crew voice agent loses context mid-call', need: 'their voice agent', person: 'Maya Chen', role: 'Founder',
    body: ['Hi Maya, congrats on ', ["Fieldnote's $4M seed", 'Inc42'], '. Your ', ['crew voice agent dropping context mid-call', 'Inc42'], ' is close to what I shipped: ', ['an agent with persistent memory and human escalation', 'Profile'], '. Could I show you a 10-minute demo?'],
    reply: 'That is exactly our pain right now. Free Thursday?', offer: 'We’d love you on the team. Offer attached!' },
  { name: 'Pallet Labs', meta: 'Pre-seed · $1.2M · Bengaluru', color: '#6d4fd8', score: 96, skill: 'evals', source: 'Tracxn', pain: 'Agent replies break',
    news: 'first engineering hire; agent replies break on every prompt change', need: 'their support agent', person: 'Dev Menon', role: 'Founder',
    body: ['Hi Dev, saw you are ', ['making your first engineering hire', 'Tracxn'], '. You mentioned ', ['agent replies breaking with every prompt change', 'HN'], '. I built ', ['an LLM-as-judge eval suite across 123 scenarios', 'Profile'], '. Happy to walk you through it.'],
    reply: 'Ha, that bug haunts us. Call this week?', offer: 'Here’s your offer. Can’t wait to build together.' },
  { name: 'Tidepool', meta: 'Series A · $11M · Bengaluru', color: '#355f8c', score: 91, skill: 'realtime', source: 'YourStory', pain: 'Live updates lag',
    news: 'Series A; live clinic updates lag as they scale', need: 'their live dashboard', person: 'Arjun Rao', role: 'CTO',
    body: ['Hi Arjun, congrats on the ', ['$11M Series A', 'YourStory'], '. Your blog mentions ', ['live updates lagging as clinics grow', 'Blog'], '. In ', ['ScrrblIX I cut WebSocket payloads 6× with a binary protocol', 'Profile'], ' and would love to compare notes.'],
    reply: 'Neat. Can you walk the team through it Monday?', offer: 'Loved the session. Offer letter attached.' },
  { name: 'Loomwell', meta: 'Bootstrapped · Pune', color: '#9a5b2e', score: 88, skill: 'fullstack', source: 'Hacker News', pain: 'Ops run on spreadsheets',
    news: 'HN post: shop-floor ops still run on spreadsheets', need: 'their ops tooling', person: 'Sara Iqbal', role: 'Co-founder',
    body: ['Hi Sara, I read ', ['your HN post on running ops from spreadsheets', 'HN'], '. I built ', ['an ERP with 30+ workflows and 13 role-based portals', 'Profile'], ' and sketched a version for your shop floor. Could I send it over?'],
    reply: 'Love this. Do you have time for a call tomorrow?', offer: 'We’d like to make you an offer. Details attached.' },
];

const JOBS = [
  { role: 'AI Engineer', team: 'Fieldnote', where: 'Bengaluru', age: '2d', tags: ['Agents', 'TypeScript'] },
  { role: 'Founding Engineer', team: 'Pallet Labs', where: 'Bengaluru', age: '3d', tags: ['LLM evals', 'Python'] },
  { role: 'Backend Engineer', team: 'Tidepool', where: 'Remote, India', age: '4d', tags: ['Go', 'WebSockets'] },
  { role: 'Full-stack Engineer', team: 'Loomwell', where: 'Pune', age: '1w', tags: ['Next.js', 'Postgres'] },
];

const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Bring elements in one after another, from blurred and faint to sharp.
function reveal(elements, { gap = 70, delay = 0 } = {}) {
  if (calm.matches) return;
  [...elements].forEach((el, i) => {
    el.getAnimations().forEach(a => a.cancel());
    el.animate([
      { opacity: 0, filter: 'blur(6px)', transform: 'translateY(8px)' },
      { opacity: 1, filter: 'blur(0)', transform: 'none' },
    ], { duration: 460, delay: delay + i * gap, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
  });
}

const h = (tag, cls, html) => { const el = document.createElement(tag); if (cls) el.className = cls; if (html != null) el.innerHTML = html; return el; };
const logo = t => `<i class="logo" style="background:${t.color}">${t.name[0]}</i>`;

function init(root) {
  const stageEl = root.querySelector('.agent-stage');
  const caption = root.querySelector('.agent-caption');
  const steps = root.querySelector('.agent-steps');
  steps.innerHTML = Object.keys(ICONS).map(k => `<span data-step="${k}">${icon(k)}</span>`).join('<i></i>');
  const pane = root.querySelector('.thread-pane');
  const pill = root.querySelector('.agent-pill span');
  const pillDot = root.querySelector('.agent-pill');
  const cursor = root.querySelector('.demo-cursor');
  const cursorAt = { x: 0, y: 0 };
  let control = { hold() {} };

  buildStartups(root.querySelector('.match-list'));
  buildJobs(root.querySelector('.job-list'));

  // Tabs: browsing Startups or Jobs holds the preview; Cold outreach resumes it.
  for (const tab of root.querySelectorAll('[role="tab"]')) {
    tab.addEventListener('click', () => {
      for (const other of root.querySelectorAll('[role="tab"]')) {
        const on = other === tab;
        other.classList.toggle('on', on);
        other.setAttribute('aria-selected', on);
      }
      for (const view of root.querySelectorAll('.demo-view')) view.hidden = view.dataset.view !== tab.dataset.view;
      const browsing = tab.dataset.view !== 'outreach';
      root.classList.toggle('is-browsing', browsing);
      control.hold(browsing);
      if (browsing) reveal(root.querySelectorAll(`.demo-view[data-view="${tab.dataset.view}"] :is(.view-note, li)`));
    });
  }

  const status = (text, kind) => { pill.textContent = text; pillDot.dataset.kind = kind; };

  // The agent's progress as a row of icons: done, current, still to come.
  function setStep(name) {
    const dots = [...steps.querySelectorAll('span')], at = dots.findIndex(d => d.dataset.step === name);
    dots.forEach((dot, i) => { dot.classList.toggle('is-now', i === at); dot.classList.toggle('is-done', i < at); });
    steps.querySelectorAll('i').forEach((line, i) => line.classList.toggle('is-done', i < at));
  }

  // Swap whatever is on the stage for a new scene: old lifts away blurred, new settles in.
  function scene(cls, html) {
    const next = h('div', `scene ${cls}`, html);
    for (const old of stageEl.querySelectorAll('.scene:not(.is-leaving)')) {
      old.classList.add('is-leaving');
      if (calm.matches) { old.remove(); continue; }
      old.animate([{ opacity: 1, filter: 'blur(0)', transform: 'none' }, { opacity: 0, filter: 'blur(6px)', transform: 'translateY(-14px) scale(.97)' }], { duration: 320, easing: 'ease-in', fill: 'forwards' })
        .finished.then(() => old.remove());
    }
    stageEl.append(next);
    if (!calm.matches) next.animate([{ opacity: 0, filter: 'blur(6px)', transform: 'translateY(14px) scale(.97)' }, { opacity: 1, filter: 'blur(0)', transform: 'none' }], { duration: 440, delay: 140, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
    return next;
  }
  function say(text) {
    caption.innerHTML = text;
    if (!calm.matches) caption.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 380, easing: 'ease-out' });
  }
  const pop = (el, delay = 0) => el.animate([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'scale(1.08)', opacity: 1, offset: .7 }, { transform: 'none', opacity: 1 }], { duration: 420, delay, easing: 'ease-out', fill: 'backwards' });

  // Scene 1: sources stream into the core while the signal count climbs.
  async function scanScene(wait, total) {
    const el = scene('scan', `<div class="core"><i></i><i></i><img src="/landing/mark.svg" alt=""></div><b>0</b><small>signals today</small>`);
    const count = el.querySelector('b');
    await wait(200);
    const box = stageEl.getBoundingClientRect(), core = el.querySelector('.core').getBoundingClientRect();
    const cx = core.left - box.left + core.width / 2, cy = core.top - box.top + core.height / 2;
    const flights = 30;
    for (let i = 0; i < flights; i++) {
      const [kind, color, glyph] = SOURCES[(i * 5) % SOURCES.length];
      const badge = h('span', `src src-${kind}`, glyph);
      badge.style.background = color;
      const angle = (i * 137.5) * Math.PI / 180, far = Math.min(box.width, box.height * 1.6) * .46;
      const sx = cx + Math.cos(angle) * far, sy = cy + Math.sin(angle) * far * .7;
      badge.style.cssText += `left:${sx}px;top:${sy}px`;
      el.append(badge);
      badge.animate([
        { transform: 'translate(-50%,-50%) scale(.6)', opacity: 0 },
        { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: .3 },
        { transform: `translate(calc(-50% + ${cx - sx}px),calc(-50% + ${cy - sy}px)) scale(.3)`, opacity: .2 },
      ], { duration: 1300, easing: 'cubic-bezier(.55,0,.7,1)', fill: 'forwards' }).finished.then(() => badge.remove(), () => {});
      count.textContent = Math.round(total * (i + 1) / flights).toLocaleString('en-IN');
      await wait(100);
    }
    await wait(1000);
  }

  // Scene 2: the one signal that matters pops out, its key fact highlighted.
  function findScene(team) {
    const el = scene('find', `<div class="news"><span class="news-src">${team.source}</span><b>${logo(team)}${team.name}</b><p><mark>${team.news}</mark></p></div>`);
    if (!calm.matches) el.querySelector('mark').animate([{ backgroundSize: '0% 100%' }, { backgroundSize: '100% 100%' }], { duration: 700, delay: 600, easing: 'ease-out', fill: 'backwards' });
  }

  // Scene 3: your skill and their problem, joined, with the fit ring filling.
  async function matchScene(wait, team) {
    const el = scene('fit', `<span class="pill you">${icon('person')}${CHIPS[team.skill]}</span>
      <svg class="link" viewBox="0 0 200 100" preserveAspectRatio="none"><path d="M40 14 C 40 50, 160 50, 160 86" pathLength="1"/></svg>
      <div class="ring"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="16"/><circle cx="20" cy="20" r="16" pathLength="100" style="stroke:${team.color}"/></svg><b>0%</b></div>
      <span class="pill them"><i style="background:${team.color}"></i>${team.pain}</span>`);
    if (calm.matches) { el.querySelector('.ring b').textContent = `${team.score}%`; el.querySelector('.ring circle+circle').style.strokeDashoffset = 100 - team.score; return; }
    pop(el.querySelector('.you'), 250); pop(el.querySelector('.them'), 450);
    el.querySelector('.link path').animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 700, delay: 500, easing: 'ease-out', fill: 'both' });
    el.querySelector('.ring circle+circle').animate([{ strokeDashoffset: 100 }, { strokeDashoffset: 100 - team.score }], { duration: 900, delay: 700, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'both' });
    await wait(700);
    const num = el.querySelector('.ring b');
    for (let i = 1; i <= 12; i++) { num.textContent = `${Math.round(team.score * i / 12)}%`; await wait(60); }
  }

  // Scene 4: the person to write to, verified.
  function personScene(team) {
    const initials = team.person.split(' ').map(w => w[0]).join('');
    const el = scene('person', `<div class="face" style="--c:${team.color}"><i></i>${initials}</div><b>${team.person}</b><small>${team.role}, ${team.name}</small>
      <div class="badges"><span class="ok">✓ Email verified</span><span class="li">in Profile</span></div>`);
    el.querySelectorAll('.badges span').forEach((b, i) => pop(b, 550 + i * 180));
  }

  // Scene 5: a page filling with lines while the pen moves.
  function writeScene() {
    scene('write', `<div class="page"><i></i><i></i><i></i><i></i><i></i><span class="pen">${icon('write')}</span></div>`);
  }

  // Scene 6: the envelope goes out, then the inbox counts replies.
  function inboxScene() {
    const el = scene('inbox', `<div class="env">${icon('inbox')}<b hidden>0</b></div><div class="arrivals"></div>`);
    if (!calm.matches) el.querySelector('.env').animate([{ transform: 'none' }, { transform: 'translate(46px,-30px) rotate(12deg) scale(.6)', opacity: 0, offset: .45 }, { transform: 'translate(-46px,20px) scale(.6)', opacity: 0, offset: .55 }, { transform: 'none', opacity: 1 }], { duration: 1100, delay: 450, easing: 'ease-in-out' });
    return el;
  }
  function arrive(el, text, kind) {
    const badge = el.querySelector('.env b');
    badge.hidden = false;
    badge.textContent = Number(badge.textContent) + 1;
    pop(badge);
    const chip = h('span', `arrival ${kind}`, text);
    el.querySelector('.arrivals').append(chip);
    pop(chip, 120);
  }

  function thread(team) {
    const el = h('article', 'thread', `
      <header>${logo(team)}<div><b>${team.name}</b><small>${team.meta}</small></div>
        <span class="match"><b>${team.score}%</b> fit</span><em data-kind="draft">Drafting</em></header>
      <div class="mail">
        <p class="mail-to">To <b>${team.person}</b>, ${team.role} <span>✓ verified email</span></p>
        <p class="mail-body"></p>
        <footer><small>Written by your agent · every claim cited</small><button type="button" class="approve" tabindex="-1">Approve &amp; send</button></footer>
        <p class="mail-sent">Sent from your Gmail</p>
      </div>
      <div class="replies"></div>`);
    el.team = team;
    return el;
  }
  const setStatus = (el, text, kind) => { const em = el.querySelector('header em'); em.textContent = text; em.dataset.kind = kind; em.animate([{ scale: .7 }, { scale: 1.08 }, { scale: 1 }], { duration: 300 }); };

  function message(team, text, attachment) {
    return h('div', 'msg', `${logo(team)}<div><b>${team.person}</b><p>${text}</p>${attachment ? `<small>▤ ${team.name} offer.pdf</small>` : ''}</div>`);
  }

  async function collapse(mail) {
    const from = mail.offsetHeight;
    mail.classList.add('is-sent');
    const to = mail.offsetHeight;
    await mail.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 420, easing: 'cubic-bezier(.3,.7,.2,1)' }).finished;
  }

  async function moveCursor(el, fx = .5, fy = .55, duration = 760) {
    const r = el.getBoundingClientRect(), base = root.getBoundingClientRect();
    const x = r.left - base.left + r.width * fx, y = r.top - base.top + r.height * fy;
    await settle(cursor, [{ transform: `translate(${cursorAt.x}px,${cursorAt.y}px)` }, { transform: `translate(${x}px,${y}px)` }], { duration, easing: 'cubic-bezier(.5,0,.2,1)' });
    Object.assign(cursorAt, { x, y });
  }

  function confetti(el) {
    const r = el.getBoundingClientRect(), base = root.getBoundingClientRect();
    const colors = ['#2f6b52', '#e1b64a', '#d0654f', '#355f8c', '#dce7ab'];
    for (let i = 0; i < 18; i++) {
      const bit = h('span', 'demo-bit');
      bit.style.cssText = `left:${r.left - base.left + r.width / 2}px;top:${r.top - base.top + r.height / 2}px;background:${colors[i % colors.length]}`;
      root.append(bit);
      const angle = (i / 18) * Math.PI * 2, dist = 40 + (i % 4) * 16;
      bit.animate([
        { transform: 'translate(-50%,-50%) rotate(0)', opacity: 1 },
        { transform: `translate(${Math.cos(angle) * dist}px,${Math.sin(angle) * dist - 18}px) rotate(${i * 47}deg)`, opacity: 1, offset: .55 },
        { transform: `translate(${Math.cos(angle) * dist * 1.1}px,${Math.sin(angle) * dist + 40}px) rotate(${i * 90}deg)`, opacity: 0 },
      ], { duration: 1300, easing: 'cubic-bezier(.2,.7,.4,1)' }).finished.then(() => bit.remove());
    }
  }

  function writeBody(body, team, instant) {
    // Returns the typing work as a list of tiny steps so the script can pace it.
    const steps = [];
    for (const part of team.body) {
      const [text, source] = Array.isArray(part) ? part : [part];
      const holder = source ? h('mark') : document.createTextNode('');
      steps.push(() => body.append(holder));
      for (const char of text) steps.push(() => { holder.textContent += char; return char === ' ' ? 10 : 14; });
      if (source) steps.push(() => {
        const cite = h('sup', 'cite', source);
        holder.after(cite);
        if (!instant) cite.animate([{ transform: 'scale(.4)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.3,1.5,.5,1)' });
        return 160;
      });
    }
    return steps;
  }

  function still() {
    const team = TEAMS[0];
    root.querySelector(`[data-skill="${team.skill}"]`).classList.add('is-used');
    setStep('inbox');
    const box = inboxScene();
    arrive(box, `↩ ${team.person.split(' ')[0]} replied`, 'reply');
    arrive(box, '▤ Offer letter', 'offer');
    say('Offer received · <b>2</b> replies');
    const el = thread(team);
    pane.append(el);
    for (const fn of writeBody(el.querySelector('.mail-body'), team, true)) fn();
    el.querySelector('.mail').classList.add('is-sent');
    el.querySelector('.replies').append(message(team, team.reply), message(team, team.offer, true));
    setStatus(el, 'Offer', 'offer');
    status('Watching your inbox', 'idle');
    cursor.hidden = true;
  }

  async function play(wait) {
    const base = root.getBoundingClientRect(), win = root.querySelector('.demo-window').getBoundingClientRect();
    Object.assign(cursorAt, { x: win.right - base.left - 30, y: win.bottom - base.top + 10 });
    cursor.style.transform = `translate(${cursorAt.x}px,${cursorAt.y}px)`;
    let scanned = 1284;

    for (let round = 0; ; round++) {
      const team = TEAMS[round % TEAMS.length];
      status('Agent working', 'busy');

      // 1. Research: scan every source, surface one signal, match it to you, find the person.
      setStep('scan');
      say('Reading Wellfound, Naukri, Indeed, LinkedIn, X, Reddit &amp; funding news');
      await scanScene(wait, scanned);
      scanned += 37 + round * 11;
      setStep('find');
      say(`New signal from <b>${team.source}</b>`);
      findScene(team);
      const el = thread(team);
      pane.append(el);
      el.animate([{ transform: 'translateY(26px) scale(.97)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
      await wait(1900);
      setStep('match');
      say(`Fits your <b>${SKILLS[team.skill]}</b>`);
      const chip = root.querySelector(`[data-skill="${team.skill}"]`);
      chip.classList.add('is-used');
      chip.animate([{ scale: 1 }, { scale: 1.12 }, { scale: 1 }], { duration: 380 });
      await matchScene(wait, team);
      await wait(900);
      setStep('person');
      say(`Found the decision maker`);
      personScene(team);
      await wait(1700);

      // 2. The agent writes the introduction, citing each claim.
      setStep('write');
      say('Writing in your voice · every claim cited');
      writeScene();
      for (const fn of writeBody(el.querySelector('.mail-body'), team)) { const pause = fn(); if (pause) await wait(pause); }
      say('Ready for your review');
      setStatus(el, 'Ready for you', 'ready');
      status('Waiting for your OK', 'wait');

      // 3. You approve; that is the only manual step.
      const approve = el.querySelector('.approve');
      await wait(500);
      await moveCursor(approve);
      cursor.animate([{ scale: 1 }, { scale: .8 }, { scale: 1 }], { duration: 220 });
      await approve.animate([{ transform: 'none' }, { transform: 'scale(.94)' }, { transform: 'none' }], { duration: 220 }).finished;
      approve.classList.add('is-done');
      await wait(250);
      moveCursor(pane, 1.04, 1.1, 900);
      await collapse(el.querySelector('.mail'));
      setStatus(el, 'Sent', 'sent');
      setStep('inbox');
      const box = inboxScene();
      say('Sent from your Gmail · follow-up in 4 days');
      status('Watching your inbox', 'idle');

      // 4. Replies arrive inside the thread.
      const replies = el.querySelector('.replies');
      await wait(1300);
      for (const [text, offer] of [[team.reply, false], [team.offer, true]]) {
        const msg = message(team, text, offer);
        replies.append(msg);
        msg.animate([{ transform: 'translateY(16px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
        setStatus(el, offer ? 'Offer' : 'Replied', offer ? 'offer' : 'replied');
        arrive(box, offer ? '▤ Offer letter' : `↩ ${team.person.split(' ')[0]} replied`, offer ? 'offer' : 'reply');
        say(offer ? '<b>Offer received</b>' : `${team.person.split(' ')[0]} replied · moved to Tracker`);
        if (offer) confetti(msg);
        await wait(offer ? 2900 : 1700);
      }

      // 5. The finished thread leaves the screen to the right.
      const edge = el.getBoundingClientRect();
      await el.animate([{ transform: 'none' }, { transform: `translate(${innerWidth - edge.left + 60}px,-30px) rotate(7deg)` }], { duration: 950, easing: 'cubic-bezier(.55,0,.75,.3)', fill: 'forwards' }).finished;
      el.remove();
      chip.classList.remove('is-used');
      await wait(300);
    }
  }

  control = stage(root, { play, still }) || control;
}

function buildStartups(list) {
  for (const team of [...TEAMS].sort((a, b) => b.score - a.score)) {
    const li = h('li', null, `<button type="button" class="match-row" aria-expanded="false">${logo(team)}<span><b>${team.name}</b><small>${team.meta}</small></span>
      <span class="score"><b>${team.score}%</b><span class="bar"><i style="width:${team.score}%"></i></span></span></button>
      <div class="match-why" hidden><p><b>Why it fits:</b> your ${SKILLS[team.skill]} matches ${team.need}.</p><p><b>Signal:</b> ${team.news} <span class="cite">${team.source}</span></p><p><b>Talk to:</b> ${team.person}, ${team.role}</p></div>`);
    const row = li.querySelector('button'), why = li.querySelector('.match-why');
    row.addEventListener('click', () => {
      const opening = why.hidden;
      for (const other of list.querySelectorAll('.match-why:not([hidden])')) if (other !== why) toggleWhy(other, false);
      toggleWhy(why, opening);
    });
    list.append(li);
  }
}

function toggleWhy(why, open) {
  const row = why.previousElementSibling;
  row.setAttribute('aria-expanded', open);
  why.getAnimations().forEach(a => a.cancel());
  if (calm.matches) { why.hidden = !open; return; }
  if (open) {
    why.hidden = false;
    const height = why.scrollHeight;
    why.animate([{ height: '0px', paddingTop: '0px', paddingBottom: '0px' }, { height: `${height}px` }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
    reveal(why.children, { gap: 110, delay: 120 });
  } else {
    const height = why.offsetHeight;
    why.animate([{ height: `${height}px`, opacity: 1 }, { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }], { duration: 300, easing: 'cubic-bezier(.4,0,.6,1)' })
      .finished.then(() => { why.hidden = true; }, () => {});
  }
}

function buildJobs(list) {
  for (const job of JOBS) {
    const li = h('li', null, `<div><b>${job.role}</b><small>${job.team} · ${job.where} · ${job.age} ago</small><span class="tags">${job.tags.map(t => `<span>${t}</span>`).join('')}</span></div><button type="button" class="save" aria-pressed="false">Save</button>`);
    const save = li.querySelector('.save');
    save.addEventListener('click', () => { const on = save.getAttribute('aria-pressed') !== 'true'; save.setAttribute('aria-pressed', on); save.textContent = on ? 'Saved ✓' : 'Save'; });
    list.append(li);
  }
}

const root = document.querySelector('.app-demo');
if (root) init(root);
