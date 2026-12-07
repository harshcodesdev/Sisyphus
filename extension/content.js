(() => {
  if (globalThis.SisyphusPanel) return;
  globalThis.SisyphusPanel = true;
  const forms = globalThis.SisyphusForm;
  async function send(type, body = {}) {
    const result = await chrome.runtime.sendMessage({ type: 'sisyphus:' + type, ...body });
    if (result?.error) throw new Error(result.error);
    return result?.data;
  }

  const mount = document.createElement('div');
  mount.id = 'sisyphus-extension-panel';
  const root = mount.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>${globalThis.SisyphusPanelStyle}</style>
    <button class="launcher" hidden aria-label="Reopen Sisyphus">Sisyphus</button>
    <section class="shell" aria-label="Sisyphus application assistant">
      <header><p class="brand"><svg class="mark" viewBox="0 0 128 128" aria-hidden="true"><path fill="#e3e9df" d="M28 28h72a34 34 0 0 0-34 34H28zm72 38H28a34 34 0 0 1 34 34h38z"/></svg>Sisyphus</p>
        <button class="close" data-close aria-label="Hide panel">×</button></header>
      <main>
        <h1 data-title></h1><p class="company" data-company></p>
        <div class="work" hidden><i aria-hidden="true"></i><p data-status role="status"></p></div>
        <details class="activity" hidden><summary>Autofill activity</summary><ol></ol></details>
        <details data-manual hidden><summary></summary><ul></ul></details>
      </main>
      <footer><button data-save>Save to Sisyphus</button><button class="primary" data-autofill>Autofill</button></footer>
    </section>`;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(globalThis.SisyphusPanelStyle);
    root.adoptedStyleSheets = [sheet];
    root.querySelector('style')?.remove();
  } catch { /* fallback to the style inside the shadow root */ }
  document.documentElement.append(mount);
  const $ = (selector) => root.querySelector(selector);
  const shell = $('.shell');
  let profile, job = forms.jobDetails(), card, active = false, attempted = false, busy = false, saving = false;
  let signature = '', seen = new Set(), applyOpened = false, advances = 0, filledTotal = 0, timer, syncing = false;
  let previous, rerun = false, embedWatch;

  function message(text, tone = 'idle') {
    const work = $('.work');
    work.hidden = !text;
    work.dataset.tone = tone;
    $('[data-status]').textContent = text;
  }
  function toolCall(name) {
    const activity = $('.activity');
    const list = activity.querySelector('ol');
    const row = document.createElement('li');
    const label = document.createElement('span');
    const state = document.createElement('span');
    label.textContent = name;
    state.textContent = 'Running…';
    row.dataset.state = 'running';
    row.append(label, state);
    list.append(row);
    if (list.childElementCount > 24) list.firstElementChild.remove();
    activity.hidden = false;
    if (activity.open) list.scrollTop = list.scrollHeight;
    return (result, failed = false) => {
      row.dataset.state = failed ? 'failed' : 'done';
      state.textContent = result;
    };
  }
  function setJob(posting) {
    job = posting;
    $('[data-title]').textContent = job.title || 'Job application';
    $('[data-company]').textContent = [job.employer, job.location].filter(Boolean).join(' · ');
  }
  function sameApplication(posting) {
    if (!posting?.url || posting.url === job.url) return true;
    const current = new URL(job.url);
    // An active run can follow the job to its apply or confirmation route. A different listing needs a new click.
    return /\b(?:apply|application|thank-you|success|confirmation)\b/i.test(current.pathname);
  }
  function controls() {
    $('[data-autofill]').disabled = busy || card?.stage === 'Applied';
    $('[data-save]').disabled = saving || Boolean(card);
    $('[data-save]').textContent = card ? (card.stage === 'Saved' ? 'Saved ✓' : card.stage + ' ✓') : 'Save to Sisyphus';
  }
  function display(open) {
    shell.hidden = !open;
    $('.launcher').hidden = open;
    mount.style.height = open ? '' : '0';
    mount.style.pointerEvents = open ? '' : 'none';
  }
  function action(selector, handler) {
    $(selector).addEventListener('click', (event) => { if (event.isTrusted) void handler(); });
  }
  action('[data-close]', () => display(false));
  action('.launcher', () => display(true));
  chrome.runtime.onMessage.addListener((event) => {
    if (event?.type === 'sisyphus:show') display(true);
  });

  async function ensureAccount() {
    try { profile = await send('account'); }
    catch {
      message('Connecting your workspace…', 'working');
      await send('connect');
      profile = await send('account');
    }
  }
  function ashbyPath() {
    const paths = new Set();
    for (const iframe of document.querySelectorAll('iframe[src]')) {
      if (!iframe.getClientRects().length || iframe.closest('[hidden],[aria-hidden="true"],[inert]') ||
          getComputedStyle(iframe).visibility === 'hidden') continue;
      const src = new URL(iframe.src);
      if (src.origin !== 'https://jobs.ashbyhq.com') continue;
      const path = src.pathname.replace(/\/(?:application|apply)?\/?$/, '');
      if (/^\/[\w-]+\/[0-9a-f-]{36}$/i.test(path)) paths.add(path);
    }
    if (paths.size === 1) return paths.values().next().value;
  }
  async function scanApplication() {
    const path = ashbyPath();
    if (path) {
      const embedded = await send('ashby', { operation: 'scan', path }).catch(() => null);
      if (embedded && path === ashbyPath()) {
        return { ...embedded, path, fields: embedded.fields.map((field) => ({ ...field, id: 'ashby-' + field.id })), nodes: new Map() };
      }
    }
    return forms.scan();
  }
  function useEmbeddedJob(found) {
    if (!found.path || !found.job?.title || found.job.title === job.title) return;
    setJob({ ...job, title: found.job.title, location: found.job.location || job.location, description: found.job.description || job.description });
  }
  const shape = ({ fields, run }) => JSON.stringify([run, fields.map(({ id, type, label, options }) => [id, type, label, options.map(({ value }) => value)])]);
  const fileFrom = ({ name, data }) => new File([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], name, { type: 'application/pdf' });
  const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  async function aiPlan(fields) {
    const response = await send('plan', { job, fields, generate: true });
    if (!response.planId) return response;
    for (let i = 0; i < 80; i++) {
      await wait(i < 5 ? 700 : 2000);
      const result = await send('poll-plan', { planId: response.planId });
      if (!result.pending) return result;
    }
    throw new Error('AI timed out.');
  }

  function showManual(fields) {
    const manual = $('[data-manual]');
    manual.hidden = !fields.length;
    manual.querySelector('summary').textContent = fields.length + (fields.length === 1 ? ' field needs review' : ' fields need review');
    manual.querySelector('ul').replaceChildren(...fields.map(({ label }) => {
      const item = document.createElement('li');
      item.textContent = label;
      return item;
    }));
  }

  async function applyAnswers(result, original, found) {
    const before = filledTotal;
    for (const answer of result.suggestions || []) {
      const originalField = original.get(answer.id);
      if (!originalField) continue;
      // A site can re-render validation or replace a field after another field changes.
      const live = await scanApplication();
      if (live.run !== found.run || live.path !== found.path) continue;
      const field = live.fields.find(({ id }) => id === answer.id);
      if (!field || field.filled || field.label !== originalField.label || field.type !== originalField.type) continue;
      try {
        const resume = answer.kind === 'resume' ? await send('file', { documentId: answer.documentId }) : null;
        if (live.path) {
          if (live.path !== ashbyPath()) continue;
          const outcome = await send('ashby', { operation: 'fill', path: live.path, run: live.run,
            answer: { id: field.id.slice(6), label: field.label, type: field.type, kind: answer.kind, value: answer.value, resume } });
          if (outcome === 'filled') filledTotal++;
          continue;
        }
        const file = resume ? fileFrom(resume)
          : answer.kind === 'cover' ? forms.coverPdf(answer.value) : null;
        const outcome = field.type === 'combobox' ? await forms.fillChoice(live.nodes.get(field.id), answer)
          : forms.fill(live.nodes.get(field.id), { value: answer.value, file });
        if (outcome === 'filled') filledTotal++;
      } catch { /* this field stays in the manual list */ }
    }
    return filledTotal - before;
  }

  async function start({ explicit = false } = {}) {
    if (busy) { rerun = true; return; }
    busy = true;
    controls();
    let finishCall;
    try {
      if (explicit) {
        const activity = $('.activity');
        activity.querySelector('ol').replaceChildren();
        activity.open = true;
        showManual([]);
        await ensureAccount();
        if (previous) {
          const restored = await send('continue');
          setJob(restored.job);
          card = restored.card;
          attempted = restored.attempted === true;
          previous = null;
        }
        active = true;
        seen = new Set();
        filledTotal = 0;
        applyOpened = false;
        advances = 0;
        useEmbeddedJob(await scanApplication());
        await send('start', { job });
      } else if (!active || !profile) return;

      if (await checkConfirmation()) return;
      message('Finding application fields…', 'working');
      const scanned = toolCall('Scan application fields');
      finishCall = scanned;
      let found = await scanApplication();
      useEmbeddedJob(found);
      watchRoots();
      if (!embedWatch && ashbyPath()) embedWatch = setInterval(() => {
        if (!active || !ashbyPath()) { clearInterval(embedWatch); embedWatch = null; }
        else if (!busy) schedule();
      }, 1200);
      if (!found.fields.length && !applyOpened) {
        const opener = !found.path && forms.findApplyControl();
        const openedEmbedded = found.path && await send('ashby', { operation: 'open', path: found.path, run: found.run });
        if (opener || openedEmbedded) {
          scanned('0 fields');
          const open = toolCall('Open application form');
          finishCall = open;
          applyOpened = true;
          message('Opening the application…', 'working');
          if (opener?.tagName === 'A' && opener.target === '_blank') location.assign(opener.href);
          else opener?.click();
          for (let i = 0; i < 8 && !found.fields.length; i++) { await wait(150); found = await scanApplication(); }
          open(found.fields.length ? found.fields.length + ' fields found' : 'Waiting for fields');
        }
      }
      if (finishCall === scanned) scanned(found.fields.length + (found.fields.length === 1 ? ' field' : ' fields') + (found.path ? ' in Ashby' : ''));
      finishCall = null;
      signature = shape(found);
      if (!found.fields.length) {
        showManual([]);
        message('No application fields detected. Try Autofill again once the fields appear.');
        return;
      }
      const empty = found.fields.filter((field) => !field.filled);
      const original = new Map(empty.map((field) => [field.id, field]));
      let warning;
      if (empty.length) {
        message('Filling saved details…', 'working');
        finishCall = toolCall('Match saved profile');
        const basic = await send('plan', { job, fields: empty, generate: false });
        finishCall(basic.suggestions.length + ' matched');
        if (basic.suggestions.length) {
          finishCall = toolCall('Fill saved details');
          finishCall(await applyAnswers(basic, original, found) + ' filled');
        }
        finishCall = null;
        const remaining = (await scanApplication()).fields.filter((field) => !field.filled && original.has(field.id));
        if (remaining.length && basic.needsAI !== false) {
          message('Working on the remaining questions…', 'working');
          const drafted = toolCall('Analyze remaining questions');
          try {
            const result = await aiPlan(remaining);
            drafted(result.warning ? 'Unavailable' : result.suggestions.length + ' matched', Boolean(result.warning));
            if (result.suggestions.length) {
              finishCall = toolCall('Fill suggested answers');
              finishCall(await applyAnswers(result, original, found) + ' filled');
              finishCall = null;
            }
            warning = result.warning;
          } catch {
            drafted('Couldn’t finish', true);
            finishCall?.('Couldn’t finish', true);
            finishCall = null;
            warning = 'AI couldn’t finish this step.';
          }
        }
      }

      const final = await scanApplication();
      const remaining = final.fields.filter((field) => !field.filled);
      showManual(remaining);
      seen.add(signature);
      if (shape(final) !== signature && final.fields.some(({ id }) => !found.fields.some((field) => field.id === id))) {
        rerun = true;
        return;
      }
      const step = forms.applicationSteps();
      const numberedStep = found.fields.some(({ required }) => required) && !remaining.some(({ required }) => required) &&
        step.current && step.current < step.total;
      const uploadedResumeStep = final.fields.length === 1 && final.fields[0].type === 'file' && final.fields[0].filled &&
        /r[eé]sum[eé]|\bcv\b/i.test(final.fields[0].label);
      const next = !found.path && (numberedStep || uploadedResumeStep) && advances < 6 && forms.nextControl();
      if (next) {
        finishCall = toolCall('Advance application step');
        advances++;
        message(step.current ? 'Opening step ' + (step.current + 1) + '…' : 'Opening the next step…', 'working');
        next.click();
        finishCall('Next clicked');
        schedule();
        return;
      }
      message(warning || (filledTotal ? filledTotal + ' filled. Review before you submit.' : remaining.length ? 'Some fields need your input.' : 'Ready for your review.'));
    } catch (error) {
      finishCall?.('Couldn’t finish', true);
      message(error.message, 'error');
    }
    finally {
      busy = false;
      controls();
      if (rerun) { rerun = false; schedule(); }
    }
  }
  action('[data-autofill]', () => start({ explicit: true }));
  action('[data-save]', async () => {
    if (saving || card) return;
    saving = true;
    controls();
    try {
      await ensureAccount();
      useEmbeddedJob(await scanApplication());
      card = await send('track', { job, applied: false });
      if (!busy) message('Saved to your Jobs tracker.');
    } catch (error) { message(error.message, 'error'); }
    finally { saving = false; controls(); }
  });

  const successText = /\b(?:application (?:has been |was )?(?:successfully )?(?:submitted|received)|thank you for (?:applying|submitting your application))\b/i;
  function confirmation() {
    return forms.roots().some((item) => [...item.querySelectorAll('h1,h2,[role=status],[role=alert],.application-confirmation')].slice(0, 60).some((node) =>
      node.getClientRects().length && successText.test(node.textContent.slice(0, 250))));
  }
  async function checkConfirmation() {
    if (!attempted || syncing || !profile || !confirmation() || (card && card.stage !== 'Saved')) return false;
    syncing = true;
    try {
      card = await send('track', { job, applied: true });
      attempted = false;
      active = false;
      controls();
      message('Application recorded in your tracker.');
      return true;
    } catch (error) { message(error.message, 'error'); return false; }
    finally { syncing = false; }
  }
  function noteSubmit(event) {
    if (!event.isTrusted || !profile || (!active && !card) || attempted) return;
    const target = event.submitter || event.target.closest?.('button,input[type=submit],[role=button]');
    if (!target) return;
    const label = (target.textContent || target.value || '').trim();
    const final = event.type === 'submit' ? /^(?!next\b|continue\b|review\b|back\b).*\b(?:apply|submit|send|finish)\b/i.test(label)
      : /\b(?:submit|send|finish) (?:your )?application\b/i.test(label);
    if (final) { attempted = true; void send('submit-intent').catch(() => {}); schedule(); }
  }

  function schedule() {
    clearTimeout(timer);
    if (!active && !attempted) return;
    timer = setTimeout(async () => {
      if (await checkConfirmation()) return;
      if (!active || !profile) return;
      watchRoots();
      const next = shape(await scanApplication());
      if (next === signature || seen.has(next)) return;
      if (busy) { rerun = true; return; }
      await start();
    }, 330);
  }
  const observer = new MutationObserver((records) => { if (records.some(({ target }) => target !== mount)) schedule(); });
  const observed = new WeakSet();
  function watchRoots() {
    for (const item of forms.roots()) {
      if (observed.has(item)) continue;
      observed.add(item);
      observer.observe(item, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'disabled', 'class', 'style'] });
      item.addEventListener('submit', noteSubmit, true);
      item.addEventListener('click', noteSubmit, true);
    }
  }

  setJob(job);
  controls();
  watchRoots();
  (async () => {
    try {
      const state = await send('resume');
      previous = state.previous;
      if (state.job && !sameApplication(state.job)) {
        await send('reset');
        return;
      }
      if (state.job) setJob(state.job);
      active = state.active;
      attempted = state.attempted === true;
      card = state.card;
      controls();
      try { profile = await send('account'); } catch { profile = null; }
      if (profile && !(await checkConfirmation()) && active && card?.stage !== 'Applied') await start();
    } catch (error) { message(error.message, 'error'); }
  })();
})();
