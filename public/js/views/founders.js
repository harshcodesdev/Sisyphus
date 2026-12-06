// Home: founders who could hire you. Claim the ones you want; emails are written for each.
import { esc, firstName, swap, busy, external, plural, motionOk } from '../lib/dom.js';
import { icon, gmailMark } from '../lib/icons.js';
import { logo, logoStack, ago, avatar, fail, openLayer, closeButton, confirmDialog, toast } from '../lib/ui.js';
import { get, post, put } from '../lib/api.js';
import { state } from '../state.js';
import { openKnowledge } from '../components/knowledge.js';
import { composerHtml, bindComposer } from '../components/composer.js';

export function skeleton(title = 'Finding founders for you') {
  return `<div class="page founders"><header class="page-head founders-head"><div class="headline"><div class="logo-stack">${[-6, 4, -3].map((r) => `<span class="logo skeleton" style="--r:${r}deg"></span>`).join('')}</div>
    <h1 class="display">${esc(title)}</h1></div><div class="head-meta"><p class="muted agent-line" aria-live="polite">Loading your shortlist</p></div></header>
    <div class="founders-layout"><div class="card">${Array.from({ length: 4 }, (_, i) => `<div class="match-row enter" style="--i:${i}"><div class="skeleton" style="width:44px;height:44px;border-radius:12px"></div>
    <div class="match-head" style="display:grid;gap:8px"><div class="skeleton" style="height:16px;width:40%"></div><div class="skeleton" style="height:12px;width:70%"></div></div>
    <div class="match-main" style="display:grid;gap:8px"><div class="skeleton" style="height:12px;width:90%"></div><div class="skeleton" style="height:12px;width:60%"></div></div></div>`).join('')}</div>
    <div class="card skeleton enter" style="height:440px;--i:2"></div></div></div>`;
}

function badges(m) {
  const out = [];
  if (m.opening) out.push(`<span class="badge blue dot">Hiring · ${esc(ago(m.opening.posted))}</span>`);
  // Sent shows on the claim button, so the title only flags a written email.
  if (!m.sentAt && m.draft) out.push(`<span class="badge green">${gmailMark(13)}Email written</span>`);
  return out.join('');
}

const claimLabel = (m) => m.sentAt ? icon('check') + 'Sent' : m.claimed ? icon('check') + 'Claimed' : icon('plus') + 'Claim';

function row(m, i) {
  return `<article class="match-row ${m.claimed && !m.sentAt ? 'is-claimed' : ''}" data-id="${m.id}" style="--i:${i}">
    ${logo(m)}
    <div class="match-head">
      <div class="match-title"><a href="#founders/${m.id}">${esc(m.name)}</a>${badges(m)}</div>
      <p class="muted match-sub">${esc(m.description || m.sector || '')}</p>
    </div>
    <div class="row-actions"><button class="claim ${m.claimed ? 'on' : ''}" aria-pressed="${m.claimed}" aria-label="${m.claimed ? 'Unclaim' : 'Claim'} ${esc(m.name)}" ${m.sentAt ? 'disabled' : ''}>${claimLabel(m)}</button>
      ${m.sentAt ? '' : `<button class="ignore" aria-label="Ignore ${esc(m.name)}" data-tip="Ignore">${icon('x')}</button>`}</div>
    <div class="match-main">
      ${m.contact ? `<p class="match-person">${avatar({ name: m.contact.name }, 20)}<b>${esc(m.contact.name)}</b><span class="faint">· ${esc(m.contact.role || 'Founder')}</span></p>`
        : `<p class="match-person faint">${icon('user')}Founder not found yet</p>`}
      <p class="match-reason">${esc(m.reason)} ${m.details || m.opening ? `<button class="link details-toggle" aria-expanded="false">Details ${icon('down')}</button>` : ''}</p>
      <div class="collapse"><div><div class="match-details">${m.details ? `<p>${esc(m.details)}</p>` : ''}
        ${m.opening ? `<p class="small">${icon('briefcase')} ${external(m.opening.url, m.opening.title)}${m.opening.location ? ` <span class="faint">· ${esc(m.opening.location)}</span>` : ''}</p>` : ''}
        <a class="small open-link" href="#founders/${m.id}">Open ${esc(m.name)} ${icon('arrow')}</a></div></div></div>
    </div>
  </article>`;
}

const pickSample = (matches) => matches.find((m) => m.claimed && m.draft && !m.sentAt) || matches.find((m) => m.draft);

function sample(matches) {
  const pick = pickSample(matches);
  if (!pick) {
    const claimed = matches.filter((m) => m.claimed && !m.sentAt).length;
    return `<div class="sample-empty"><div class="sample-art">${icon('mail')}</div><h3>Your emails</h3>
      <p class="muted">We write a short, specific email to each founder you claim, from your real work. You approve every one.</p>
      <button class="btn primary" data-write ${claimed ? '' : 'disabled'}>${icon('sparkle')}${claimed ? `Write ${plural(claimed, 'email')}` : 'Claim a founder first'}</button></div>`;
  }
  return `<div class="sample-to">${logo(pick, 'sm')}<div><span><span class="faint">To </span><b>${esc(pick.contact?.name || pick.name + ' team')}</b></span>
      <span class="faint small">${esc([pick.contact?.role, pick.name].filter(Boolean).join(', '))}</span></div></div>
    <div class="sample-subject"><span class="faint">Subject</span> <b>${esc(pick.draft.subject)}</b></div>
    <div class="sample-body"><p>${esc(pick.draft.body).replace(/\n\n+/g, '</p><p>').replace(/\n/g, '<br>')}</p></div>
    <button class="link read-full" data-read="${pick.id}">Read and edit the full email ${icon('arrow')}</button>`;
}

function emptyView(data) {
  return `<div class="page founders"><div class="card founders-empty enter">
    <div class="empty-orbit">${['sparkle', 'briefcase', 'mail'].map((ic, i) => `<span style="--i:${i}">${icon(ic)}</span>`).join('')}</div>
    <h2 class="title">No founder matches yet</h2>
    <p class="muted">${esc(data.note || 'Sources are still collecting openings.')}</p>
    <div class="row-gap center"><a class="btn" href="#sources">${icon('sources')}See live sources</a>
      <button class="btn primary" data-refresh>${icon('refresh')}Try again</button></div></div></div>`;
}

export async function foundersView({ root, isCurrent }) {
  // Fast responses can render without flashing the full loading screen.
  const pending = setTimeout(() => { if (isCurrent()) root.innerHTML = skeleton(); }, 200);
  let data;
  try { data = await get('/matches?dashboard=1'); }
  finally { clearTimeout(pending); }
  if (!isCurrent()) return;
  const me = state.me;
  const matches = data.matches;
  const name = firstName(me.name);

  if (!matches.length) {
    await swap(root, emptyView(data));
    root.querySelector('[data-refresh]').onclick = (e) => busy(e.target.closest('button'), async () => {
      try { await post('/matches', { force: true }); if (isCurrent()) foundersView({ root, isCurrent }); } catch (error) { fail(error); }
    }, 'Looking');
    return;
  }

  const open = () => matches.filter((m) => m.claimed && !m.sentAt).length;
  const sources = data.researchSources;
  await swap(root, `<div class="page founders">
    <header class="page-head founders-head">
      <div class="headline">${logoStack(matches.slice(0, 5))}
        <h1 class="display">${esc(name ? name + ', ' : '')}${plural(matches.length, 'founder')} could hire you</h1></div>
      <div class="head-meta"><p class="muted">${data.personalized ? 'Picked from your work and their live openings.' : 'Ranked by live openings that fit your role.'} Claim the ones you want, and we write to each.</p>
        <div class="row-gap">
          ${sources ? `<button class="research-chip" data-knowledge>${avatar(me, 26)}Researched from ${plural(sources, 'source')} ${icon('right')}</button>` : ''}
          <button class="btn ghost sm" data-refresh title="Re-rank against new openings (uses agent calls)">${icon('refresh')}Refresh</button>
        </div></div>
    </header>
    ${data.note ? `<p class="note enter">${icon('sparkle')}<span>${esc(data.note)}</span></p>` : ''}
    <div class="founders-layout">
      <section class="card match-list enter">
        <div class="card-head"><span><b class="claimed-count">${open()}</b> of <span class="match-total">${matches.length}</span> claimed</span><span class="row-gap"><button class="link faint ignored-link" data-ignored ${data.ignoredCount ? '' : 'hidden'}>${plural(data.ignoredCount || 0, 'ignored')}</button><button class="link" data-claim-all>Claim all</button></span></div>
        <div class="stagger">${matches.map(row).join('')}</div>
      </section>
      <aside class="card sample enter" style="--i:2">
        <div class="card-head">${gmailMark()}<span class="muted">Sample email · Written for you</span></div>
        <div class="sample-content">${sample(matches)}</div>
        <div class="sample-foot"><p class="small muted">We write a tailored email like this for every founder you claim.</p>
          <a class="btn primary lg block continue" href="#send"><span>Continue with <b class="n">${plural(open(), 'founder')}</b></span><i class="continue-arrow">${icon('right')}</i></a>
          <p class="small faint center">${me.gmail?.connected ? `${gmailMark(14)} Sent from your Gmail · You approve every email` : 'Send from Gmail or your own mail app · You approve every email'}</p></div>
      </aside>
    </div></div>`);

  const list = root.querySelector('.match-list');
  const sampleBox = root.querySelector('.sample-content');
  let shown;
  const paintSample = () => {
    const pick = pickSample(matches);
    const key = `${pick?.id}:${pick ? '' : open()}`;
    if (key === shown) return;
    shown = key;
    sampleBox.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(4px)' }], { duration: 140, easing: 'ease-in', fill: 'forwards' }).finished.then(() => {
      sampleBox.innerHTML = sample(matches);
      sampleBox.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
    });
  };
  shown = `${pickSample(matches)?.id}:${pickSample(matches) ? '' : open()}`;
  const paintCount = (bump = false) => {
    const n = open();
    const count = root.querySelector('.claimed-count');
    count.textContent = n;
    root.querySelector('.continue .n').textContent = plural(n, 'founder');
    root.querySelector('.continue').classList.toggle('disabled', !n);
    root.querySelector('.continue').setAttribute('aria-disabled', String(!n));
    root.querySelector('[data-claim-all]').hidden = matches.every((m) => m.claimed || m.sentAt);
    if (bump && motionOk()) count.animate([{ transform: 'translateY(-3px)', opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.34,1.4,.64,1)' });
    paintSample();
  };
  paintCount();
  const saveClaims = () => put('/claims', { ids: matches.filter((m) => m.claimed).map((m) => m.id) }).catch(fail);
  const paintClaim = (button, m) => {
    button.classList.toggle('on', m.claimed);
    button.setAttribute('aria-pressed', String(m.claimed));
    button.setAttribute('aria-label', `${m.claimed ? 'Unclaim' : 'Claim'} ${m.name}`);
    button.innerHTML = claimLabel(m);
    button.closest('.match-row').classList.toggle('is-claimed', m.claimed && !m.sentAt);
    if (motionOk()) button.animate([{ transform: 'scale(.9)' }, { transform: 'scale(1)' }], { duration: 360, easing: 'cubic-bezier(.34,1.4,.64,1)' });
  };
  list.addEventListener('click', (e) => {
    const rowEl = e.target.closest('.match-row');
    const m = rowEl && matches.find((x) => x.id === Number(rowEl.dataset.id));
    const claim = e.target.closest('.claim');
    if (claim && m) { m.claimed = !m.claimed; paintClaim(claim, m); paintCount(true); saveClaims(); }
    if (e.target.closest('.ignore') && m) ignore(m, rowEl);
    const toggle = e.target.closest('.details-toggle');
    if (toggle) {
      const panel = rowEl.querySelector('.collapse');
      const isOpen = !panel.classList.contains('open');
      panel.classList.toggle('open', isOpen);
      toggle.setAttribute('aria-expanded', String(isOpen));
    }
  });
  // Ignore: the row folds away at once, with an undo. A refresh fills the gap with a new startup.
  let ignoredCount = data.ignoredCount || 0;
  const paintIgnored = () => {
    const link = root.querySelector('[data-ignored]');
    link.hidden = !ignoredCount;
    link.textContent = plural(ignoredCount, 'ignored');
    root.querySelector('.match-total').textContent = matches.length;
  };
  function ignore(m, rowEl) {
    const index = matches.indexOf(m);
    matches.splice(index, 1);
    m.claimed = false;
    ignoredCount++;
    const height = rowEl.offsetHeight;
    const done = () => { rowEl.remove(); paintCount(); paintIgnored(); };
    if (motionOk()) rowEl.animate([{ opacity: 1, height: height + 'px', transform: 'none' }, { opacity: 0, height: height + 'px', transform: 'translateX(24px)', offset: 0.45 }, { opacity: 0, height: '0px', paddingTop: '0px', paddingBottom: '0px', transform: 'translateX(24px)' }],
      { duration: 460, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }).finished.then(done);
    else done();
    put('/ignores', { ids: [m.id], ignored: true }).catch(fail);
    toast(`${m.name} ignored`, { action: ['Undo', () => {
      put('/ignores', { ids: [m.id], ignored: false }).then(() => { if (isCurrent()) foundersView({ root, isCurrent }); }).catch(fail);
    }] });
  }
  root.querySelector('[data-ignored]').onclick = async () => {
    const { companies } = await get('/ignores');
    const layer = openLayer({ label: 'Ignored startups', html: `<div class="modal-head"><h2>Ignored startups</h2>${closeButton()}</div>
      <div class="modal-body"><p class="muted small">These never show up in your matches. Bring one back to see it again after the next refresh.</p>
      <div class="ignored-list">${companies.map((c) => `<div class="ignored-row" data-id="${c.id}">${logo(c, 'sm')}<span><b>${esc(c.name)}</b><span class="faint small">${esc(c.sector || c.description || '')}</span></span><button class="btn sm" data-restore>Bring back</button></div>`).join('') || '<p class="faint">Nothing ignored.</p>'}</div></div>` });
    layer.panel.addEventListener('click', (e) => {
      const r = e.target.closest('[data-restore]')?.closest('.ignored-row');
      if (!r) return;
      put('/ignores', { ids: [Number(r.dataset.id)], ignored: false }).then(() => {
        r.remove(); ignoredCount = Math.max(0, ignoredCount - 1); paintIgnored(); toast('Back in your matches after the next refresh');
      }).catch(fail);
    });
  };
  root.querySelector('[data-claim-all]').onclick = () => {
    matches.filter((m) => !m.sentAt && !m.claimed).forEach((m, i) => {
      m.claimed = true;
      setTimeout(() => paintClaim(list.querySelector(`[data-id="${m.id}"] .claim`), m), i * 60);
    });
    paintCount(true); saveClaims();
  };
  root.querySelector('[data-knowledge]')?.addEventListener('click', async () => {
    try {
      const { knowledge } = await get('/profile');
      if (isCurrent()) openKnowledge(knowledge || {}, me);
    } catch (error) { fail(error); }
  });
  root.querySelector('[data-refresh]').onclick = async (e) => {
    const button = e.target.closest('button');
    const ok = await confirmDialog({ title: 'Refresh your matches?', body: 'The agent re-ranks startups against the latest openings and looks up any new founders. This uses two or three model calls.', confirm: 'Refresh' });
    if (ok) busy(button, async () => { try { await post('/matches', { force: true }); toast('Matches refreshed'); if (isCurrent()) foundersView({ root, isCurrent }); } catch (error) { fail(error); } }, 'Refreshing');
  };
  root.querySelector('.continue').addEventListener('click', (e) => {
    if (open()) return;
    e.preventDefault();
    if (motionOk()) list.querySelector('.claim:not(:disabled)')?.animate([{ transform: 'none' }, { transform: 'scale(1.08)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.34,1.4,.64,1)' });
    toast('Claim at least one founder first');
  });
  sampleBox.addEventListener('click', async (e) => {
    const write = e.target.closest('[data-write]');
    if (write) {
      await busy(write, async () => {
        try {
          const { drafts } = await post('/drafts', { ids: matches.filter((m) => m.claimed && !m.sentAt).map((m) => m.id) });
          for (const m of matches) if (drafts[m.id]) m.draft = drafts[m.id];
          for (const m of matches) if (m.draft) list.querySelector(`[data-id="${m.id}"] .match-title`).innerHTML = `<a href="#founders/${m.id}">${esc(m.name)}</a>${badges(m)}`;
          paintSample();
        } catch (error) { fail(error); }
      }, 'Writing');
    }
    const read = e.target.closest('[data-read]');
    if (read) {
      const m = matches.find((x) => x.id === Number(read.dataset.read));
      const layer = openLayer({ label: 'Your email', className: 'email-modal', onClose: () => { shown = ''; paintCount(); }, html: `<div class="modal-head">${logo(m, 'lg')}<div><p class="faint small">Your email to</p><h2>${esc(m.contact?.name || m.name)}</h2>
        <p class="muted small">${esc([m.contact?.role, m.name].filter(Boolean).join(', '))}</p></div>${closeButton()}</div><div class="modal-body">${composerHtml(m, { gmail: me.gmail })}</div>
        <div class="modal-foot"><span class="small faint">${m.claimed ? `${icon('check')} ${esc(m.name)} is in your list` : ''}</span><a class="btn primary" href="#send" data-close>Review all and send ${icon('arrow')}</a></div>` });
      bindComposer(layer.panel.querySelector('.composer'), m, { gmail: me.gmail, onSent: () => {
        const rowEl = list.querySelector(`[data-id="${m.id}"]`);
        rowEl.querySelector('.match-title').innerHTML = `<a href="#founders/${m.id}">${esc(m.name)}</a>${badges(m)}`;
        paintClaim(rowEl.querySelector('.claim'), m);
        rowEl.querySelector('.claim').disabled = true;
      } });
    }
  });
}
