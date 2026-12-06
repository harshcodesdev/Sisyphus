// Agent: chat with Sisyphus. Each reply streams as events (tool calls, results, questions,
// text), rendered live. Kept deliberately quiet: one column, short results, text that streams in.
import { esc, plural, motionOk, safeUrl } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, fail, toast, confirmDialog, ago } from '../lib/ui.js';
import { get, del, post } from '../lib/api.js';
import { state, refreshMe } from '../state.js';
import { uploadPdf } from '../lib/files.js';

const ENTER = '<svg class="enter-key" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 5v6a3 3 0 0 1-3 3H6m0 0 4-4m-4 4 4 4"/></svg>';
const REVIEW_MAIL = 'Review mail';

// Everything the agent can do, grouped for the Actions panel. Clicking one sends it as a message.
const ACTIONS = [
  ['Discover', 'search', ['Suggest 3 startups hiring for my skills', 'Find remote backend openings from this week', 'Show my top 5 founder matches', 'Refresh my matches with the latest openings']],
  ['Outreach', 'send', ['Write an email to my top match', 'Claim my top 3 matches and write their emails', 'Prepare emails for my claimed founders', 'Ignore startups I am not interested in']],
  ['Follow-ups', 'clock', ['Which follow-ups are due?', 'Write the follow-ups that are due', 'Stop following up with a founder']],
  ['Tracker and inbox', 'board', [REVIEW_MAIL, 'How am I doing this week?', 'Show my outreach tracker', 'Show the latest founder replies']],
  ['Profile and preferences', 'user', ['Upload my résumé PDF', 'Add Rust and Go to my skills', 'Set my expected pay to 18 to 25 LPA', 'I can join in 30 days', 'Only early-stage B2B startups', 'Research my profile again']],
  ['Sources', 'sources', ['List my job sources', 'Scan all enabled sources', 'Run the YC jobs source now', 'Turn off sources that keep failing']],
];

const SUGGESTIONS = [
  ['search', 'Suggest 3 voice AI startups'],
  ['pen', 'Write an email to my top match'],
  ['send', 'Email 3 founders from my matches'],
  ['clock', 'I can join in 30 days'],
];

const TOOL_ICON = {
  get_context: 'user', update_preferences: 'sliders', update_profile: 'user', search_startups: 'search', search_jobs: 'briefcase',
  get_matches: 'sparkle', refresh_matches: 'refresh', claim_companies: 'check', ignore_companies: 'x', write_emails: 'pen',
  prepare_send: 'send', open_page: 'arrow', app_overview: 'chart', get_tracker: 'board', move_tracker: 'board', save_job: 'bookmark',
  get_followups: 'clock', write_followups: 'pen', stop_followups: 'x', sync_inbox: 'inbox', get_replies: 'inbox', list_sources: 'sources',
  toggle_source: 'sources', run_source: 'play', research_profile: 'sparkle', review_mail: 'inbox',
};

// ---- Markdown, small and safe: escaped first, then a few inline and block rules. ----
function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      const href = url.startsWith('#') ? url : safeUrl(url.replace(/&amp;/g, '&'));
      return `<a href="${esc(href)}"${href.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"'}>${label}</a>`;
    });
}
export function markdown(text) {
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)/);
    const number = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (bullet || number) {
      const kind = bullet ? 'ul' : 'ol';
      if (list !== kind) { close(); out.push(`<${kind}>`); list = kind; }
      out.push(`<li>${inline((bullet || number)[1])}</li>`);
    } else if (/^#{1,4}\s/.test(line)) { close(); out.push(`<h4>${inline(line.replace(/^#+\s/, ''))}</h4>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('');
}

// Short human summary of a tool's arguments, shown as chips.
function argChips(name, args = {}) {
  const chips = [];
  if (args.query) chips.push(`“${args.query}”`);
  if (args.limit) chips.push(`${args.limit} max`);
  if (Array.isArray(args.ids)) chips.push(plural(args.ids.length, 'startup'));
  if (name === 'update_preferences' || name === 'update_profile') for (const k of Object.keys(args)) chips.push(k.replace(/([A-Z])/g, ' $1').toLowerCase());
  if (args.page) chips.push(args.page);
  return chips.slice(0, 5).map((c) => `<span class="arg">${esc(c)}</span>`).join('');
}

// ---- Result views ----
const SOURCE_STATE = { ok: 'Working', error: 'Failing', running: 'Fetching now', deferred: 'Retrying soon', idle: 'Not run yet' };
const CLAMP = 6;
// Long lists show their first rows and a quiet "Show all" button, so one answer never floods the chat.
function clampLists(root) {
  for (const list of root.querySelectorAll('.av-list')) {
    const n = list.children.length;
    if (n <= CLAMP || list.nextElementSibling?.classList.contains('av-more')) continue;
    list.classList.add('clamped');
    list.insertAdjacentHTML('afterend', `<button type="button" class="av-more">Show all ${n}</button>`);
  }
}
function viewHtml(view) {
  if (!view) return '';
  if (view.kind === 'companies') {
    // One quiet row per company: logo, name, one line of why. Details live on the company page.
    return `<div class="av-list">${view.items.map((c, i) => `<a class="av-row" href="#founders/${c.id}" style="--i:${i}">${logo(c, 'sm')}
      <span class="av-row-text"><b>${esc(c.name)}</b><span>${esc(c.reason || c.description || c.sector || '')}</span></span>
      ${c.claimed ? `<span class="av-tag ok">${icon('check')}Claimed</span>` : ''}</a>`).join('')}</div>`;
  }
  if (view.kind === 'diff') {
    return `<div class="av-diff">${view.changes.map((c, i) => `<div class="av-diff-row" style="--i:${i}"><span class="av-diff-key">${esc(c.label)}</span>
      <span class="av-diff-vals"><s>${esc(c.from)}</s>${icon('arrow')}<b>${esc(c.to)}</b></span></div>`).join('')}</div>`;
  }
  if (view.kind === 'emails') {
    return `<div class="av-emails">${view.items.map((e, i) => `<a class="av-email" href="#founders/${e.id}" style="--i:${i}"><div class="av-email-head">${logo(e, 'sm')}<span><span class="faint">To</span> <b>${esc(e.to || e.name + ' team')}</b><span class="faint"> · ${esc(e.name)}</span></span></div>
      <b class="av-email-subject">${esc(e.subject)}</b><p>${esc(e.preview)}…</p></a>`).join('')}</div>`;
  }
  if (view.kind === 'application') {
    const { item } = view;
    const mailto = `mailto:${encodeURIComponent(item.email)}?subject=${encodeURIComponent(item.subject)}&body=${encodeURIComponent(item.body)}`;
    return `<div class="av-email"><b>${esc(item.subject)}</b><span class="small muted">To ${esc(item.to)} &lt;${esc(item.email)}&gt;</span>
      <p>${esc(item.body).replace(/\n/g, '<br>')}</p><a class="av-link" href="${esc(mailto)}">Open in mail app ${icon('arrow')}</a></div>`;
  }
  if (view.kind === 'jobs') {
    return `<div class="av-jobs">${view.items.map((j, i) => `<a class="av-job" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" style="--i:${i}">${icon('briefcase')}
      <span><b>${esc(j.title)}</b><span class="faint">${esc([j.employer, j.location].filter(Boolean).join(' · '))}</span></span>${icon('external')}</a>`).join('')}</div>`;
  }
  if (view.kind === 'stats') {
    return `<div class="av-stats">${view.items.map((s, i) => `<div class="av-stat" style="--i:${i}"><b>${esc(s.value)}</b><span>${esc(s.label)}</span></div>`).join('')}</div>`;
  }
  if (view.kind === 'mail_review') {
    const counts = [['New replies', view.replies], ['Follow-ups due', view.followupsDue], ['Moved to Follow up', view.movedToFollowUp]];
    return `${viewHtml({ kind: 'stats', items: counts.map(([label, value]) => ({ label, value })) })}
      ${view.syncWarnings ? '<p class="small muted">Some Gmail threads could not be checked. Review again to finish updating follow-up stages.</p>' : ''}
      <div class="row-gap"><a class="av-link" href="#inbox">Open Inbox ${icon('arrow')}</a><a class="av-link" href="#tracker/outreach">Open Outreach tracker ${icon('arrow')}</a></div>`;
  }
  if (view.kind === 'board') {
    return `<div class="av-board"><div class="av-stages">${view.counts.map((c) => `<span class="${c.count ? 'on' : ''}"><b>${c.count}</b>${esc(c.stage)}</span>`).join('')}</div>
      ${view.items.length ? `<div class="av-list">${view.items.map((c, i) => `<a class="av-row" href="#tracker" style="--i:${i}">${logo({ name: c.subtitle || c.title, logo: c.logo }, 'sm')}
        <span class="av-row-text"><b>${esc(c.title)}</b><span>${esc([c.subtitle, c.channel || c.location].filter(Boolean).join(' · '))}</span></span><span class="av-tag">${esc(c.stage)}</span></a>`).join('')}</div>` : ''}</div>`;
  }
  if (view.kind === 'followups') {
    return `<div class="av-list">${view.items.map((f, i) => `<a class="av-row" href="#inbox" style="--i:${i}">${logo(f, 'sm')}
      <span class="av-row-text"><b>${esc(f.contact || f.name)}</b><span>${esc(f.name)} · follow-up ${f.step} of ${f.total}</span></span>
      <span class="av-tag ${f.due ? 'due' : ''}">${f.due ? 'Due now' : 'In ' + Math.max(1, Math.ceil((Date.parse(f.dueAt) - Date.now()) / 86400000)) + 'd'}</span></a>`).join('')}</div>`;
  }
  if (view.kind === 'replies') {
    return `<div class="av-list">${view.items.map((r, i) => `<a class="av-row tall" href="#inbox" style="--i:${i}">${logo(r, 'sm')}
      <span class="av-row-text"><b>${esc(r.contact || r.name)} <span class="faint">· ${esc(r.name)}</span></b><span class="wrap">${esc(r.body)}</span></span></a>`).join('')}</div>`;
  }
  if (view.kind === 'sources') {
    return `<div class="av-list">${view.items.map((src, i) => `<a class="av-row" href="#sources" style="--i:${i}"><span class="av-dot ${src.enabled ? esc(src.status) : 'off'}"></span>
      <span class="av-row-text"><b>${esc(src.name)}</b><span>${src.enabled ? SOURCE_STATE[src.status] || 'Not run yet' : 'Off'}${src.found ? ' · ' + plural(src.found, 'opening') : ''}</span></span></a>`).join('')}</div>`;
  }
  if (view.kind === 'link') return `<a class="av-link" href="${esc(view.href)}">${esc(view.label)} ${icon('arrow')}</a>`;
  if (view.kind === 'upload_pdf') return `<label class="btn sm">${icon('upload')}Choose PDF<input type="file" class="sr-only" accept=".pdf,application/pdf" data-profile-pdf="${esc(view.documentKind)}"></label>`;
  if (view.kind === 'skipped') return skippedHtml(view.skipped);
  if (view.kind === 'send') return sendCardHtml(view.batch);
  return '';
}
const skippedHtml = (skipped = []) => skipped.length ? `<details class="av-skipped"><summary>${plural(skipped.length, 'startup')} skipped</summary>
  <ul>${skipped.map((s) => `<li><b>${esc(s.name)}</b> <span class="faint">${esc(s.reason)}</span></li>`).join('')}</ul></details>` : '';

const RESULT = { sent: [icon('check'), 'Sent'], pending: [icon('clock'), 'Confirming'], failed: [icon('x'), 'Failed'], skipped: [icon('x'), 'Skipped'] };
function sendCardHtml(b) {
  const results = b.results || {};
  const open = b.status === 'ready';
  const sent = Object.values(results).filter((r) => r.status === 'sent' || r.status === 'pending').length;
  return `<div class="av-send ${esc(b.status)}" data-batch="${esc(b.id)}">
    <div class="av-send-head">${icon('send')}<div><b>${open ? `${plural(b.items.length, 'email')} ready to send` : b.status === 'cancelled' ? 'Sending cancelled' : b.status === 'sending' ? 'Sending…' : `${plural(sent, 'email')} sent`}</b>
      <span class="faint small">${open ? 'Review, untick any you want to skip, then send. Nothing goes out until you press Send.' : 'From your Gmail'}</span></div></div>
    <div class="av-send-list">${b.items.map((it) => {
      const r = results[it.id];
      return `<label class="av-send-row ${r ? 'is-' + esc(r.status) : ''}" data-id="${it.id}">
        ${open ? `<input type="checkbox" checked>` : `<span class="av-send-state">${r ? RESULT[r.status]?.[0] || '' : ''}</span>`}
        ${logo(it, 'sm')}<span class="av-send-text"><span><b>${esc(it.to)}</b><span class="faint"> · ${esc(it.name)}</span>${it.emailStatus === 'guessed' ? '<span class="badge gold">Guessed address</span>' : ''}</span>
        <span class="av-send-subject">${esc(it.subject)}</span>${r?.error ? `<span class="small red-text">${esc(r.error)}</span>` : ''}</span>
        <details class="av-send-body"><summary>Read</summary><p class="small muted">To ${esc(it.email)}</p><p>${esc(it.body).replace(/\n/g, '<br>')}</p></details></label>`;
    }).join('')}</div>
    ${skippedHtml(b.skipped)}
    ${open ? `<div class="av-send-foot"><button class="btn ghost sm" data-cancel>Cancel</button><button class="btn primary" data-send>${icon('send')}<span>Send ${plural(b.items.length, 'email')}</span></button></div>` : ''}</div>`;
}

// Wraps the last n characters of the rendered text in a span that fades from ink to light.
function inkTail(root, n) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let last = null;
  while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) last = walker.currentNode;
  if (!last) return;
  const text = last.nodeValue;
  const cut = Math.max(0, text.length - n);
  const tail = document.createElement('span');
  tail.className = 'ink-tail';
  tail.textContent = text.slice(cut);
  last.nodeValue = text.slice(0, cut);
  last.after(tail);
}

// ---- One agent turn, built up from events. ----
function turnRenderer(container, { live, onAsk }) {
  const el = document.createElement('div');
  el.className = 'turn agent-turn';
  el.innerHTML = `<span class="turn-mark"><img src="/favicon.svg" alt=""></span><div class="turn-body"><div class="turn-status"><span class="orb"></span><span class="shimmer-text">Thinking</span></div></div>`;
  container.append(el);
  const body = el.querySelector('.turn-body');
  const status = el.querySelector('.turn-status');
  const tools = new Map();
  let toolsBox = null;
  const add = (html) => { status.insertAdjacentHTML('beforebegin', html); return status.previousElementSibling; };

  function typeInto(node, text) {
    if (!live || !motionOk()) { node.innerHTML = markdown(text); return; }
    // Reveals whole words at a steady pace. A timer, not animation frames, so a background tab still finishes.
    let shown = 0;
    const per = Math.max(3, Math.round(text.length / 70));
    const step = () => {
      const next = text.indexOf(' ', Math.min(text.length, shown + per));
      shown = next < 0 ? text.length : next;
      node.innerHTML = markdown(text.slice(0, shown).replace(/\*+$/, ''));
      node.classList.toggle('typing', shown < text.length);
      container.dispatchEvent(new Event('grow'));
      if (shown < text.length) setTimeout(step, 18);
    };
    step();
  }

  // Streamed text: deltas arrive from the model and are painted at most every 40ms.
  let streamed = null;
  // Text is revealed at a steady pace that catches up with the model, never in jumps, and the
  // newest characters are inked in with a soft gradient that moves forward as the reply grows.
  const paintLive = () => {
    const target = streamed.text.length;
    const gap = target - streamed.shown;
    streamed.shown = Math.min(target, streamed.shown + Math.max(2, Math.ceil(gap / 6)));
    streamed.node.innerHTML = markdown(streamed.text.slice(0, streamed.shown).replace(/\*+$/, ''));
    inkTail(streamed.node, 18);
    container.dispatchEvent(new Event('grow'));
    streamed.timer = streamed.shown < target ? setTimeout(paintLive, 28) : null;
  };
  const dropLive = () => { if (streamed) { clearTimeout(streamed.timer); streamed.node.remove(); streamed = null; } };

  return {
    el,
    handle(e) {
      if (e.type === 'text_delta') {
        if (!streamed) { streamed = { text: '', shown: 0, node: add(`<div class="turn-text md typing"></div>`), timer: null }; status.hidden = true; }
        streamed.text += e.text;
        if (!streamed.timer) streamed.timer = setTimeout(paintLive, 40);
        return;
      }
      if (e.type === 'text_reset' || e.type === 'note' || e.type === 'tool_start') { dropLive(); status.hidden = false; }
      if (e.type === 'text_reset') return;
      if (e.type === 'text' && streamed) {
        // The streamed text becomes the final answer in place, once the reveal has caught up.
        const finish = () => {
          const node = streamed.node;
          node.innerHTML = markdown(e.text);
          node.classList.remove('typing');
          streamed = null;
          container.dispatchEvent(new Event('grow'));
        };
        streamed.text = e.text;
        if (!streamed.timer && streamed.shown < e.text.length) streamed.timer = setTimeout(paintLive, 28);
        const wait = () => (streamed && streamed.shown < streamed.text.length ? setTimeout(wait, 40) : streamed && finish());
        wait();
        return;
      }
      if (e.type === 'status') status.querySelector('.shimmer-text').textContent = e.text;
      else if (e.type === 'note') add(`<p class="turn-note">${inline(e.text)}</p>`);
      else if (e.type === 'tool_start') {
        if (!toolsBox) toolsBox = add(`<div class="tools"></div>`);
        toolsBox.insertAdjacentHTML('beforeend', `<div class="tool running" data-tool="${esc(e.id)}">
          <button class="tool-head" aria-expanded="false"><span class="tool-icon">${icon(TOOL_ICON[e.name] || 'bolt')}</span>
            <span class="tool-label">${esc(e.label)}</span><span class="tool-args">${argChips(e.name, e.args)}</span>
            <span class="tool-state"><span class="spinner"></span></span></button>
          <div class="collapse"><div><pre class="tool-raw">${esc(e.name)}(${esc(JSON.stringify(e.args || {}, null, 1))})</pre></div></div></div>`);
        tools.set(e.id, toolsBox.lastElementChild);
      } else if (e.type === 'tool_end') {
        const t = tools.get(e.id);
        if (!t) return;
        t.classList.remove('running');
        t.classList.add(e.ok ? 'ok' : 'failed');
        t.querySelector('.tool-state').innerHTML = `<span class="tool-summary">${esc(e.summary || '')}</span>${e.ms != null ? `<span class="tool-ms">${(e.ms / 1000).toFixed(1)}s</span>` : ''}${icon(e.ok ? 'check' : 'x')}`;
        if (e.view) {
          // Results sit after the tool list, in the order they came back.
          toolsBox = null;
          clampLists(add(`<div class="tool-view">${viewHtml(e.view)}</div>`));
        }
      } else if (e.type === 'text') typeInto(add(`<div class="turn-text md"></div>`), e.text);
      else if (e.type === 'ask') {
        add(`<div class="ask" data-multiple="${e.multiple}"><p class="ask-q">${inline(e.question)}</p><div class="ask-options">${e.options.map((o, i) =>
          `<button class="ask-option" data-value="${esc(o)}" style="--i:${i}"><kbd>${i + 1}</kbd><span>${esc(o)}</span>${e.multiple ? icon('check') : ENTER}</button>`).join('')}</div>
          ${e.multiple ? `<button class="btn primary sm ask-submit" disabled>Send choices</button>` : ''}<span class="faint small">Or type your own answer below</span></div>`);
        onAsk?.();
      } else if (e.type === 'error') add(`<div class="turn-error">${icon('x')}<span>${esc(e.message)}</span></div>`);
      else if (e.type === 'done') { status.remove(); el.classList.add('finished'); }
      container.dispatchEvent(new Event('grow'));
    },
  };
}

const userTurn = (text) => `<div class="turn user-turn"><div class="bubble">${esc(text)}</div></div>`;

let viewAbort = null;
export async function agentView({ root, isCurrent }) {
  const data = await get('/agent');
  if (!isCurrent()) return;
  // Document-level listeners end when the view is shown again.
  viewAbort?.abort();
  viewAbort = new AbortController();
  const viewSignal = viewAbort.signal;
  let busy = false;

  root.innerHTML = `<div class="agent-page">
    <section class="agent-main">
      <header class="agent-header"><div class="agent-top"><div class="history-wrap"><button class="btn ghost sm" data-history aria-expanded="false">${icon('clock')}History</button>
          <div class="history-menu" hidden></div></div><button class="btn ghost sm" data-new>${icon('plus')}New chat</button></div>
        <div class="mail-review-reminder" hidden>${icon('inbox')}<div><b>Time to review your mail?</b><p class="small muted">I can check replies, flag due follow-ups, and update your tracker.</p></div>
          <button type="button" class="btn sm" data-review-mail>${REVIEW_MAIL}</button></div></header>
      <div class="thread" aria-live="polite"></div>
      <div class="composer-dock"><div class="actions-panel" hidden role="dialog" aria-label="Actions">${ACTIONS.map(([group, ic, items]) => `<section class="action-group"><h4>${icon(ic)}${esc(group)}</h4>
          ${items.map((a) => `<button type="button" class="action-item" data-prompt="${esc(a)}">${esc(a)}</button>`).join('')}</section>`).join('')}</div>
        <form class="agent-input"><button type="button" class="actions-btn" aria-expanded="false" aria-label="Show actions" title="Actions">${icon('bolt')}<span>Actions</span></button>
          <textarea rows="1" placeholder="Ask anything, or tell me what to change" aria-label="Message the agent"></textarea>
          <button class="send-btn" type="submit" aria-label="Send">${icon('arrow')}</button></form></div>
    </section>
  </div>`;
  const $ = (s) => root.querySelector(s);
  const thread = $('.thread');
  const input = $('textarea');
  const form = $('.agent-input');
  const reminder = $('.mail-review-reminder');
  const reviewButton = $('[data-review-mail]');
  let reminderTimer;
  function paintMailReminder(review) {
    clearTimeout(reminderTimer);
    if (!isCurrent()) return;
    reminder.hidden = !review?.due;
    if (!review?.due && review?.remindAt) reminderTimer = setTimeout(() => {
      if (isCurrent()) reminder.hidden = false;
    }, Math.max(0, review.remindAt - Date.now()));
  }
  paintMailReminder(data.context?.mailReview);
  viewSignal.addEventListener('abort', () => clearTimeout(reminderTimer), { once: true });
  reviewButton.onclick = () => send(REVIEW_MAIL);

  const nearBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 140;
  let stick = true;
  thread.addEventListener('scroll', () => { stick = nearBottom(); });
  thread.addEventListener('grow', () => { if (stick) thread.scrollTop = thread.scrollHeight; });
  const toBottom = (smooth = true) => thread.scrollTo({ top: thread.scrollHeight, behavior: smooth && motionOk() ? 'smooth' : 'auto' });

  function emptyState() {
    thread.innerHTML = `<div class="agent-empty"><div class="agent-hero">
      <h1 class="display">What should we do today${state.me?.name ? ', ' + esc(state.me.name.split(' ')[0]) : ''}?</h1>
      <p class="muted">Find startups, tune preferences, write emails. You approve every send.</p></div>
      <div class="suggestions">${SUGGESTIONS.map(([ic, text], i) => `<button class="suggestion" data-prompt="${esc(text)}" style="--i:${i}">${icon(ic)}<span>${esc(text)}</span></button>`).join('')}</div></div>`;
  }

  // Past turns render at once, without typing or delays.
  function renderTranscript(transcript) {
    thread.innerHTML = '';
    if (!transcript.length) emptyState();
    for (const t of transcript) {
      if (t.role === 'user') thread.insertAdjacentHTML('beforeend', userTurn(t.text));
      else {
        const r = turnRenderer(thread, { live: false });
        for (const e of t.events) r.handle(e);
        r.handle({ type: 'done' });
      }
    }
    settleAsks();
    requestAnimationFrame(() => toBottom(false));
  }
  // Only the latest question stays answerable.
  function settleAsks() { const asks = thread.querySelectorAll('.ask'); asks.forEach((a, i) => a.classList.toggle('answered', i < asks.length - 1 || thread.lastElementChild?.classList.contains('user-turn'))); }
  renderTranscript(data.transcript);

  function setBusy(on) {
    busy = on;
    form.classList.toggle('busy', on);
    $('.send-btn').innerHTML = on ? '<span class="spinner"></span>' : icon('arrow');
    $('.send-btn').disabled = on;
    reviewButton.disabled = on;
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    setBusy(true);
    if (thread.querySelector('.agent-empty')) {
      const empty = thread.querySelector('.agent-empty');
      if (motionOk()) await empty.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(-8px)', filter: 'blur(4px)' }], { duration: 220, easing: 'ease-in', fill: 'forwards' }).finished;
      empty.remove();
    }
    thread.insertAdjacentHTML('beforeend', userTurn(text));
    settleAsks();
    input.value = '';
    input.style.height = '';
    stick = true;
    toBottom();
    const turn = turnRenderer(thread, { live: true, onAsk: settleAsks });
    toBottom();
    try {
      const response = await fetch('/api/agent/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text }) });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || `Request failed (HTTP ${response.status})`);
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          let event;
          try { event = JSON.parse(line); } catch { continue; }
          if (!isCurrent()) continue;
          if (event.type === 'context') paintMailReminder(event.context?.mailReview);
          else turn.handle(event);
          if (event.type === 'tool_end' && event.view?.kind === 'mail_review') {
            refreshMe().then(() => document.dispatchEvent(new CustomEvent('followups:changed'))).catch(() => {});
          }
        }
      }
    } catch (error) {
      turn.handle({ type: 'error', message: error.message });
      turn.handle({ type: 'done' });
    } finally {
      setBusy(false);
      if (isCurrent()) input.focus();
    }
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); send(input.value); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(input.value); } });
  input.addEventListener('input', () => { input.style.height = ''; input.style.height = Math.min(180, input.scrollHeight) + 'px'; });

  thread.addEventListener('click', async (e) => {
    const suggestion = e.target.closest('.suggestion');
    if (suggestion) {
      suggestion.classList.add('pressed');
      return send(suggestion.dataset.prompt);
    }
    const option = e.target.closest('.ask:not(.answered) .ask-option');
    if (option) {
      const ask = option.closest('.ask');
      if (ask.dataset.multiple === 'true') {
        option.classList.toggle('on');
        ask.querySelector('.ask-submit').disabled = !ask.querySelector('.ask-option.on');
      } else { option.classList.add('on'); send(option.dataset.value); }
    }
    const submit = e.target.closest('.ask:not(.answered) .ask-submit');
    if (submit) send([...submit.closest('.ask').querySelectorAll('.ask-option.on')].map((o) => o.dataset.value).join(', '));
    const more = e.target.closest('.av-more');
    if (more) { more.previousElementSibling.classList.remove('clamped'); more.remove(); }
    const head = e.target.closest('.tool-head');
    if (head) {
      const panel = head.nextElementSibling;
      const open = !panel.classList.contains('open');
      panel.classList.toggle('open', open);
      head.setAttribute('aria-expanded', String(open));
    }
    const card = e.target.closest('.av-send');
    if (card && e.target.closest('[data-cancel]')) {
      await fetch(`/api/agent/batches/${card.dataset.batch}/cancel`, { method: 'POST' }).catch(() => {});
      card.classList.replace('ready', 'cancelled');
      card.querySelector('.av-send-head b').textContent = 'Sending cancelled';
      card.querySelector('.av-send-foot')?.remove();
    }
    if (card && e.target.closest('[data-send]')) sendBatch(card, e.target.closest('[data-send]'));
  });
  // Unticking an email updates the count on the Send button.
  thread.addEventListener('change', async (e) => {
    if (e.target.matches('[data-profile-pdf]')) {
      const picker = e.target;
      const file = picker.files[0];
      if (!file) return;
      picker.disabled = true;
      try { await uploadPdf(file, picker.dataset.profilePdf); toast('PDF added to your profile'); }
      catch (error) { fail(error); }
      finally { picker.value = ''; picker.disabled = false; }
      return;
    }
    const card = e.target.closest('.av-send');
    if (!card) return;
    const n = card.querySelectorAll('.av-send-row input:checked').length;
    const button = card.querySelector('[data-send]');
    button.disabled = !n;
    button.querySelector('span').textContent = n ? `Send ${plural(n, 'email')}` : 'Nothing selected';
  });

  async function sendBatch(card, button) {
    const rows = [...card.querySelectorAll('.av-send-row')];
    const chosen = rows.filter((r) => r.querySelector('input')?.checked);
    if (!chosen.length) return;
    const ok = await confirmDialog({ title: `Send ${plural(chosen.length, 'email')} now?`, body: 'They go out from your Gmail, one by one. You can see each result here.', confirm: 'Send' });
    if (!ok) return;
    const exclude = rows.filter((r) => !chosen.includes(r)).map((r) => Number(r.dataset.id));
    card.classList.replace('ready', 'sending');
    card.querySelector('.av-send-head b').textContent = 'Sending…';
    card.querySelector('.av-send-foot').remove();
    for (const r of rows) {
      const box = r.querySelector('input');
      box?.replaceWith(Object.assign(document.createElement('span'), { className: 'av-send-state' }));
      if (exclude.includes(Number(r.dataset.id))) r.classList.add('is-skipped');
    }
    let sent = 0;
    try {
      const response = await fetch(`/api/agent/batches/${card.dataset.batch}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ exclude }) });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Sending failed');
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === 'item') {
            const row = card.querySelector(`.av-send-row[data-id="${ev.id}"]`);
            row.className = `av-send-row is-${ev.status}`;
            row.querySelector('.av-send-state').innerHTML = ev.status === 'sending' ? '<span class="spinner"></span>' : RESULT[ev.status]?.[0] || '';
            if (ev.error) row.querySelector('.av-send-text').insertAdjacentHTML('beforeend', `<span class="small red-text">${esc(ev.error)}</span>`);
            if (ev.status === 'sent' || ev.status === 'pending') sent++;
          }
        }
      }
      card.classList.replace('sending', 'done');
      card.querySelector('.av-send-head b').textContent = `${plural(sent, 'email')} sent`;
      toast(sent ? `${plural(sent, 'email')} sent. Replies show up in your Inbox.` : 'Nothing was sent');
    } catch (error) { fail(error); }
  }

  // ---- Actions panel ----
  const panel = $('.actions-panel');
  const actionsBtn = $('.actions-btn');
  const showActions = (open = panel.hidden) => { panel.hidden = !open; actionsBtn.setAttribute('aria-expanded', String(open)); actionsBtn.classList.toggle('on', open); };
  actionsBtn.onclick = (e) => { e.stopPropagation(); showActions(); };
  panel.onclick = (e) => {
    const item = e.target.closest('.action-item');
    if (!item) return;
    showActions(false);
    send(item.dataset.prompt);
  };
  document.addEventListener('click', (e) => { if (!e.target.closest('.actions-panel,.actions-btn')) showActions(false); }, { signal: viewSignal });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) showActions(false); }, { signal: viewSignal });
  // Typing "/" in an empty box opens the panel too.
  input.addEventListener('keydown', (e) => { if (e.key === '/' && !input.value) { e.preventDefault(); showActions(true); } });

  // ---- Past chats ----
  let history = data.history || [];
  const menu = $('.history-menu');
  const historyButton = $('[data-history]');
  const paintHistory = () => {
    historyButton.hidden = !history.length;
    menu.innerHTML = history.length ? history.map((h) => `<div class="history-item" data-id="${esc(h.id)}"><button class="history-open"><b>${esc(h.title)}</b><span class="faint small">${esc(ago(h.at))}</span></button>
      <button class="btn ghost icon-only sm" data-forget aria-label="Delete chat">${icon('x')}</button></div>`).join('') : '';
  };
  const toggleMenu = (open = menu.hidden) => { menu.hidden = !open; historyButton.setAttribute('aria-expanded', String(open)); };
  paintHistory();
  historyButton.onclick = (e) => { e.stopPropagation(); toggleMenu(); };
  document.addEventListener('click', (e) => { if (!e.target.closest('.history-wrap')) toggleMenu(false); }, { signal: viewSignal });
  menu.onclick = async (e) => {
    const item = e.target.closest('.history-item');
    if (!item) return;
    if (busy) return toast('Wait for the agent to finish');
    try {
      if (e.target.closest('[data-forget]')) { history = (await del('/agent/history/' + item.dataset.id)).history; paintHistory(); return; }
      const opened = await post(`/agent/history/${item.dataset.id}/open`);
      history = opened.history;
      paintHistory();
      toggleMenu(false);
      renderTranscript(opened.transcript);
    } catch (error) { fail(error); }
  };

  $('[data-new]').onclick = async () => {
    if (busy) return toast('Wait for the agent to finish');
    if (!thread.querySelector('.turn')) return;
    try {
      await del('/agent');
      history = (await get('/agent')).history || history;
      paintHistory();
      thread.innerHTML = '';
      emptyState();
      input.focus();
    } catch (error) { fail(error); }
  };
  if (data.busy) toast('The agent is finishing an earlier message');
  input.focus();
}
