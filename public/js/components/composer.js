// One founder email, ready to review and send. Edits save as you type.
// With Gmail connected it sends with slide-to-send; without it, the user opens the email in
// Gmail (or copies it), sends it themselves and marks it sent, so tracking still works.
import { esc, busy, external } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, toast, fail, confirmDialog } from '../lib/ui.js';
import { post, put, patch } from '../lib/api.js';
import { swipeHtml, bindSwipe } from './swipe.js';

// How sure we are about the address, from published down to a plain guess.
const EMAIL_BADGES = {
  public: ['green', 'check', 'Published', 'A public page shows this exact address.'],
  verified: ['green', 'check', 'Verified', 'Their mail server confirmed this mailbox exists.'],
  pattern: ['blue', '', 'Company pattern', 'Follows the address format other people at this company use.'],
  risky: ['gold', '', 'Unconfirmed', 'This company accepts mail for any address, so the mailbox could not be confirmed. Check it before sending.'],
  guessed: ['gold', '', 'Guessed', 'Common pattern for small startups. Check it before sending.'],
};
const emailBadge = (contact) => {
  const badge = EMAIL_BADGES[contact?.emailStatus];
  return badge ? `<span class="badge ${badge[0]}" title="${esc(badge[3])}">${badge[1] ? icon(badge[1]) : ''}${badge[2]}</span>` : '';
};

const sendHint = (gmail, hasEmail, contact) => !contact?.id ? 'Add the founder contact above before sending.'
  : hasEmail ? `From ${esc(gmail.account || 'your Gmail')}. Nothing is sent until you slide.` : 'Add their email address above to send.';

export function composerHtml(item, { gmail }) {
  const c = item.contact;
  const d = item.draft || { subject: '', body: '' };
  const sent = Boolean(item.sentAt);
  return `<article class="composer ${sent ? 'is-sent' : ''} ${d.body ? '' : 'is-blank'}" data-company="${item.id}">
    <header class="composer-to" ${sent ? 'role="button" tabindex="0" aria-expanded="false" title="Show the email"' : ''}>
      ${logo(item, 'md')}
      <div class="composer-who">${c ? `<b>${esc(c.name)}</b><span class="muted">${esc([c.role, item.name].filter(Boolean).join(', '))}</span>`
        : `<b>${esc(item.name)}</b><span class="muted">No founder found yet</span>`}</div>
      ${sent ? `<span class="badge green">${icon('check')}Sent</span>${icon('down', 'composer-chevron')}` : ''}
    </header>
    <div class="composer-fields collapse ${sent ? '' : 'open'}"><div>
    ${c ? `<label class="composer-line"><span>To</span><input class="bare" name="email" type="email" value="${esc(c.email || '')}" placeholder="Add ${esc(c.name.split(' ')[0])}'s email" autocomplete="off" ${sent ? 'disabled' : ''}>${emailBadge(c)}</label>`
      : `<form class="composer-add"><input class="input" name="name" placeholder="Founder name" required><input class="input" name="email" type="email" placeholder="Email" required><button class="btn sm">${icon('plus')}Add</button></form>`}
    <label class="composer-line"><span>Subject</span><input class="bare strong" name="subject" value="${esc(d.subject)}" placeholder="A short, specific subject" ${sent ? 'disabled' : ''}></label>
    <textarea class="composer-body" name="body" rows="3" placeholder="Your email to ${esc(c?.name.split(' ')[0] || item.name)}" ${sent ? 'disabled' : ''}>${esc(d.body)}</textarea>
    </div></div>
    ${sent ? '' : `<footer class="composer-foot">
      <span class="save-state small faint" aria-live="polite">${d.edited ? 'Your edits are saved' : d.subject ? 'Written for you, saved' : ''}</span>
      <button class="btn ${d.body ? 'ghost' : 'brand'} sm" data-rewrite>${icon(d.body ? 'refresh' : 'sparkle')}${d.body ? 'Rewrite' : 'Write it for me'}</button>
    </footer>`}
    ${sent ? '' : gmail?.connected ? `<div class="composer-send">${swipeHtml('slide to send', !c?.id || !c?.email)}
        <p class="small faint send-hint">${sendHint(gmail, c?.email, c)}</p></div>`
      : `<div class="composer-send manual"><p class="small faint">Send it from your mail app, then mark it sent.</p><div class="manual-actions">
        <a class="btn sm" data-open-gmail target="_blank" rel="noopener">${icon('external')}Open in Gmail</a>
        <button class="btn sm" data-copy>${icon('copy')}<span>Copy</span></button><button class="btn primary sm" data-mark>${icon('check')}I sent it</button></div></div>`}
  </article>`;
}

// Grow the textarea with its text so the whole email reads without an inner scrollbar.
const autosize = (el) => { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; };

export function bindComposer(root, item, { gmail, onSent = () => {} } = {}) {
  const $ = (s) => root.querySelector(s);
  const status = $('.save-state');
  const body = $('[name=body]'), subject = $('[name=subject]'), email = $('[name=email]'), swipeEl = $('.swipe');
  let timer;
  const fields = () => ({ subject: subject.value.trim(), body: body.value.trim() });
  const say = (text) => { if (status && status.textContent !== text) { status.textContent = text; status.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 240 }); } };
  if (body) {
    requestAnimationFrame(() => autosize(body));
    body.addEventListener('input', () => autosize(body));
  }
  const save = () => {
    clearTimeout(timer);
    say('Saving…');
    timer = setTimeout(async () => {
      const f = fields();
      if (!f.subject || !f.body) return say('Add a subject and a message to save');
      try { item.draft = await put('/drafts/' + item.id, f); say('Your edits are saved'); root.classList.remove('is-blank'); }
      catch (error) { say(error.message); }
    }, 650);
  };
  subject?.addEventListener('input', save);
  body?.addEventListener('input', save);

  const requireContact = () => {
    if (!item.contact?.id) throw new Error('Add the founder contact above before sending. Enter their name and email, then click Add.');
    return item.contact;
  };
  const canSend = () => Boolean(item.contact?.id) && /\S+@\S+\.\S+/.test(email?.value || '');
  const paintSendable = () => {
    if (!swipeEl) return;
    swipeEl.setAttribute('aria-disabled', String(!canSend()));
    swipeEl.tabIndex = canSend() ? 0 : -1;
    const hint = $('.send-hint');
    if (hint) hint.innerHTML = sendHint(gmail, canSend(), item.contact);
  };
  email?.addEventListener('input', paintSendable);
  if (email && item.contact) email.addEventListener('change', async () => {
    try {
      item.contact = await patch('/contacts/' + item.contact.id, { email: email.value });
      root.querySelector('.composer-line .badge')?.remove();
      toast(item.contact.email ? 'Email address saved' : 'Email address cleared');
    } catch (error) { fail(error); }
    paintSendable();
  });
  $('.composer-add')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.target));
    await busy(e.submitter, async () => {
      try { await post(`/companies/${item.id}/contacts`, { ...form, role: 'Founder' }); toast('Contact added'); root.dispatchEvent(new CustomEvent('composer:reload', { bubbles: true })); }
      catch (error) { fail(error); }
    });
  });
  $('[data-rewrite]')?.addEventListener('click', async (e) => {
    const button = e.target.closest('button');
    if (fields().body && !await confirmDialog({ title: 'Rewrite this email?', body: 'The agent writes a fresh version. This uses one model call and replaces the current text, including your edits.', confirm: 'Rewrite' })) return;
    await busy(button, async () => {
      root.classList.add('is-writing');
      try {
        item.draft = await post(`/drafts/${item.id}/rewrite`);
        await body.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' }).finished;
        subject.value = item.draft.subject;
        body.value = item.draft.body;
        autosize(body);
        body.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 360, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
        root.classList.remove('is-blank');
        say('Written for you, saved');
      } catch (error) { fail(error); }
      finally { root.classList.remove('is-writing'); }
    }, 'Writing');
    if (button.isConnected && item.draft?.body) { button.className = 'btn ghost sm'; button.innerHTML = icon('refresh') + 'Rewrite'; }
  });

  // Sent emails fold down to their header; the header toggles them open again.
  const head = $('.composer-to'), folds = $('.composer-fields');
  const toggle = (open = !folds.classList.contains('open')) => {
    folds.classList.toggle('open', open);
    head.setAttribute('aria-expanded', String(open));
    if (open && body) requestAnimationFrame(() => autosize(body));
  };
  head.addEventListener('click', (e) => { if (root.classList.contains('is-sent') && !e.target.closest('a,button')) toggle(); });
  head.addEventListener('keydown', (e) => { if (root.classList.contains('is-sent') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); } });

  const markSent = () => {
    root.classList.add('is-sent');
    Object.assign(head, { tabIndex: 0, title: 'Show the email' });
    head.setAttribute('role', 'button');
    head.insertAdjacentHTML('beforeend', `<span class="badge green enter">${icon('check')}Sent</span>${icon('down', 'composer-chevron')}`);
    setTimeout(() => toggle(false), 1400);
    for (const el of root.querySelectorAll('input,textarea')) el.disabled = true;
    root.querySelector('.composer-foot')?.remove();
    item.sentAt = new Date().toISOString();
    onSent(item);
  };

  if (swipeEl) bindSwipe(swipeEl, async () => {
    const { subject: su, body: text } = fields();
    try {
      const contact = requireContact();
      if (!canSend()) throw new Error('Add the recipient email first');
      if (!su || !text) throw new Error('Add a subject and a message first');
      const result = await post('/outreach/send', { companyId: item.id, contactId: contact.id, recipient: email.value.trim(),
        subject: su, body: text, requestId: crypto.randomUUID() });
      if (result.status === 'failed') throw new Error(result.error || 'Gmail rejected the message');
      if (result.status !== 'sent') toast('Gmail has the message; delivery will confirm on the next sync');
      else toast('Sent to ' + contact.name);
      $('.send-hint')?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: 'forwards' });
      setTimeout(markSent, 500);
    } catch (error) { fail(error); throw error; }
  });

  const gmailLink = $('[data-open-gmail]');
  if (gmailLink) {
    const refresh = () => {
      const f = fields();
      gmailLink.href = 'https://mail.google.com/mail/?' + new URLSearchParams({ view: 'cm', fs: '1', to: email?.value || '', su: f.subject, body: f.body });
    };
    refresh();
    root.addEventListener('input', refresh);
    const copy = $('[data-copy]');
    copy.onclick = async () => {
      const f = fields();
      try {
        await navigator.clipboard.writeText(`To: ${email?.value || ''}\nSubject: ${f.subject}\n\n${f.body}`);
        copy.classList.add('done');
        copy.querySelector('span').textContent = 'Copied';
        copy.querySelector('.icon').outerHTML = icon('check');
        clearTimeout(copy.timer);
        copy.timer = setTimeout(() => { copy.classList.remove('done'); copy.querySelector('span').textContent = 'Copy'; copy.querySelector('.icon').outerHTML = icon('copy'); }, 1800);
      } catch { fail('Copy failed. Select the text and copy it manually.'); }
    };
    $('[data-mark]').onclick = (e) => busy(e.target.closest('button'), async () => {
      const f = fields();
      try {
        const contact = requireContact();
        if (!canSend()) throw new Error('Add the recipient email first');
        if (!f.subject || !f.body) throw new Error('Add a subject and a message first');
        await post('/outreach/manual', { companyId: item.id, contactId: contact.id, recipient: email.value.trim(), ...f });
        toast('Marked as sent. It is on your tracker.');
        const row = root.querySelector('.composer-send');
        row.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px)' }], { duration: 220, fill: 'forwards' })
          .finished.then(() => row.animate([{ height: row.offsetHeight + 'px' }, { height: 0, paddingTop: 0, paddingBottom: 0 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' }).finished)
          .then(() => row.remove());
        markSent();
      } catch (error) { fail(error); }
    });
  }
}

export const openingLine = (opening) => opening ? `${external(opening.url, opening.title, 'opening-link')}` : '';
