// Profile: who you are to the agent (knowledge base and preferences), your connections, and your account.
import { esc, swap, busy, plural } from '../lib/dom.js';
import { icon, gmailMark } from '../lib/icons.js';
import { avatar, ago, fail, toast, confirmDialog, openLayer, closeButton } from '../lib/ui.js';
import { get, post, put, del } from '../lib/api.js';
import { on } from '../lib/stream.js';
import { uploadPdf } from '../lib/files.js';
import { state, refreshMe } from '../state.js';
import { knowledgeHtml } from '../components/knowledge.js';
import { researchFeed } from '../components/research-feed.js';
import { preferencesHtml, bindPreferences } from '../components/preferences.js';
import { startOnboarding } from '../onboarding/index.js';
import { ROLES, LEVELS, STYLES, SIZES } from '../lib/prefs.js';

let stopLive = null;

const chipGroup = (name, options, value) => `<div class="chip-group" data-group="${name}">${options.map(([v, l]) => `<button type="button" class="chip" data-value="${esc(v)}" aria-pressed="${v === value}">${esc(l)}</button>`).join('')}</div>`;

function researchLine(r, knowledge, current) {
  if (r?.running) {
    const step = r.steps.find((s) => s.state === 'active') || r.steps[0];
    return `<span class="spinner"></span><span>${esc(step.label)}${step.detail && step.detail !== 'Waiting' ? ` · <span class="faint">${esc(step.detail)}</span>` : ''}</span>`;
  }
  if (r?.error) return `${icon('x')}<span>Research stopped: ${esc(r.error)}</span>`;
  if (knowledge?.researchedAt) return `${icon('check')}<span>Researched ${esc(ago(knowledge.researchedAt))}${current ? '' : ' · <b>your links changed, run again to update</b>'}</span>`;
  return `${icon('sparkle')}<span>Not researched yet</span>`;
}

// Who this person is, from everything we know: name and photo, headline from research, where they
// are, what they want, their links, and how much the knowledge base holds. Google is only an account detail.
function identityHtml(c, k, me) {
  const b = k.brief || {};
  const level = LEVELS.find(([v]) => v === c.experience)?.[1];
  const meta = [me.location, level, (c.targetRoles || []).slice(0, 2).join(', ')].filter(Boolean);
  const links = [[c.linkedinUrl, 'linkedin', 'LinkedIn'], [c.githubUrl || me.github, 'github', 'GitHub'], [c.portfolioUrl, 'globe', 'Website']].filter(([url]) => /^https?:\/\//.test(url || ''));
  const stats = [[b.projects?.length, 'project'], [b.experience?.length, 'role'], [b.skills?.length, 'skill'],
    [new Set([...(k.pages || []), ...(k.sources || [])].map((p) => p.url)).size, 'source']].filter(([n]) => n);
  const account = me.guest
    ? `<span class="id-account">${icon('lock')}<span>Not linked to Google</span>${me.canLinkGoogle ? '<a href="/auth/google">Save with Google</a>' : ''}</span>`
    : `<span class="id-account ok">${icon('check')}<span>Signed in as ${esc(me.email)}</span></span>`;
  return `<header class="profile-head card enter">
    <div class="id-top">${avatar(me, 84)}
      <div class="id-main"><h1 class="title">${esc(c.name || me.name || 'Your profile')}</h1>
        ${me.headline ? `<p class="id-headline">${esc(me.headline)}</p>` : '<p class="muted">Add your links and run research to fill in your profile.</p>'}
        ${meta.length ? `<p class="id-meta small muted">${meta.map(esc).join('<i></i>')}</p>` : ''}</div></div>
    ${links.length ? `<div class="id-links">${links.map(([url, ic, label]) => `<a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon(ic)}${label}</a>`).join('')}</div>` : ''}
    <div class="id-foot">${stats.length ? `<span class="id-stats">${stats.map(([n, w]) => `<span><b>${n}</b> ${w}${n === 1 ? '' : 's'}</span>`).join('')}${k.researchedAt ? `<span class="faint">researched ${esc(ago(k.researchedAt))}</span>` : ''}</span>` : '<span></span>'}${account}</div>
  </header>`;
}

export async function profileView({ root, isCurrent, id }) {
  stopLive?.();
  await swap(root, `<div class="page narrow"><div class="card skeleton" style="height:140px"></div><div class="card skeleton" style="height:320px;margin-top:20px"></div></div>`);
  let [p, me, prefs] = await Promise.all([get('/profile'), refreshMe(), get('/preferences')]);
  if (!isCurrent()) return;
  const c = p.candidate;
  const k = p.knowledge || {};

  await swap(root, `<div class="page narrow profile">
    ${identityHtml(c, k, me)}

    <section class="card psection enter" style="--i:1"><div class="card-head"><h2 class="ptitle">${icon('sparkle')}Knowledge base</h2>
        <div class="row-gap"><button class="btn sm" data-view-kb ${k.brief ? '' : 'disabled'}>View all</button><button class="btn sm brand" data-research>${icon('refresh')}Research again</button></div></div>
      <div class="card-body"><p class="research-line small muted">${researchLine(p.research, k, p.current)}</p><div class="profile-feed"></div>
        ${k.brief ? `<p class="kb-summary">${esc(k.brief.summary)}</p>
          ${k.brief.skills?.length ? `<div class="kb-tags">${k.brief.skills.slice(0, 14).map((s) => `<span>${esc(s.name)}</span>`).join('')}</div>` : ''}` : ''}
        <h3 class="sub">Where we look <small class="faint links-state"></small></h3>
        <form class="links-form grid-2">
          <label class="field">LinkedIn<input class="input" name="linkedinUrl" type="url" placeholder="https://linkedin.com/in/you" value="${esc(c.linkedinUrl)}"></label>
          <label class="field">GitHub<input class="input" name="githubUrl" type="url" placeholder="https://github.com/you" value="${esc(c.githubUrl)}"></label>
          <label class="field">Website or portfolio<input class="input" name="portfolioUrl" type="url" placeholder="https://you.dev" value="${esc(c.portfolioUrl)}"></label>
          <label class="field">Name, as it appears online<input class="input" name="name" placeholder="Full name" value="${esc(c.name)}"></label>
        </form>
        <h3 class="sub">Documents <small class="faint">Your resume or LinkedIn's "Save to PDF". Read only during research.</small></h3>
        <div class="docs"></div>
        <label class="drop"><input type="file" accept="application/pdf" hidden>${icon('upload')}<span><b>Upload a PDF</b><span class="faint small"> · up to 4 MB, 2 files</span></span></label>
      </div></section>

    <section class="card psection enter" style="--i:2"><div class="card-head"><h2 class="ptitle">${icon('user')}Your role</h2><span class="small faint prefs-state"></span></div>
      <div class="card-body prefs">
        <div class="pref"><span class="pref-label">Roles <small>Pick up to three</small></span>
          <div class="chip-group" data-multi="targetRoles">${ROLES.map((r) => `<button type="button" class="chip" data-value="${esc(r)}" aria-pressed="${(c.targetRoles || []).includes(r)}">${esc(r)}</button>`).join('')}</div></div>
        <div class="pref"><span class="pref-label">Experience</span>${chipGroup('experience', LEVELS, c.experience)}</div>
      </div></section>

    <section class="card psection enter" style="--i:2"><div class="card-head"><h2 class="ptitle">${icon('sliders')}What you are looking for</h2>
        <span class="row-gap"><span class="small faint pref-state"></span><a class="btn sm ghost" href="#agent">${icon('sparkle')}Ask the agent</a></span></div>
      <div class="card-body pref-editor">${preferencesHtml(prefs, c)}</div></section>

    <section class="card psection enter" style="--i:3"><div class="card-head"><h2 class="ptitle">${icon('mail')}Email</h2></div>
      <div class="card-body gmail-card"></div></section>

    <section class="card psection enter" style="--i:4"><div class="card-head"><h2 class="ptitle">${icon('user')}Account</h2></div>
      <div class="card-body account-rows">
        <div class="arow"><div><b>Agent usage today</b><p class="small muted">${me.ai.configured ? `${me.ai.calls} of ${me.ai.limit} calls · $${Number(me.ai.cost || 0).toFixed(3)} · ${plural(me.ai.cacheHits || 0, 'cached answer')}` : 'OpenRouter is not configured on the server'}</p></div>
          ${me.ai.configured ? `<span class="usage"><i style="--v:${me.ai.limit ? Math.min(1, me.ai.calls / me.ai.limit) : 0}"></i></span>` : ''}</div>
        <div class="arow"><div><b>Replay onboarding</b><p class="small muted">Walk through setup again. Your data stays.</p></div><button class="btn sm" data-replay>${icon('refresh')}Replay</button></div>
        <div class="arow"><div><b>Delete account</b><p class="small muted">Removes your profile, drafts, tracking and Gmail connection.</p></div><button class="btn sm danger" data-delete>${icon('trash')}Delete</button></div>
      </div></section></div>`);

  const $ = (s) => root.querySelector(s);

  // ---- Documents ----
  const drawDocs = (docs) => {
    $('.docs').innerHTML = docs.map((d) => `<div class="doc enter">${icon('file')}<span><b>${esc(d.name)}</b><span class="faint small"> · ${Math.round(d.size / 1024)} KB · ${esc(ago(d.addedAt))}</span></span>
      <button class="btn ghost icon-only sm" data-doc="${esc(d.id)}" aria-label="Remove ${esc(d.name)}">${icon('trash')}</button></div>`).join('');
  };
  drawDocs(p.documents);
  const upload = async (file) => {
    if (!file) return;
    const drop = $('.drop');
    drop.classList.add('busy');
    try { drawDocs(await uploadPdf(file, /linkedin|profile/i.test(file.name || '') ? 'linkedin' : 'resume')); toast('PDF added. Run research to use it.'); }
    catch (error) { fail(error); }
    finally { drop.classList.remove('busy'); }
  };
  $('.drop input').onchange = (e) => { const file = e.target.files[0]; e.target.value = ''; upload(file); };
  // Dropping a file on the zone works too, not only clicking it.
  $('.drop').ondragover = (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); };
  $('.drop').ondragleave = (e) => e.currentTarget.classList.remove('over');
  $('.drop').ondrop = (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); upload(e.dataTransfer.files[0]); };
  $('.docs').onclick = async (e) => {
    const b = e.target.closest('[data-doc]');
    if (b) try { drawDocs(await del('/profile/documents/' + b.dataset.doc)); } catch (error) { fail(error); }
  };

  // ---- Links and preferences save as you go ----
  const candidate = { ...c };
  let saveTimer;
  const save = (label = '.prefs-state') => {
    clearTimeout(saveTimer);
    $(label).textContent = 'Saving…';
    saveTimer = setTimeout(async () => {
      try { await put('/profile', { candidate }); $(label).textContent = 'Saved'; } catch (error) { $(label).textContent = ''; fail(error); }
    }, 600);
  };
  $('.links-form').oninput = (e) => { candidate[e.target.name] = e.target.value.trim(); save('.links-state'); };
  $('.prefs').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const multi = chip.parentElement.dataset.multi;
    if (multi) {
      const set = new Set(candidate[multi] || []);
      if (set.has(chip.dataset.value)) set.delete(chip.dataset.value);
      else if (set.size < 3) set.add(chip.dataset.value);
      else return toast('Pick up to three roles');
      candidate[multi] = [...set];
      chip.setAttribute('aria-pressed', String(set.has(chip.dataset.value)));
    } else {
      const group = chip.parentElement.dataset.group;
      candidate[group] = chip.dataset.value;
      for (const b of chip.parentElement.children) b.setAttribute('aria-pressed', String(b === chip));
    }
    save();
  });
  // Preferences save on their own; several quick changes go out as one request.
  let pending = {}, prefTimer;
  const prefState = $('.pref-state');
  bindPreferences($('.pref-editor'), prefs, {
    onChange(patch) {
      Object.assign(pending, patch);
      prefState.textContent = 'Saving…';
      clearTimeout(prefTimer);
      prefTimer = setTimeout(async () => {
        const body = pending; pending = {};
        try { await put('/preferences', { preferences: body }); prefState.textContent = 'Saved'; } catch (error) { prefState.textContent = ''; fail(error); }
      }, 500);
    },
    onSkills(list) { candidate.skills = list; save('.pref-state'); },
  });

  // ---- Research ----
  $('[data-view-kb]').onclick = () => openLayer({ label: 'Knowledge base', className: 'kb-modal', html: `<div class="modal-head"><h2>Your knowledge base</h2>${closeButton()}</div><div class="modal-body">${knowledgeHtml(k)}</div>` });
  $('[data-research]').onclick = async (e) => {
    const ok = await confirmDialog({ title: 'Research your profile again?', body: 'The agent searches the web for your public work and rebuilds your knowledge base. This uses two or three model calls. Your founder matches refresh afterwards.', confirm: 'Research' });
    if (!ok) return;
    busy(e.target.closest('button'), async () => {
      try { await post('/profile/research', { candidate, force: true }); } catch (error) { fail(error); }
    }, 'Starting');
  };
  let feed;
  const live = (r) => {
    if (r?.running && !feed) feed = researchFeed($('.profile-feed'), { name: c.name?.split(' ')[0] });
    feed?.update(r);
  };
  if (p.research?.running) live(p.research);
  const unsubscribe = on('research', (r) => {
    if (!isCurrent()) { stopLive(); return; }
    live(r);
    $('.research-line').innerHTML = researchLine(r, k, true);
    if (r && !r.running && !r.error) { toast('Knowledge base updated'); setTimeout(() => isCurrent() && profileView({ root, isCurrent }), 1800); }
  });
  stopLive = () => { unsubscribe(); feed?.stop(); };

  // ---- Gmail ----
  const drawGmail = (g) => {
    $('.gmail-card').innerHTML = g.connected
      ? `<div class="gmail-row on">${gmailMark(28)}<div><b>Gmail connected</b><p class="small muted">${esc(g.account || 'Your mailbox')} · emails send from your address and replies sync to your Inbox</p></div><span class="badge green dot">Connected</span></div>
        <div class="row-gap"><button class="btn sm" data-check>${icon('check')}Check connection</button><button class="btn sm" data-test>${icon('send')}Send a test to myself</button><button class="btn sm ghost danger" data-disconnect>Disconnect</button></div>`
      : `<div class="gmail-row">${gmailMark(28)}<div><b>Gmail not connected</b><p class="small muted">Optional. Without it, you send from your own mail app and mark emails as sent, so tracking still works.</p></div>
        ${g.canConnect ? '<a class="btn sm brand" href="/api/gmail/connect">Connect Gmail</a>' : '<span class="small faint">Gmail OAuth is not configured on this server</span>'}</div>`;
  };
  drawGmail(me.gmail);
  $('.gmail-card').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.matches('[data-check]')) busy(b, async () => { try { const r = await post('/gmail/check'); toast('Connected as ' + (r.account || 'your account')); } catch (error) { fail(error); } }, 'Checking');
    if (b.matches('[data-test]')) busy(b, async () => {
      try { await post('/outreach/test', { recipient: me.gmail.account || me.email, body: 'This is a test from Sisyphus. Your Gmail connection works.', requestId: crypto.randomUUID() }); toast('Test email sent. Check your inbox.'); }
      catch (error) { fail(error); }
    }, 'Sending');
    if (b.matches('[data-disconnect]')) confirmDialog({ title: 'Disconnect Gmail?', body: 'Sisyphus stops sending and syncing replies. Sent history stays.', confirm: 'Disconnect', danger: true })
      .then((ok) => ok && post('/gmail/disconnect').then(async (g) => { await refreshMe(); drawGmail(g); toast('Gmail disconnected'); }).catch(fail));
  });

  // ---- Account ----
  $('[data-replay]').onclick = () => startOnboarding({ replay: true, onDone: () => profileView({ root, isCurrent }) });
  $('[data-delete]').onclick = () => {
    const layer = openLayer({ label: 'Delete account', html: `<div class="modal-head"><h2>Delete your account?</h2>${closeButton()}</div>
      <div class="modal-body"><p class="muted">This removes your profile, knowledge base, uploaded PDFs, preferences, drafts, mail history, tracking, agent chat, Gmail connection and sessions. Other accounts and the shared startup directory are not affected. You can sign in again and start fresh.</p>
        <label class="field">Type DELETE to confirm<input class="input" name="confirm" autocomplete="off" autofocus></label></div>
      <div class="modal-foot"><button class="btn" data-close>Cancel</button><button class="btn danger solid" data-go disabled>Delete account</button></div>` });
    const input = layer.panel.querySelector('[name=confirm]');
    const go = layer.panel.querySelector('[data-go]');
    input.oninput = () => { go.disabled = input.value !== 'DELETE'; };
    go.onclick = () => busy(go, async () => {
      try {
        await post('/account/delete', { confirmation: 'DELETE' });
        location.replace('/login');
      } catch (error) { fail(error); }
    }, 'Deleting');
  };
  if (id === 'delete-account') {
    history.replaceState(history.state, '', '#profile');
    $('[data-delete]').click();
  }
}
