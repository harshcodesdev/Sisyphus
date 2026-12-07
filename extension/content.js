(() => {
  if (globalThis.SisyphusPanel) return;
  globalThis.SisyphusPanel = true;
  const forms = globalThis.SisyphusForm;
  const send = async (type, body = {}) => {
    const result = await chrome.runtime.sendMessage({ type: 'sisyphus:' + type, ...body });
    if (result?.error) throw new Error(result.error);
    return result?.data;
  };

  const mount = document.createElement('div');
  mount.id = 'sisyphus-extension-panel';
  const root = mount.attachShadow({ mode: 'closed' });
  // Static template only. Page labels and model output are inserted with textContent/value.
  root.innerHTML = `<style>${globalThis.SisyphusPanelStyle}</style>
    <button class="launcher" hidden aria-label="Reopen Sisyphus">Sisyphus</button>
    <section class="shell" aria-label="Sisyphus job assistant">
      <header><p class="brand"><svg class="mark" viewBox="0 0 128 128" aria-hidden="true"><path fill="#e3e9df" d="M28 28h72a34 34 0 0 0-34 34H28zm72 38H28a34 34 0 0 1 34 34h38z"/></svg>Sisyphus</p><button class="icon" data-close title="Hide panel" aria-label="Hide panel">×</button></header>
      <main>
        <p class="eyebrow">Application assistant</p><h1>Apply with Sisyphus</h1>
        <p class="muted">Use your saved profile and review each answer before filling.</p>
        <div class="card row spread"><span data-account class="small muted">Checking your account…</span>
          <button class="primary" data-connect hidden>Sign in with Google</button><button class="link" data-logout hidden>Disconnect</button>
          <a class="button" data-profile target="_blank" rel="noopener noreferrer" hidden>Manage résumé PDFs ↗</a></div>
        <details class="card" data-details hidden><summary>Application contact details</summary>
          <label>Phone number<input data-phone type="tel" maxlength="48"></label>
          <label>Current city<input data-city maxlength="100"></label>
          <label>Current country<input data-country maxlength="100"></label>
          <button class="link" data-save-details>Save contact details</button>
        </details>
        <div class="card">
          <div class="row spread"><strong data-job-name></strong><button class="link" data-save>Save job</button></div>
          <p data-job-company class="small muted"></p>
          <details class="subtle"><summary>Edit job details</summary>
            <label>Job title<input data-job-title maxlength="200"></label>
            <label>Company<input data-employer maxlength="160"></label>
            <label>Location<input data-location maxlength="160"></label>
          </details>
        </div>
        <div class="progress" aria-label="Autofill progress"><span data-step="analyze">Find fields</span><span data-step="review">Review answers</span><span data-step="fill">Fill this step</span></div>
        <p class="status" data-status role="status">Open the application form, then find fields.</p>
        <button data-continue hidden>Continue previous application</button>
        <div class="card review" data-review hidden><h2>Review answers</h2>
          <p class="small muted" data-review-note>Check what you want to use. Fields you’ve already filled are kept.</p>
          <div data-answers></div>
          <details data-manual hidden><summary></summary><ul class="manual"></ul></details>
        </div>
        <p class="small muted subtle" data-next>For a multi-step application, use the site’s Next button. Sisyphus can scan the next step as it opens.</p>
      </main>
      <div class="footer"><button data-reset hidden>Start over</button><button data-applied>Mark applied</button>
        <button class="primary" data-analyze>Find fields</button><button class="primary" data-fill hidden>Fill selected</button></div>
    </section>`;
  // Constructed stylesheets also keep the panel styled on sites that block inline styles.
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(globalThis.SisyphusPanelStyle);
    root.adoptedStyleSheets = [sheet];
    root.querySelector('style')?.remove();
  } catch { /* use the shadow style element if constructed stylesheets are unavailable */ }
  document.documentElement.append(mount);
  const $ = (selector) => root.querySelector(selector);
  const status = $('[data-status]');
  const shell = $('.shell');
  const answers = $('[data-answers]');
  let profile, job = forms.jobDetails(), card, running = false, active = false, attempted = false;
  let plan, signature = '', waitingForNext = false, timer, changedWhileRunning = false;
  let resumeJob = false, confirming = false;

  const setStatus = (message, error = false) => { status.textContent = message; status.classList.toggle('error', error); };
  function phase(step) {
    for (const chip of root.querySelectorAll('[data-step]')) {
      chip.classList.toggle('current', chip.dataset.step === step);
      if (chip.dataset.step === step) chip.setAttribute('aria-current', 'step');
      else chip.removeAttribute('aria-current');
    }
  }
  function setJob(value) {
    job = { ...job, ...value };
    $('[data-job-name]').textContent = job.title || 'Current job page';
    $('[data-job-company]').textContent = [job.employer, job.location].filter(Boolean).join(' · ');
    $('[data-job-title]').value = job.title;
    $('[data-employer]').value = job.employer;
    $('[data-location]').value = job.location;
  }
  function editedJob() {
    return { ...job, title: $('[data-job-title]').value.trim(), employer: $('[data-employer]').value.trim(), location: $('[data-location]').value.trim() };
  }
  function updateControls() {
    $('[data-connect]').hidden = Boolean(profile);
    $('[data-logout]').hidden = !profile;
    $('[data-profile]').hidden = !profile || !$('[data-profile]').hasAttribute('href');
    $('[data-details]').hidden = !profile;
    $('[data-account]').textContent = profile ? profile.email : 'Connect your workspace';
    for (const selector of ['[data-analyze]', '[data-fill]', '[data-save]', '[data-applied]', '[data-logout]', '[data-reset]']) $(selector).disabled = !profile || running;
    $('[data-reset]').hidden = !active;
    $('[data-applied]').hidden = card && card.stage !== 'Saved';
    $('[data-save]').textContent = card ? card.stage : 'Save job';
  }
  function visibility(open) {
    shell.hidden = !open;
    $('.launcher').hidden = open;
    mount.style.height = open ? '' : '0';
    mount.style.pointerEvents = open ? '' : 'none';
    $('.launcher').style.pointerEvents = 'auto';
  }
  function trusted(selector, callback) {
    $(selector).addEventListener('click', (event) => { if (event.isTrusted) void callback(); });
  }
  trusted('[data-close]', () => visibility(false));
  trusted('.launcher', () => visibility(true));
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'sisyphus:show') { visibility(true); void account(); }
  });

  async function account() {
    try { profile = await send('account'); }
    catch { profile = null; }
    for (const key of ['phone', 'city', 'country']) $('[data-' + key + ']').value = profile?.details?.[key] || '';
    updateControls();
  }
  trusted('[data-save-details]', async () => {
    if (!profile || running) return;
    const button = $('[data-save-details]');
    button.disabled = true;
    try {
      const details = Object.fromEntries(['phone', 'city', 'country'].map((key) => [key, $('[data-' + key + ']').value]));
      profile.details = await send('details', { details });
      setStatus('Contact details saved. Find fields again to use them.');
    } catch (error) { setStatus(error.message, true); }
    finally { button.disabled = false; }
  });
  trusted('[data-connect]', async () => {
    const button = $('[data-connect]');
    button.disabled = true;
    setStatus('Opening your Sisyphus sign-in…');
    try {
      await send('connect');
      await account();
      if (!profile) throw new Error('Could not connect your workspace.');
      setStatus('Connected. You can save this job or scan its application form.');
    } catch (error) { setStatus(error.message, true); }
    finally { button.disabled = false; }
  });
  trusted('[data-logout]', async () => {
    try { await send('logout'); }
    catch (error) { setStatus(error.message, true); }
    profile = null;
    plan = null;
    $('[data-review]').hidden = true;
    $('[data-fill]').hidden = true;
    updateControls();
  });

  function signatureOf(fields) {
    return JSON.stringify(fields.map(({ id, type, label, options }) => [id, type, label, options.map(({ value }) => value)]));
  }
  const toFile = ({ name, data }) => new File([Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0))], name, { type: 'application/pdf' });

  function showPlan(result, fields) {
    answers.replaceChildren();
    const byId = new Map(fields.map((field) => [field.id, field]));
    const items = [];
    for (const item of result.suggestions || []) {
      const field = byId.get(item.id);
      if (!field) continue;
      const row = document.createElement('div');
      row.className = 'answer';
      const label = document.createElement('label');
      const checked = document.createElement('input');
      checked.type = 'checkbox';
      checked.checked = item.kind === 'value';
      label.append(checked, ' ' + field.label);
      row.append(label);
      let value;
      if (item.kind === 'resume') {
        value = document.createElement('select');
        for (const doc of profile.documents || []) {
          const option = document.createElement('option');
          option.value = doc.id;
          option.textContent = doc.name;
          value.append(option);
        }
        value.value = item.documentId;
        if (!value.value) checked.disabled = true;
      } else if (['radio', 'select'].includes(field.type)) {
        value = document.createElement('select');
        for (const choice of field.options) {
          const option = document.createElement('option');
          option.value = choice.value;
          option.textContent = choice.label;
          value.append(option);
        }
        value.value = item.value;
      } else {
        value = document.createElement(field.type === 'textarea' || item.kind === 'cover' ? 'textarea' : 'input');
        value.value = item.value;
      }
      value.setAttribute('aria-label', item.kind === 'resume' ? 'Choose résumé for ' + field.label : field.label + ' answer');
      value.maxLength = field.maxLength || 5000;
      row.append(value);
      answers.append(row);
      items.push({ field, item, checked, value });
    }
    const manual = (result.manual || []).map((id) => byId.get(id)?.label).filter(Boolean);
    const details = $('[data-manual]');
    details.hidden = !manual.length;
    details.querySelector('summary').textContent = manual.length + ' to complete manually';
    details.querySelector('ul').replaceChildren(...manual.map((value) => {
      const li = document.createElement('li'); li.textContent = value; return li;
    }));
    $('[data-review]').hidden = false;
    $('[data-fill]').hidden = !items.length;
    phase('review');
    return items;
  }

  async function analyze(generate = true) {
    if (running || !profile) return;
    active = true;
    waitingForNext = false;
    changedWhileRunning = false;
    running = true;
    updateControls();
    phase('analyze');
    setStatus('Finding visible fields and loading your profile…');
    try {
      const found = forms.scan();
      watchFormRoots();
      const step = forms.applicationSteps();
      $('[data-next]').textContent = step.total
        ? 'Application step ' + step.current + ' of ' + step.total + '. Use the site’s Next button to show the next set of fields.'
        : step.hasNext ? 'This form has a next step. Sisyphus will scan new fields as the site shows them.'
          : 'Check the filled fields on the page before using the site’s Next or Submit button.';
      signature = signatureOf(found.fields);
      if (!found.fields.length) {
        await send('start', { job: editedJob() });
        plan = null;
        $('[data-review]').hidden = true;
        $('[data-fill]').hidden = true;
        waitingForNext = true;
        setStatus('No visible application fields. Open the form or its next section and try again.');
        return;
      }
      setStatus('Matching ' + found.fields.length + ' fields to your profile…');
      const result = await send('plan', { fields: found.fields, job: editedJob(), generate });
      plan = { items: showPlan(result, found.fields), fields: found.fields, signature };
      const files = plan.items.some(({ item }) => item.kind !== 'value');
      setStatus(result.warning || (plan.items.length ? plan.items.length + ' suggestions ready to review.' + (files ? ' Select files to attach.' : '') : 'No supported profile answers for this step.'));
    } catch (error) { setStatus(error.message, true); }
    finally {
      running = false;
      updateControls();
      if (changedWhileRunning) schedule();
    }
  }
  trusted('[data-analyze]', () => analyze());
  trusted('[data-continue]', async () => {
    try {
      const state = await send('continue');
      setJob(state.job);
      active = true; resumeJob = true; attempted = state.attempted === true; card = state.card;
      $('[data-continue]').hidden = true;
      updateControls();
      await checkConfirmation();
      if (!confirmation() && (!card || card.stage === 'Saved')) await analyze();
    } catch (error) { setStatus(error.message, true); }
  });
  trusted('[data-fill]', async () => {
    if (!plan || running || !profile) return;
    const found = forms.scan();
    if (signatureOf(found.fields) !== plan.signature) { await analyze(); return; }
    running = true;
    updateControls();
    phase('fill');
    const counts = { filled: 0, existing: 0, skipped: 0 };
    const selected = plan.items.filter((entry) => entry.checked.checked && entry.value.value);
    setStatus('Filling the fields you selected…');
    try {
      for (const { field, item, value } of selected) {
        try {
          const nodes = found.nodes.get(field.id);
          const text = value.value;
          const file = item.kind === 'resume' ? toFile(await send('file', { documentId: text }))
            : item.kind === 'cover' ? forms.coverPdf(text) : null;
          const outcome = forms.fill(nodes, { value: text, file });
          if (outcome in counts) counts[outcome]++;
          else counts.skipped++;
        } catch { counts.skipped++; }
      }
      waitingForNext = true;
      const parts = [counts.filled + ' filled', counts.existing && counts.existing + ' already filled', counts.skipped && counts.skipped + ' need manual entry'].filter(Boolean);
      setStatus(parts.join(' · ') + '. Review the page, then use its Next or Submit button.');
    } finally { running = false; updateControls(); schedule(); }
  });

  async function track(applied = false) {
    card = await send('track', { job: editedJob(), applied });
    setStatus(applied ? 'Tracker updated to ' + card.stage + '.' : 'Job saved to your tracker.');
    updateControls();
  }
  trusted('[data-save]', async () => {
    try { await track(); }
    catch (error) { setStatus(error.message, true); }
  });
  trusted('[data-applied]', async () => {
    if (!confirm('Did you submit this application? Sisyphus will update your tracker.')) return;
    try { await track(true); }
    catch (error) { setStatus(error.message, true); }
  });
  trusted('[data-reset]', async () => {
    try {
      await send('reset');
      active = false; plan = null; card = null; attempted = false; waitingForNext = false; resumeJob = false; signature = '';
      setJob(forms.jobDetails());
      $('[data-review]').hidden = true;
      $('[data-fill]').hidden = true;
      phase('analyze');
      setStatus('Ready for a new application.');
      updateControls();
    } catch (error) { setStatus(error.message, true); }
  });

  const successText = /\b(?:application (?:has been |was )?(?:successfully )?(?:submitted|received)|thank you for (?:applying|submitting your application))\b/i;
  function confirmation() {
    return [...document.querySelectorAll('h1,h2,[role=status],[role=alert],.application-confirmation')].slice(0, 60).some((node) =>
      node.getClientRects().length && successText.test(node.textContent.slice(0, 250)));
  }
  async function checkConfirmation() {
    if (!attempted || confirming || !profile || !confirmation() || card && card.stage !== 'Saved') return;
    confirming = true;
    try { await track(true); attempted = false; }
    catch (error) { setStatus('The page confirms submission. ' + error.message, true); }
    finally { confirming = false; }
  }
  function noteSubmit() {
    if (!active || !profile) return;
    if (!attempted) { attempted = true; void send('submit-intent').catch(() => {}); }
    schedule();
  }
  function onSubmit(event) {
    if (!event.isTrusted) return;
    const control = event.submitter;
    if (control && /^(next|continue|review|back)\b/i.test((control.textContent || control.value || '').trim())) return;
    if (control && /\b(?:submit|send|finish|apply)\b/i.test(control.textContent || control.value || '')) noteSubmit();
  }
  function onClick(event) {
    const control = event.target.closest?.('button,input[type=submit],[role=button]');
    if (event.isTrusted && control && /\b(?:submit|send|finish) (?:your )?application\b/i.test(control.textContent || control.value || '')) noteSubmit();
  }
  function schedule() {
    clearTimeout(timer);
    if (!active) return;
    timer = setTimeout(async () => {
      watchFormRoots();
      await checkConfirmation();
      if (running) { changedWhileRunning = true; return; }
      if (!profile || card && card.stage !== 'Saved' || confirmation()) return;
      const next = signatureOf(forms.scan().fields);
      if (next !== signature && (waitingForNext || plan || resumeJob)) await analyze();
    }, 420);
  }
  const observer = new MutationObserver((records) => {
    if (records.some((record) => record.target !== mount)) schedule();
  });
  const observed = new WeakSet();
  function watchFormRoots() {
    for (const formRoot of forms.roots()) {
      if (observed.has(formRoot)) continue;
      observed.add(formRoot);
      observer.observe(formRoot, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'disabled', 'class', 'style'] });
      formRoot.addEventListener('submit', onSubmit, true);
      formRoot.addEventListener('click', onClick, true);
    }
  }
  watchFormRoots();

  setJob(job);
  phase('analyze');
  (async () => {
    try {
      const state = await send('resume');
      active = state.active;
      $('[data-profile]').href = new URL('/#profile', state.appOrigin).href;
      if (state.previous) {
        $('[data-continue]').hidden = false;
        $('[data-continue]').textContent = 'Continue ' + (state.previous.job.title || 'previous application');
      }
      if (active) {
        if (state.job) setJob(state.job);
        card = state.card;
        attempted = state.attempted === true;
        resumeJob = true;
      }
      await account();
      if (profile && active) {
        await checkConfirmation();
        if (!confirmation() && (!card || card.stage === 'Saved')) await analyze();
      }
    } catch (error) { setStatus(error.message, true); }
  })();
})();
