// Inbox: every founder conversation, grouped by company, newest first. Replies sync from Gmail.
import { esc, swap, busy, plural } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, ago, fail, toast } from '../lib/ui.js';
import { get, post } from '../lib/api.js';
import { state, refreshMe } from '../state.js';
import { segmentedHtml, bindSegmented } from '../components/segmented.js';
import { gmailBanner } from './send.js';
import { followupHtml, bindFollowup } from '../components/followup.js';
import { on } from '../lib/stream.js';

const STATUS = {
  received: '<span class="badge green dot">Replied</span>', sent: '<span class="badge">Sent</span>',
  manual: '<span class="badge outline">Sent by you</span>', failed: '<span class="badge red">Failed</span>',
};

// Where a message came from, as tagged by the server.
const ORIGIN = {
  sisyphus: ['Sisyphus', 'ours'], reply: ['Reply', 'reply'], followup: ['Your follow-up', 'ours'],
  gmail: ['From Gmail', 'gmail'], other: ['Not from Sisyphus', 'other'],
};
const tag = (origin) => { const [label, tone] = ORIGIN[origin] || ORIGIN.other; return `<span class="mail-tag ${tone}">${label}</span>`; };
// A conversation is "ours" when Sisyphus sent into it; otherwise it is labelled by its own source.
const threadTag = (t) => tag(t.messages.some((m) => m.origin === 'sisyphus') ? 'sisyphus'
  : t.messages.some((m) => m.origin === 'gmail' || m.origin === 'followup') ? 'gmail' : 'other');

const ONLY_OURS = 'sisyphus.inbox.onlyOurs';
const readOnlyOurs = () => { try { return localStorage.getItem(ONLY_OURS) !== '0'; } catch { return true; } };

function threads(messages) {
  const groups = new Map();
  for (const m of messages) {
    const key = m.company_id ? 'c' + m.company_id : m.gmail_thread_id || m.recipient;
    if (!groups.has(key)) groups.set(key, { key, company: m.company || m.recipient, companyId: m.company_id, logo: m.logo, contact: m.contact, messages: [] });
    groups.get(key).messages.push(m);
  }
  return [...groups.values()].map((t) => {
    t.latest = t.messages[0];
    t.replied = t.messages.some((m) => m.status === 'received');
    return t;
  });
}

const threadHtml = (t, i) => `<article class="thread" data-key="${esc(t.key)}" style="--i:${i % 20}">
  <button class="thread-row" aria-expanded="false">${logo({ name: t.company, logo: t.logo }, 'md')}
    <span class="thread-main"><span class="thread-top"><b>${esc(t.company)}</b>${threadTag(t)}${t.contact ? `<span class="muted small thread-contact">${esc(t.contact)}</span>` : ''}
      <span class="faint small thread-time">${t.messages.length > 1 ? `${t.messages.length} messages · ` : ''}${esc(ago(t.latest.sent_at || t.latest.created_at))}</span></span>
      <span class="thread-preview"><span>${esc(t.latest.subject)}</span><span class="faint"> · ${esc(t.latest.body.replace(/\s+/g, ' ').slice(0, 120))}</span></span></span>
    ${t.replied ? STATUS.received : STATUS[t.latest.status] || `<span class="badge gold">${esc(t.latest.status)}</span>`}
  </button>
  <div class="collapse"><div><div class="thread-messages">
    ${[...t.messages].reverse().map((m) => `<div class="message ${m.direction === 'inbound' ? 'in' : ''}"><header><b>${m.direction === 'inbound' ? esc(m.contact || 'Reply') : 'You'}</b>
      <span class="faint small">${esc(new Date(m.sent_at || m.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))}</span>${tag(m.origin)}${STATUS[m.status] || ''}</header>
      <p class="small"><b>${esc(m.subject)}</b></p><p class="message-body">${esc(m.body.slice(0, 2000))}</p>${m.error ? `<p class="small" style="color:var(--red)">${esc(m.error)}</p>` : ''}</div>`).join('')}
    ${t.companyId ? `<a class="btn sm" href="#founders/${t.companyId}">${icon('arrow')}Open ${esc(t.company)}</a>` : ''}
  </div></div></div>
</article>`;

export async function inboxView({ root, isCurrent }) {
  let filter = 'all';
  let onlyOurs = readOnlyOurs();
  await swap(root, `<div class="page narrow"><header class="page-head row-between"><div><h1 class="display">Inbox</h1>
      <p class="muted">Founder conversations from Sisyphus and your Gmail.</p></div>
      <button class="btn" data-sync ${state.me.gmail?.connected ? '' : 'hidden'}>${icon('refresh')}Check for replies</button></header>
    ${gmailBanner(state.me.gmail)}
    <section id="followups" class="followups" aria-live="polite"></section>
    <div class="inbox-tools">${segmentedHtml([['all', 'All'], ['replied', 'Replied'], ['waiting', 'Waiting']], filter, 'inbox')}
      <div class="inbox-right"><span class="small faint inbox-count"></span>
        <label class="ours-toggle" title="Show only emails you sent with Sisyphus and the replies to them"><input type="checkbox" class="switch" ${onlyOurs ? 'checked' : ''}><span>Sisyphus mail only</span></label></div></div>
    <div id="threads" class="card thread-list">${'<div class="thread-row"><div class="skeleton" style="width:36px;height:36px;border-radius:10px"></div><div style="flex:1;display:grid;gap:8px"><div class="skeleton" style="height:14px;width:35%"></div><div class="skeleton" style="height:12px;width:80%"></div></div></div>'.repeat(4)}</div></div>`);
  const list = root.querySelector('#threads');
  let messages = [];

  const draw = () => {
    const all = threads(onlyOurs ? messages.filter((m) => m.relevant) : messages);
    const hidden = onlyOurs ? threads(messages).length - all.length : 0;
    const shown = all.filter((t) => filter === 'all' || (filter === 'replied' ? t.replied : !t.replied));
    root.querySelector('.inbox-count').textContent = plural(shown.length, 'conversation') + (hidden ? ` · ${hidden} other${hidden === 1 ? '' : 's'} hidden` : '');
    const empty = all.length ? ['Nothing in this view', 'Try another filter.', '']
      : hidden ? ['No Sisyphus conversations yet', `${plural(hidden, 'other conversation')} from your Gmail ${hidden === 1 ? 'is' : 'are'} hidden. Turn off “Sisyphus mail only” to see ${hidden === 1 ? 'it' : 'them'}.`, '']
      : ['No conversations yet', 'Emails you send to founders, and their replies, show up here.', `<a class="btn" href="#founders">See founders</a>`];
    list.innerHTML = shown.length ? `<div class="stagger">${shown.map(threadHtml).join('')}</div>`
      : `<div class="empty">${icon('inbox')}<h3>${empty[0]}</h3><p>${empty[1]}</p>${empty[2]}</div>`;
  };
  const load = async () => { messages = await get('/outreach'); if (isCurrent()) draw(); };
  root.querySelector('.ours-toggle input').addEventListener('change', (e) => {
    onlyOurs = e.target.checked;
    try { localStorage.setItem(ONLY_OURS, onlyOurs ? '1' : '0'); } catch {}
    draw();
  });

  list.addEventListener('click', (e) => {
    const rowEl = e.target.closest('.thread-row');
    if (!rowEl) return;
    const panel = rowEl.nextElementSibling;
    const open = !panel.classList.contains('open');
    panel.classList.toggle('open', open);
    rowEl.setAttribute('aria-expanded', String(open));
  });
  bindSegmented(root.querySelector('[data-segmented=inbox]'), (v) => { filter = v; draw(); });
  root.querySelector('[data-sync]').onclick = (e) => busy(e.currentTarget, async () => {
    try {
      const result = await post('/outreach/sync');
      toast(result?.errors?.length ? result.errors[0] : result?.checked ? `Checked ${plural(result.checked, 'message')}` : 'You are up to date', { error: Boolean(result?.errors?.length) });
      await refreshMe();
      await load();
    } catch (error) { fail(error); }
  }, 'Checking');
  await Promise.all([load(), followups(root, isCurrent, load)]);
}

// Follow-ups due now (written by the agent in one call if missing), plus what is coming up.
async function followups(root, isCurrent, reloadThreads) {
  const box = root.querySelector('#followups');
  let data;
  try { data = await get('/followups'); } catch (error) { fail(error); return; }
  if (!isCurrent()) return;
  const paint = () => {
    const { due, upcoming } = data;
    if (!due.length && !upcoming.length) { box.innerHTML = ''; return; }
    box.innerHTML = `${due.length ? `<header class="followups-head"><h2 class="section-title">Follow-ups due <span class="count-pill">${due.length}</span></h2>
        <p class="small muted">No reply yet. Each follow-up adds something new, and the sequence stops when they reply.</p></header>
      <div class="followup-list stagger">${due.map((t, i) => `<div style="--i:${i}">${followupHtml(t, { gmail: state.me.gmail })}</div>`).join('')}</div>` : ''}
      ${upcoming.length ? `<details class="upcoming"${due.length ? '' : ' open'}><summary>${icon('clock')}${plural(upcoming.length, 'follow-up')} coming up</summary>
        <ul>${upcoming.map((t) => `<li>${logo({ name: t.company, logo: t.logo }, 'sm')}<span><b>${esc(t.contact.name)}</b> <span class="muted">· ${esc(t.company)}</span></span>
          <span class="faint small">Follow-up ${t.step} · ${esc(dueIn(t.dueAt))}</span></li>`).join('')}</ul></details>` : ''}`;
    box.querySelectorAll('.followup').forEach((el) => {
      const t = data.due.find((x) => `${x.companyId}-${x.contactId}` === el.dataset.key);
      bindFollowup(el, t, { onDone: async () => {
        data = await get('/followups');
        await refreshMe();
        document.dispatchEvent(new CustomEvent('followups:changed'));
        if (isCurrent()) { paint(); reloadThreads(); }
      } });
    });
  };
  paint();
  if (data.due.some((t) => !t.draft)) {
    const stop = on('agent', (e) => { if (e.label) box.querySelectorAll('.followup textarea:placeholder-shown').forEach((el) => { el.placeholder = e.label + '…'; }); });
    try { data.due = (await post('/followups/write')).due; if (isCurrent()) paint(); }
    catch (error) { fail(error); box.querySelectorAll('.followup textarea').forEach((el) => { if (!el.value) el.placeholder = 'Write your follow-up, or press Rewrite to try again.'; }); }
    finally { stop(); }
  }
}

function dueIn(iso) {
  const days = Math.ceil((Date.parse(iso) - Date.now()) / 86400_000);
  return days <= 0 ? 'due now' : days === 1 ? 'due tomorrow' : `due in ${days} days`;
}
