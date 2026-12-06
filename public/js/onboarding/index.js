// Onboarding, one continuous flow: role, experience, preferences, who you are, live research,
// founder matches, optional Gmail, then review and send. Progress is saved after every step,
// so a reload (or the Gmail redirect) resumes where the user left off.
import { esc, firstName, plural, busy, motionOk } from '../lib/dom.js';
import { icon, gmailMark } from '../lib/icons.js';
import { avatar, logo, logoStack, fail, toast, clock } from '../lib/ui.js';
import { get, post, put, del } from '../lib/api.js';
import { on } from '../lib/stream.js';
import { uploadPdf } from '../lib/files.js';
import { state, refreshMe, setStep } from '../state.js';
import { openKnowledge, siteChips } from '../components/knowledge.js';
import { renderSendList } from '../views/send.js';
import { researchFeed } from '../components/research-feed.js';
import { scanDeckHtml, bindScanDeck } from '../components/scan-deck.js';
import { ROLES, LEVELS, STYLES, SIZES } from '../lib/prefs.js';

const STEPS = ['role', 'level', 'prefs', 'identity', 'research', 'matches', 'mail', 'send'];
const ROLE_ICON = ['code', 'globe', 'box', 'board', 'bolt', 'sparkle', 'chart', 'trend', 'refresh', 'pin', 'pen', 'send', 'handshake', 'sliders'];

let active = null;

export function startOnboarding({ replay = false, at = 'role', onDone = () => {} } = {}) {
  if (active) return;
  const host_ = document.getElementById('onboarding');
  host_.innerHTML = `<div class="ob" role="dialog" aria-modal="true" aria-label="Set up Sisyphus">
    <header class="ob-top"><a class="brand" href="/landing" aria-label="Sisyphus home"><img src="/favicon.svg" alt="" width="24" height="24">Sisyphus</a>
      <div class="ob-progress" aria-hidden="true"><i></i></div>
      <div class="ob-actions"><button class="btn ghost sm ob-back gone" tabindex="-1" aria-hidden="true">${icon('left')}Back</button>
      ${replay ? `<button class="btn ghost icon-only ob-close" aria-label="Close setup">${icon('x')}</button>`
        : `<a class="btn ghost sm ob-home" href="/landing" aria-label="Leave setup and return home">Back to home ${icon('x')}</a>`}</div></header>
    <div class="ob-stage"></div></div>`;
  host_.classList.add('open');
  document.documentElement.style.overflow = 'hidden';
  const root = host_.querySelector('.ob');
  const stage = root.querySelector('.ob-stage');
  const cleanups = new Set();
  let candidate = {};
  let index = 0;
  let finishing = false;

  const ctx = { stage, root, candidate: () => candidate, next, go, finish, cleanup: (fn) => cleanups.add(fn) };
  active = ctx;

  async function saveCandidate(patch) {
    Object.assign(candidate, patch);
    candidate = (await put('/profile', { candidate })).candidate;
  }
  ctx.save = saveCandidate;

  async function go(step, direction = 1) {
    for (const fn of cleanups) fn();
    cleanups.clear();
    index = Math.max(0, STEPS.indexOf(step));
    root.querySelector('.ob-progress i').style.setProperty('--v', (index + 1) / STEPS.length);
    const back = root.querySelector('.ob-back');
    const noBack = index === 0 || index > 3;
    back.classList.toggle('gone', noBack);
    back.tabIndex = noBack ? -1 : 0;
    back.setAttribute('aria-hidden', String(noBack));
    if (!replay) setStep(step).catch(fail);
    const old = stage.firstElementChild;
    if (old && motionOk()) {
      old.classList.add(direction > 0 ? 'out-left' : 'out-right');
      await new Promise((r) => setTimeout(r, 200));
    }
    stage.innerHTML = '';
    const panel = document.createElement('section');
    panel.className = 'ob-step ' + (direction > 0 ? 'in-right' : 'in-left');
    stage.append(panel);
    stage.scrollTop = 0;
    await RENDER[step]({ ...ctx, panel });
  }
  function next() { return go(STEPS[index + 1] || 'send'); }
  async function finish() {
    if (finishing) return;
    finishing = true;
    try {
      await setStep('done', true);
    } catch (error) {
      finishing = false;
      fail(error);
      return;
    }
    dismiss();
  }

  // Closing a replay never changes saved onboarding completion.
  function dismiss() {
    for (const fn of cleanups) fn();
    cleanups.clear();
    root.classList.add('leaving');
    setTimeout(() => {
      host_.classList.remove('open');
      host_.innerHTML = '';
      document.documentElement.style.overflow = '';
      active = null;
      onDone();
    }, motionOk() ? 380 : 0);
  }

  root.querySelector('.ob-back').onclick = (e) => { if (!e.currentTarget.classList.contains('gone')) go(STEPS[index - 1], -1); };
  root.querySelector('.ob-close')?.addEventListener('click', dismiss);

  get('/profile').then((p) => {
    candidate = p.candidate;
    if (!candidate.name && state.me.name) candidate.name = state.me.name;
    const resume = replay ? at : state.me.onboarding?.step;
    go(STEPS.includes(resume) ? resume : 'role');
  }).catch(fail);
}

const tick = `<span class="ob-tick">${icon('check')}</span>`;

// One tap picks an option and moves on. A second tap while saving is ignored, so it cannot skip a step.
function pickOne(panel, onPick) {
  let picking = false;
  panel.addEventListener('click', async (e) => {
    const b = e.target.closest('.ob-option');
    if (!b || picking) return;
    picking = true;
    for (const o of panel.querySelectorAll('.ob-option')) o.setAttribute('aria-pressed', String(o === b));
    try { await Promise.all([onPick(b.dataset.value), new Promise((r) => setTimeout(r, 320))]); } catch (error) { picking = false; return fail(error); }
  });
}

const head = (eyebrow, title, sub = '') => `<header class="ob-head"><p class="eyebrow">${esc(eyebrow)}</p><h1 class="display">${title}</h1>${sub ? `<p class="muted ob-sub">${sub}</p>` : ''}</header>`;

const RENDER = {
  // ---- 1. Role: one tap, then on to the next question ----
  async role({ panel, candidate, save, next }) {
    const current = candidate().targetRoles?.[0];
    // Guests can tie the workspace to Google here; it is optional and keeps everything they enter.
    const google = state.me.canLinkGoogle ? `<div class="ob-google enter"><span class="ob-google-mark">${icon('lock')}</span>
        <span><b>Save your progress with Google</b><span class="muted small">Optional. Pick up on any device; nothing you enter is lost.</span></span>
        <a class="btn sm" href="/auth/google">Continue with Google</a></div>` : '';
    panel.innerHTML = head('Step 1 of 4', 'What role are you looking for?', 'Pick the closest one. You can add more later in your profile.')
      + google + `<div class="ob-grid stagger">${ROLES.map((r, i) => `<button class="ob-option" style="--i:${i}" aria-pressed="${r === current}" data-value="${esc(r)}">${icon(ROLE_ICON[i] || 'briefcase')}<span>${esc(r)}</span>${tick}</button>`).join('')}</div>`;
    pickOne(panel, async (role) => {
      const others = (candidate().targetRoles || []).filter((r) => r !== role);
      await save({ targetRoles: [role, ...others].slice(0, 3) });
      next();
    });
  },

  // ---- 2. Experience ----
  async level({ panel, candidate, save, next }) {
    panel.innerHTML = head('Step 2 of 4', 'How much experience do you have?')
      + `<div class="ob-list stagger">${LEVELS.map(([v, l], i) => `<button class="ob-option row" style="--i:${i}" aria-pressed="${v === candidate().experience}" data-value="${esc(v)}"><span>${esc(l)}</span>${icon('right')}${tick}</button>`).join('')}</div>`;
    pickOne(panel, async (experience) => { await save({ experience }); next(); });
  },

  // ---- 3. Work style, size, location ----
  async prefs({ panel, candidate, save, next }) {
    const c = candidate();
    const group = (name, options) => `<div class="chip-group lg" data-group="${name}">${options.map(([v, l]) => `<button type="button" class="chip" data-value="${esc(v)}" aria-pressed="${v === c[name]}">${esc(l)}</button>`).join('')}</div>`;
    panel.innerHTML = head('Step 3 of 4', 'Where would you like to work?')
      + `<div class="ob-form stagger"><div class="field" style="--i:0">How you like to work${group('workStyle', STYLES)}</div>
        <div class="field" style="--i:1">Company size${group('startupSize', SIZES)}</div>
        <label class="field" style="--i:2">Location<input class="input lg" name="location" value="${esc(c.location)}" placeholder="Bengaluru, India / Remote"></label>
        <button class="btn primary lg" style="--i:3" data-next>Continue ${icon('arrow')}</button></div>`;
    const picked = { workStyle: c.workStyle, startupSize: c.startupSize };
    panel.addEventListener('click', (e) => {
      const chip = e.target.closest('.chip');
      if (chip) {
        picked[chip.parentElement.dataset.group] = chip.dataset.value;
        for (const b of chip.parentElement.children) b.setAttribute('aria-pressed', String(b === chip));
      }
    });
    panel.querySelector('[data-next]').onclick = (e) => busy(e.currentTarget, async () => {
      try { await save({ ...picked, location: panel.querySelector('[name=location]').value.trim() }); next(); } catch (error) { fail(error); }
    });
  },

  // ---- 4. Who you are: LinkedIn, or name plus company/college, or a resume ----
  async identity({ panel, candidate, save, next }) {
    const c = candidate();
    const docs = (await get('/profile').catch(() => ({ documents: [] }))).documents;
    panel.innerHTML = head('Step 4 of 4', 'Let us find your work', 'We read what is public about you, so every email is specific to what you have built. LinkedIn itself is never scraped; we use web search and anything you upload.')
      + `<div class="ob-form">
        <label class="field">Your LinkedIn<span class="input-icon">${icon('linkedin')}<input class="input lg" name="linkedinUrl" type="url" inputmode="url" placeholder="linkedin.com/in/your-name" value="${esc(c.linkedinUrl)}"></span></label>
        <div class="ob-alt">
          <button type="button" class="alt-toggle" aria-expanded="${!c.linkedinUrl && Boolean(c.education)}">${icon('user')}<span>No LinkedIn? Use your name instead</span>${icon('down')}</button>
          <div class="collapse ${!c.linkedinUrl && c.education ? 'open' : ''}"><div><div class="grid-2 pad">
            <label class="field">Full name<input class="input" name="name" value="${esc(c.name)}" placeholder="As it appears online"></label>
            <label class="field">Company or college<input class="input" name="education" value="${esc(c.education)}" placeholder="e.g. IIT Bombay, or Razorpay"></label></div></div></div>
          <button type="button" class="alt-toggle" aria-expanded="false">${icon('code')}<span>Add GitHub or a website</span>${icon('down')}</button>
          <div class="collapse"><div><div class="grid-2 pad">
            <label class="field">GitHub<input class="input" name="githubUrl" type="url" placeholder="github.com/you" value="${esc(c.githubUrl)}"></label>
            <label class="field">Website<input class="input" name="portfolioUrl" type="url" placeholder="you.dev" value="${esc(c.portfolioUrl)}"></label></div></div></div>
        </div>
        <label class="drop"><input type="file" accept="application/pdf" hidden>${icon('upload')}<span><b>Upload your resume</b><span class="faint small"> or LinkedIn's "Save to PDF", optional</span></span></label>
        <div class="docs">${docs.map((d) => `<div class="doc">${icon('file')}<span><b>${esc(d.name)}</b></span><button class="btn ghost icon-only sm" data-doc="${esc(d.id)}" aria-label="Remove">${icon('x')}</button></div>`).join('')}</div>
        <button class="btn primary lg" data-next>${icon('sparkle')}Research my profile</button>
        <p class="small faint ob-note">Takes about a minute. Results are saved, so this runs once.</p></div>`;
    if (matchMedia('(hover: hover)').matches) setTimeout(() => panel.querySelector('[name=linkedinUrl]')?.focus({ preventScroll: true }), 480);
    const docsEl = panel.querySelector('.docs');
    let docCount = docs.length;
    const drawDocs = (list) => { docCount = list.length; docsEl.innerHTML = list.map((d) => `<div class="doc enter">${icon('file')}<span><b>${esc(d.name)}</b></span><button class="btn ghost icon-only sm" data-doc="${esc(d.id)}" aria-label="Remove">${icon('x')}</button></div>`).join(''); };
    for (const t of panel.querySelectorAll('.alt-toggle')) t.onclick = () => {
      const open = t.getAttribute('aria-expanded') !== 'true';
      t.setAttribute('aria-expanded', String(open));
      t.nextElementSibling.classList.toggle('open', open);
      if (open) setTimeout(() => t.nextElementSibling.querySelector('input')?.focus({ preventScroll: true }), 200);
    };
    panel.querySelector('.drop input').onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      try { drawDocs(await uploadPdf(file, /linkedin|profile/i.test(file?.name || '') ? 'linkedin' : 'resume')); } catch (error) { fail(error); }
    };
    docsEl.onclick = async (e) => {
      const b = e.target.closest('[data-doc]');
      if (b) try { drawDocs(await del('/profile/documents/' + b.dataset.doc)); } catch (error) { fail(error); }
    };
    const normalize = (v) => (v && !/^https?:\/\//i.test(v) ? 'https://' + v : v);
    panel.querySelector('[data-next]').onclick = (e) => {
      const value = (n) => panel.querySelector(`[name=${n}]`).value.trim();
      const patch = { linkedinUrl: normalize(value('linkedinUrl')), githubUrl: normalize(value('githubUrl')), portfolioUrl: normalize(value('portfolioUrl')), name: value('name') || c.name, education: value('education') };
      if (patch.linkedinUrl && !/linkedin\.com\/in\//i.test(patch.linkedinUrl)) return fail(new Error('That does not look like a LinkedIn profile link (linkedin.com/in/…).'));
      if (!patch.linkedinUrl && !patch.education && !patch.githubUrl && !patch.portfolioUrl && !docCount) {
        const toggle = panel.querySelector('.alt-toggle');
        if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
        return toast('Add your LinkedIn, your name with a company or college, or a resume');
      }
      busy(e.currentTarget, async () => { try { await save(patch); next(); } catch (error) { fail(error); } }, 'Saving');
    };
  },

  // ---- 5. Live research ----
  async research({ panel, candidate, next, cleanup }) {
    const me = state.me;
    const name = firstName(candidate().name || me.name);
    panel.innerHTML = `<div class="research">
      <div class="ring"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="54" class="ring-track"/><circle cx="60" cy="60" r="54" class="ring-bar"/></svg>
        ${avatar({ ...me, name: candidate().name || me.name }, 92)}<span class="ring-time">0:00</span><span class="ring-check">${icon('check')}</span></div>
      <h1 class="title research-title">Researching ${esc(name || 'you')}</h1>
      <p class="muted research-now" aria-live="polite">Starting…</p>
      <div class="collapse open rsteps-wrap"><div><ol class="rsteps"></ol><div class="rfeed-slot"></div></div></div>
      <div class="site-chips live"></div>
      <div class="research-done"></div>
      <button class="link research-skip" hidden>Taking a while? Continue, research keeps going in the background</button></div>`;
    const $ = (s) => panel.querySelector(s);
    const seen = new Set();
    let finished = false;
    let timer;
    let slow;
    let feed;
    // The ring creeps forward inside a step, so a long step still shows motion.
    const ring = { base: 0.06, span: 0, since: Date.now(), step: '' };
    const setRing = () => {
      const creep = ring.span * 0.85 * (1 - Math.exp(-(Date.now() - ring.since) / 18000));
      panel.style.setProperty('--ring', String(Math.max(0.06, ring.base + creep)));
    };
    const stopTimers = () => { clearInterval(timer); clearTimeout(slow); feed?.stop(); };
    cleanup(stopTimers);
    $('.research-skip').onclick = () => next();

    async function done(r) {
      if (finished) return;
      finished = true;
      stopTimers();
      $('.research-skip').hidden = true;
      const k = (await get('/profile').catch(() => ({}))).knowledge || {};
      if (!panel.isConnected) return;
      panel.querySelector('.research').classList.add('is-done');
      panel.style.setProperty('--ring', '1');
      $('.research-title').textContent = k.brief ? `Here is what we found, ${name || 'you'}` : 'Research finished';
      $('.research-now').textContent = r?.error ? r.error : k.brief ? `From ${plural(k.sources?.length || 0, 'source')}` : (k.briefError || 'We found little public work. Your matches will lean on your role and experience.');
      // With a brief, the step list folds away so the findings sit in view.
      if (k.brief) $('.rsteps-wrap').classList.remove('open');
      $('.site-chips').innerHTML = siteChips(k);
      $('.research-done').innerHTML = `${k.brief ? `<div class="card in-short enter"><p class="eyebrow">In short</p><p>${esc(k.brief.summary)}</p>
          ${k.brief.strengths?.length ? `<ul>${k.brief.strengths.slice(0, 3).map((s) => `<li>${icon('check')}${esc(s.fact)}</li>`).join('')}</ul>` : ''}
          <button class="link" data-more>Read more ${icon('right')}</button></div>` : ''}
        <div class="ob-foot research-actions enter" style="--i:2"><button class="btn primary lg" data-next>Find founders for me ${icon('arrow')}</button>
          ${r?.error || !k.brief ? `<button class="btn ghost" data-retry>${icon('refresh')}Try again</button>` : ''}</div>`;
      $('[data-more]')?.addEventListener('click', () => openKnowledge(k, me));
      $('[data-next]').onclick = () => next();
      $('[data-retry]')?.addEventListener('click', () => start(true));
    }

    function paint(r) {
      // Late events from a finished run must not rewind the finished view.
      if (!r || finished) return;
      const total = r.steps.length;
      const finishedSteps = r.steps.filter((s) => s.state === 'done' || s.state === 'skipped').length;
      const active = r.steps.find((s) => s.state === 'active');
      if ((active?.id || '') !== ring.step) Object.assign(ring, { step: active?.id || '', since: Date.now() });
      Object.assign(ring, { base: finishedSteps / total, span: active ? 1 / total : 0 });
      if (r.running) setRing(); else panel.style.setProperty('--ring', '1');
      // Steps update in place, so spinners and entry animations are not restarted on every event.
      const ol = $('.rsteps');
      if (ol.children.length !== r.steps.length) ol.innerHTML = r.steps.map(() => `<li><span class="rstate"></span><span><b></b><span class="faint small rdetail"></span></span></li>`).join('');
      r.steps.forEach((s, i) => {
        const li = ol.children[i];
        if (li.dataset.state !== s.state) {
          li.dataset.state = s.state;
          li.className = s.state;
          li.querySelector('.rstate').innerHTML = s.state === 'done' ? icon('check') : s.state === 'active' ? '<span class="spinner"></span>' : s.state === 'error' ? icon('x') : '<i></i>';
        }
        li.querySelector('b').textContent = s.label;
        const detail = s.detail && s.detail !== 'Waiting' ? s.detail : '';
        const d = li.querySelector('.rdetail');
        if (d.textContent !== detail) { d.textContent = detail; d.classList.remove('tick'); void d.offsetWidth; d.classList.add('tick'); }
      });
      feed?.update(r);
      const lastPage = r.pages.at(-1);
      if (r.running) $('.research-now').textContent = lastPage && active?.id === 'read' ? `Reading ${lastPage.host}` : active ? active.label : 'Starting…';
      for (const page of r.pages) {
        if (seen.has(page.host)) continue;
        seen.add(page.host);
        $('.site-chips').insertAdjacentHTML('beforeend', `<span class="site-chip pop">${page.host === 'linkedin.com' ? icon('linkedin') : page.host === 'github.com' ? icon('github') : `<img src="/company-logos/${esc(page.host)}" alt="" onerror="this.remove()">`}${esc(page.host)}</span>`);
      }
      if (!r.running) done(r);
    }

    async function start(force = false) {
      finished = false;
      seen.clear();
      panel.querySelector('.research').classList.remove('is-done');
      panel.style.setProperty('--ring', '0.06');
      $('.research-title').textContent = `Researching ${name || 'you'}`;
      $('.research-now').textContent = 'Starting…';
      $('.rsteps-wrap').classList.add('open');
      $('.site-chips').innerHTML = '';
      $('.research-done').innerHTML = '';
      const started = Date.now();
      stopTimers();
      Object.assign(ring, { base: 0.06, span: 1 / 3, since: started, step: '' });
      feed = researchFeed($('.rfeed-slot'), { name });
      $('.ring-time').textContent = '0:00';
      timer = setInterval(() => { $('.ring-time').textContent = clock((Date.now() - started) / 1000); if (!finished) setRing(); }, 500);
      // Never trap anyone on this screen: after a while, offer to move on.
      slow = setTimeout(() => { if (!finished) $('.research-skip').hidden = false; }, 25000);
      try {
        // Always ask the server: the same inputs replay the saved run at a natural pace, new inputs run live.
        paint(await post('/profile/research', { force }));
      } catch (error) { fail(error); done({ error: error.message }); }
    }
    cleanup(on('research', paint));
    start();
  },

  // ---- 6. Founder matches ----
  async matches(ctx) {
    const { panel, candidate, next, finish, cleanup } = ctx;
    const name = firstName(candidate().name || state.me.name);
    // Swap the panel's content with a soft fade, so the finding state never snaps into results.
    const show = async (html) => {
      const old = panel.firstElementChild;
      if (old && motionOk()) { old.classList.add('ob-fade-out'); await new Promise((r) => setTimeout(r, 180)); }
      panel.innerHTML = html;
    };
    panel.innerHTML = scanDeckHtml('Finding founders who could hire you');
    const stopDeck = bindScanDeck(panel);
    cleanup(stopDeck);
    let data;
    try {
      // A short floor keeps a fast answer from flashing the loading state.
      [data] = await Promise.all([post('/matches', {}), new Promise((r) => setTimeout(r, 1400))]);
    } catch (error) {
      stopDeck();
      await show(`<div class="card empty ob-empty enter"><span class="ob-empty-mark warn">${icon('refresh')}</span><h3>Matching did not finish</h3><p>${esc(error.message)}</p>
        <div class="row-gap center"><button class="btn primary" data-skip>Go to my dashboard ${icon('arrow')}</button><button class="btn ghost" data-retry>${icon('refresh')}Try again</button></div></div>`);
      panel.querySelector('[data-retry]').onclick = () => RENDER.matches(ctx);
      panel.querySelector('[data-skip]').onclick = finish;
      return;
    }
    stopDeck();
    if (!panel.isConnected) return;
    const matches = data.matches;
    if (!matches.length) {
      await show(`<div class="card empty ob-empty enter"><span class="ob-empty-mark">${icon('sparkle')}</span><h3>No matches yet</h3>
        <p>${esc(data.note || 'Sources are still collecting openings. Matches appear on your home page as they arrive.')}</p>
        <div class="row-gap center"><button class="btn primary" data-finish>Go to my dashboard ${icon('arrow')}</button></div></div>`);
      panel.querySelector('[data-finish]').onclick = finish;
      return;
    }
    const count = () => matches.filter((m) => m.claimed && !m.sentAt).length;
    await show(`<header class="ob-head center">${logoStack(matches.slice(0, 5))}
        <h1 class="display">${esc(name ? name + ', ' : '')}${plural(matches.length, 'founder')} could hire you</h1>
        <p class="muted ob-sub">Claim the ones you want. We write a short email to each, from your real work.</p></header>
      <div class="card ob-matches stagger">${matches.map((m, i) => `<div class="ob-match" style="--i:${i + 2}" data-id="${m.id}">${logo(m)}
        <div class="ob-match-body"><p class="ob-match-name"><b>${esc(m.name)}</b>${m.opening ? `<span class="badge blue dot">Hiring</span>` : ''}</p><p class="small muted">${esc(m.reason)}</p>
          ${m.contact ? `<p class="small ob-contact">${avatar({ name: m.contact.name }, 18)}<span>${esc(m.contact.name)} <span class="faint">· ${esc(m.contact.role || 'Founder')}</span></span></p>` : ''}</div>
        <button class="claim ${m.claimed ? 'on' : ''}" aria-pressed="${m.claimed}">${m.claimed ? icon('check') + 'Claimed' : 'Claim'}</button></div>`).join('')}</div>
      <div class="ob-foot"><button class="btn primary lg continue"><span>Continue with <b class="n"></b></span><i class="continue-arrow">${icon('right')}</i></button></div>`);
    const paint = () => {
      panel.querySelector('.continue .n').textContent = plural(count(), 'founder');
      panel.querySelector('.continue').classList.toggle('disabled', !count());
    };
    paint();
    panel.querySelector('.ob-matches').onclick = (e) => {
      const b = e.target.closest('.claim');
      if (!b) return;
      const m = matches.find((x) => x.id === Number(b.closest('.ob-match').dataset.id));
      m.claimed = !m.claimed;
      b.classList.toggle('on', m.claimed);
      b.setAttribute('aria-pressed', String(m.claimed));
      b.innerHTML = m.claimed ? icon('check') + 'Claimed' : 'Claim';
      if (motionOk()) b.animate([{ transform: 'scale(.92)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.34,1.4,.64,1)' });
      paint();
    };
    panel.querySelector('.continue').onclick = (e) => {
      if (!count()) return toast('Claim at least one founder');
      busy(e.currentTarget, async () => {
        try { await put('/claims', { ids: matches.filter((m) => m.claimed).map((m) => m.id) }); next(); } catch (error) { fail(error); }
      }, 'Saving');
    };
  },

  // ---- 7. Gmail, optional: skipping is a first-class choice ----
  async mail({ panel, next, go }) {
    const me = await refreshMe().catch(() => state.me);
    if (me.gmail?.connected) {
      panel.innerHTML = `<div class="ob-mail center enter"><div class="mail-mark on">${gmailMark(40)}<span class="mail-check">${icon('check')}</span></div>
        <h1 class="title">Gmail connected</h1><p class="muted">${esc(me.gmail.account || '')}</p></div>`;
      setTimeout(() => panel.isConnected && go('send'), 1100);
      return;
    }
    const can = me.gmail?.canConnect;
    panel.innerHTML = `<div class="ob-mail">${head('Optional', 'Send from your Gmail?', 'Connect it, or skip and send from your own mail app. Both work.')}
      <div class="card mail-card stagger">
        <div class="mail-row" style="--i:0"><span class="mail-logo">${gmailMark(28)}</span><div><b>Connect Gmail</b><p class="small muted">Emails go out from your own address with slide-to-send, and founder replies show up in your Inbox and Tracker automatically.</p></div></div>
        <ul class="mail-points" style="--i:1"><li>${icon('lock')}Only sends what you approve, one email at a time</li><li>${icon('inbox')}Reads only replies to emails you sent here</li><li>${icon('sliders')}Disconnect any time from your profile</li></ul>
        ${can ? '' : `<p class="small faint" style="--i:2">Gmail sign-in is not set up on this server, so emails are sent from your own mail app.</p>`}
        <div class="mail-actions" style="--i:3">${can ? `<button class="btn brand lg" data-connect>${gmailMark(18)}Connect Gmail</button>` : ''}
          <button class="btn lg ${can ? '' : 'primary'}" data-skip>${can ? 'Skip for now' : `Continue ${icon('arrow')}`}</button></div>
      </div>
      <p class="small muted ob-note mail-note">${icon('check')}<span>Skipping is completely fine. You still get "Open in Gmail" and "Copy" for each email, then mark it sent, and tracking still works. You can connect later from your profile.</span></p></div>`;
    panel.querySelector('[data-connect]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      await setStep('mail').catch(() => {});
      location.href = '/api/gmail/connect';
    });
    panel.querySelector('[data-skip]').onclick = () => next();
  },

  // ---- 8. Review and send ----
  async send({ panel, finish }) {
    panel.innerHTML = `${head('Last step', 'Review and send', 'Read each email, change anything, then send. You can also send later from your home page.')}
      <div class="send-progress"><i style="--v:0"></i></div><div class="ob-send"></div>
      <div class="ob-foot static"><button class="btn primary lg" data-finish>Go to my dashboard ${icon('arrow')}</button></div>`;
    panel.querySelector('[data-finish]').onclick = finish;
    await renderSendList(panel.querySelector('.ob-send'), {
      onProgress(sent, total) {
        panel.querySelector('.send-progress i').style.setProperty('--v', total ? sent / total : 0);
        if (total && sent === total) {
          panel.querySelector('[data-finish]').innerHTML = `${icon('check')}All sent · Go to my dashboard`;
          toast(`${plural(total, 'email')} sent`);
        }
      },
    });
  },
};
