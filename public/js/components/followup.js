// One follow-up, ready to review and send. Shares the composer's look. With Gmail it replies in
// the original thread via slide to send; without it, Open in Gmail, Copy and I sent it.
import { esc, busy } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, ago, toast, fail, confirmDialog } from '../lib/ui.js';
import { post, put } from '../lib/api.js';
import { swipeHtml, bindSwipe } from './swipe.js';

const path = (t) => `/followups/${t.companyId}/${t.contactId}`;

export function followupHtml(t, { gmail }) {
  const firstName = (t.contact.name || '').split(' ')[0];
  return `<article class="composer followup" data-key="${t.companyId}-${t.contactId}">
    <header class="composer-to">${logo({ name: t.company, logo: t.logo }, 'md')}
      <div class="composer-who"><b>${esc(t.contact.name)}</b><span class="muted">${esc([t.contact.role, t.company].filter(Boolean).join(', '))}</span></div>
      <span class="badge ${t.step === t.total ? 'gold' : 'blue'}">Follow-up ${t.step} of ${t.total}</span></header>
    <div class="composer-line"><span>To</span><span class="followup-static">${esc(t.contact.email || 'No address')}</span></div>
    <div class="composer-line"><span>Subject</span><span class="followup-static strong">${esc(t.subject)}</span></div>
    <details class="followup-history"><summary>${icon('mail')}Your earlier ${t.previous.length === 1 ? 'email' : `${t.previous.length} emails`} · last sent ${esc(ago(t.lastSentAt))}</summary>
      ${t.previous.map((m) => `<p class="message-body small">${esc(m.body)}</p>`).join('<hr>')}</details>
    <textarea class="composer-body" name="body" rows="6" placeholder="${t.draft ? '' : 'Writing a follow-up that adds something new…'}">${esc(t.draft?.body || '')}</textarea>
    <footer class="composer-foot"><span class="save-state small faint" aria-live="polite">${t.draft?.edited ? 'Your edits are saved' : t.draft ? 'Written for you, saved' : ''}</span>
      <span class="row-gap"><button class="btn ghost sm" data-stop>Stop following up</button><button class="btn ghost sm" data-rewrite>${icon('refresh')}Rewrite</button></span></footer>
    ${gmail?.connected && t.contact.email
      ? `<div class="composer-send">${swipeHtml(`slide to reply to ${firstName || 'them'}`)}<p class="small faint">Sends as a reply in your original Gmail thread.</p></div>`
      : `<div class="composer-send manual"><a class="btn" data-open-gmail target="_blank" rel="noopener">${icon('external')}Open in Gmail</a>
        <button class="btn" data-copy>${icon('copy')}Copy</button><button class="btn primary" data-mark>${icon('check')}I sent it</button></div>`}
  </article>`;
}

// onDone(kind) is called after a send ('sent') or a stop ('stopped') so the list can update.
export function bindFollowup(root, t, { onDone = () => {} } = {}) {
  const body = root.querySelector('[name=body]');
  const status = root.querySelector('.save-state');
  let timer;
  body.addEventListener('input', () => {
    clearTimeout(timer);
    status.textContent = 'Saving…';
    timer = setTimeout(async () => {
      if (!body.value.trim()) { status.textContent = ''; return; }
      try { t.draft = await put(path(t), { body: body.value }); status.textContent = 'Your edits are saved'; } catch (error) { status.textContent = error.message; }
    }, 650);
  });
  const finish = (kind) => {
    root.classList.add('leaving');
    setTimeout(() => onDone(kind), 320);
  };
  root.querySelector('[data-stop]').onclick = async () => {
    const ok = await confirmDialog({ title: `Stop following up with ${t.contact.name}?`, body: 'No more follow-ups will be suggested for this person. Your conversation stays in the inbox.', confirm: 'Stop' });
    if (!ok) return;
    try { await post(path(t) + '/stop'); toast('Follow-ups stopped'); finish('stopped'); } catch (error) { fail(error); }
  };
  root.querySelector('[data-rewrite]').onclick = (e) => busy(e.currentTarget, async () => {
    if (t.draft?.edited && !(await confirmDialog({ title: 'Replace your edits?', body: 'The agent writes a fresh follow-up. Your current text is replaced.', confirm: 'Rewrite' }))) return;
    try {
      const { due } = await post('/followups/write', { key: `${t.companyId}-${t.contactId}`, force: true });
      const fresh = due.find((x) => x.companyId === t.companyId && x.contactId === t.contactId);
      if (fresh?.draft) {
        t.draft = fresh.draft;
        body.value = fresh.draft.body;
        body.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 360 });
        status.textContent = 'Written for you, saved';
      }
    } catch (error) { fail(error); }
  }, 'Writing');

  const text = () => body.value.trim();
  const swipe = root.querySelector('.swipe');
  if (swipe) bindSwipe(swipe, async () => {
    if (!text()) { toast('Write the follow-up first'); throw new Error('empty'); }
    const result = await post(path(t) + '/send', { body: text(), requestId: crypto.randomUUID() });
    if (result.status !== 'sent') { fail(result.error || 'Gmail could not confirm the send. Check Inbox before trying again.'); throw new Error('not sent'); }
    toast(`Follow-up sent to ${t.contact.name}`);
    setTimeout(() => finish('sent'), 700);
  });
  const gmailLink = root.querySelector('[data-open-gmail]');
  if (gmailLink) {
    const refresh = () => { gmailLink.href = 'https://mail.google.com/mail/?' + new URLSearchParams({ view: 'cm', fs: '1', to: t.contact.email || '', su: t.subject, body: text() }); };
    refresh();
    body.addEventListener('input', refresh);
    root.querySelector('[data-copy]').onclick = async (e) => {
      try { await navigator.clipboard.writeText(`To: ${t.contact.email || ''}\nSubject: ${t.subject}\n\n${text()}`); e.currentTarget.innerHTML = icon('check') + 'Copied'; } catch { fail('Copy failed. Select the text and copy it.'); }
    };
    root.querySelector('[data-mark]').onclick = (e) => busy(e.currentTarget, async () => {
      if (!text()) return toast('Write the follow-up first');
      try { await post(path(t) + '/manual', { body: text() }); toast('Marked as sent'); finish('sent'); } catch (error) { fail(error); }
    });
  }
}
