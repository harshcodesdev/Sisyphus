// Review and send every claimed email. Missing drafts are written together in one agent call.
import { esc, swap, plural } from '../lib/dom.js';
import { icon, gmailMark } from '../lib/icons.js';
import { fail } from '../lib/ui.js';
import { get, post } from '../lib/api.js';
import { on } from '../lib/stream.js';
import { state, refreshMe } from '../state.js';
import { composerHtml, bindComposer } from '../components/composer.js';

export function gmailBanner(gmail) {
  if (gmail?.connected) return `<div class="gmail-state on enter">${gmailMark(20)}<span><b>Gmail connected</b><span class="muted"> · ${esc(gmail.account || '')}</span></span><span class="badge green">${icon('check')}Ready</span></div>`;
  return `<div class="gmail-state enter">${gmailMark(20)}<span><b>Send from your Gmail</b><span class="muted"> · or use your own mail app and mark each email as sent.</span></span>
    ${gmail?.canConnect ? '<a class="btn sm" href="/api/gmail/connect">Connect</a>' : ''}</div>`;
}

const loading = (n = 2) => `<div class="send-list">${Array.from({ length: n }, (_, i) => `<div class="composer composer-skeleton enter" style="--i:${i}">
  <div class="composer-to"><div class="skeleton" style="width:36px;height:36px;border-radius:10px"></div><div style="flex:1;display:grid;gap:6px"><div class="skeleton" style="height:13px;width:30%"></div><div class="skeleton" style="height:11px;width:45%"></div></div></div>
  <div class="composer-body" style="display:grid;gap:10px">${[92, 100, 84, 96, 60].map((w) => `<div class="skeleton" style="height:12px;width:${w}%"></div>`).join('')}</div></div>`).join('')}
  <p class="writing small muted"><span class="spinner"></span><span class="agent-line" aria-live="polite">Preparing your emails</span></p></div>`;

// Renders composers for claimed companies into `container`. Used by this view and by onboarding.
export async function renderSendList(container, { onProgress = () => {} } = {}) {
  container.innerHTML = loading();
  const stop = on('agent', (e) => { const line = container.querySelector('.agent-line'); if (line && e.label) line.textContent = e.label; });
  try {
    const data = await get('/matches');
    let items = data.matches.filter((m) => m.claimed);
    const missing = items.filter((m) => !m.draft && !m.sentAt).map((m) => m.id);
    let problem = '';
    if (missing.length) {
      // One failed agent call should not hide the emails that are already written.
      try {
        const { drafts } = await post('/drafts', { ids: missing });
        items = items.map((m) => ({ ...m, draft: drafts[m.id] || m.draft }));
      } catch (error) { problem = error.message; }
    }
    if (!items.length) {
      await swap(container, `<div class="card empty enter"><div class="empty-art">${icon('mail')}</div><h3>No founders claimed yet</h3><p>Claim the founders you want on your shortlist and we will write to each of them.</p><a class="btn primary" href="#founders">${icon('left')}Back to founders</a></div>`);
      return [];
    }
    const me = await refreshMe();
    const unwritten = items.filter((m) => !m.draft && !m.sentAt).length;
    // Unsent first, so the work left is always on top.
    items.sort((a, b) => Number(Boolean(a.sentAt)) - Number(Boolean(b.sentAt)));
    await swap(container, `${problem && unwritten ? `<p class="note enter">${icon('sparkle')}<span>${plural(unwritten, 'email')} could not be written for you: ${esc(problem)} You can write ${unwritten === 1 ? 'it' : 'them'} yourself below.</span></p>` : ''}
      <div class="send-list stagger">${items.map((m, i) => `<div style="--i:${i}">${composerHtml(m, { gmail: me.gmail })}</div>`).join('')}</div>`);
    const report = () => onProgress(items.filter((m) => m.sentAt).length, items.length);
    container.querySelectorAll('.composer').forEach((el, i) => bindComposer(el, items[i], { gmail: me.gmail, onSent: report }));
    container.addEventListener('composer:reload', () => renderSendList(container, { onProgress }), { once: true });
    report();
    return items;
  } catch (error) {
    container.innerHTML = `<div class="card empty enter">${icon('x')}<h3>Emails could not be prepared</h3><p>${esc(error.message)}</p><button class="btn" data-retry>${icon('refresh')}Try again</button></div>`;
    container.querySelector('[data-retry]').onclick = () => renderSendList(container, { onProgress });
    return [];
  } finally { stop(); }
}

export async function sendView({ root }) {
  await swap(root, `<div class="page narrow send-page">
    <a class="back" href="#founders">${icon('left')}Founders</a>
    <header class="page-head"><h1 class="display">Review and send</h1><p class="muted progress-line" aria-live="polite">Read each email, edit anything, then send.</p></header>
    ${gmailBanner(state.me.gmail)}
    <div class="send-progress" hidden><i style="--v:0"></i></div>
    <div id="sendList"></div></div>`);
  const items = await renderSendList(root.querySelector('#sendList'), {
    onProgress(sent, total) {
      const line = root.querySelector('.progress-line');
      const bar = root.querySelector('.send-progress');
      bar.hidden = false;
      bar.classList.toggle('done', sent === total);
      bar.querySelector('i').style.setProperty('--v', total ? sent / total : 0);
      line.textContent = sent === total ? `All ${plural(total, 'email')} sent. Replies land in your Inbox and Tracker.`
        : sent ? `${sent} of ${plural(total, 'email')} sent` : `${plural(total, 'email')} to review. Edit anything, then send.`;
    },
  });
  if (!items.length) root.querySelector('.gmail-state')?.remove();
}
