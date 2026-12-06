// Company detail as a side sheet: fit, openings, people, the email, conversation and notes.
import { esc, external, safeUrl, plural } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { logo, ago, avatar, openLayer, closeButton, fail, toast } from '../lib/ui.js';
import { get, patch, post } from '../lib/api.js';
import { state } from '../state.js';
import { composerHtml, bindComposer } from '../components/composer.js';

const messageView = (m) => `<article class="message ${m.direction === 'inbound' ? 'in' : ''}">
  <header><b>${m.direction === 'inbound' ? 'Reply' : 'You'}</b><span class="faint small">${esc(ago(m.sent_at || m.created_at))}</span>
  ${m.status === 'manual' ? '<span class="badge outline">Sent from your mail app</span>' : m.status === 'received' ? '<span class="badge green">Replied</span>' : m.status === 'sent' ? '<span class="badge">Sent</span>' : `<span class="badge gold">${esc(m.status)}</span>`}</header>
  <p class="small"><b>${esc(m.subject)}</b></p><p class="message-body">${esc(m.body).slice(0, 1200)}</p></article>`;

const personView = (p) => `<div class="person">${avatar({ name: p.name }, 34)}<div class="person-main"><b>${esc(p.name)}</b>
    <span class="muted small">${esc([p.role, p.email].filter(Boolean).join(' · ') || 'Role unknown')}</span></div>
  <div class="person-links">${p.linkedin ? `<a class="btn ghost icon-only sm" href="${esc(safeUrl(p.linkedin))}" target="_blank" rel="noopener" aria-label="${esc(p.name)} on LinkedIn" title="LinkedIn">${icon('linkedin')}</a>` : ''}
  ${p.sourceUrl ? `<a class="btn ghost icon-only sm" href="${esc(safeUrl(p.sourceUrl))}" target="_blank" rel="noopener" aria-label="Where we found ${esc(p.name)}" title="Where we found them">${icon('external')}</a>` : ''}</div></div>`;

const skeleton = `<header class="sheet-head"><div class="skeleton" style="height:56px;width:56px;border-radius:16px"></div><div style="flex:1;display:grid;gap:8px;padding-top:4px">
    <div class="skeleton" style="height:26px;width:50%"></div><div class="skeleton" style="height:13px;width:70%"></div></div>${closeButton()}</header>
  <div class="sheet-body"><div class="skeleton" style="height:18px;width:85%"></div><div class="skeleton" style="height:110px;border-radius:var(--r)"></div>
    <div class="skeleton" style="height:14px;width:30%"></div><div class="skeleton" style="height:54px"></div><div class="skeleton" style="height:220px;border-radius:var(--r-lg)"></div></div>`;

export async function companySheet(id, onClose) {
  const layer = openLayer({ kind: 'sheet', label: 'Company', onClose, html: skeleton });
  const panel = layer.panel;

  async function load({ quiet = false } = {}) {
    let c;
    try { c = await get('/companies/' + id); } catch (error) { fail(error); if (!quiet) layer.close(); return; }
    if (!panel.isConnected) return;
    const contact = c.contacts.find((p) => p.id === c.primaryContactId);
    const item = { ...c, contact, sentAt: c.messages.find((m) => ['sent', 'manual'].includes(m.status))?.sent_at || null };
    const scroll = panel.querySelector('.sheet-body')?.scrollTop || 0;
    panel.setAttribute('aria-label', c.name);
    panel.innerHTML = `<header class="sheet-head">${logo(c, 'lg')}<div><h2 class="title">${esc(c.name)}</h2>
        <p class="muted small">${esc([c.sector, c.stage, c.city].filter(Boolean).join(' · '))}</p>
        ${c.website ? `<a class="small site-link" href="${esc(safeUrl(c.website))}" target="_blank" rel="noopener">${esc(c.domain || c.website)} ${icon('external')}</a>` : ''}</div>${closeButton()}</header>
      <div class="sheet-body ${quiet ? '' : 'stagger'}">
        ${c.description ? `<p class="lead" style="--i:0">${esc(c.description)}</p>` : ''}
        ${c.match ? `<section class="sheet-section fit" style="--i:1"><h3>${icon('sparkle')}Why you fit</h3><p>${esc(c.match.reason)}</p>${c.match.details ? `<p class="muted">${esc(c.match.details)}</p>` : ''}</section>` : ''}
        <section class="sheet-section" style="--i:2"><h3>${icon('briefcase')}Recent open roles${c.openingsCount ? ` <span class="count">${c.openingsCount}</span>` : ''}</h3>
          ${c.openings.length ? `<ul class="openings">${c.openings.map((o) => `<li>${external(o.url, o.title)}<span class="faint small">${esc([o.location, ago(o.posted)].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>` : '<p class="muted small">No openings collected in the last 30 days.</p>'}
          ${c.openingsCount > c.openings.length ? `<p class="muted small">Showing the ${c.openings.length} most recent openings.</p>` : ''}</section>
        <section class="sheet-section" style="--i:3"><h3>${icon('user')}People${c.contacts.length > 1 ? ` <span class="count">${c.contacts.length}</span>` : ''}</h3>
          ${c.contacts.length ? `<div class="people">${c.contacts.map(personView).join('')}</div>` : '<p class="muted small">No founder found yet. Add one below, or refresh matches to look them up.</p>'}
          <details class="add-person"><summary>${icon('plus')}Add a person</summary><form class="grid-form"><input class="input" name="name" placeholder="Name" required>
            <input class="input" name="role" placeholder="Role, e.g. Co-founder"><input class="input" name="email" type="email" placeholder="Email">
            <input class="input" name="sourceUrl" type="url" placeholder="Where you found them (optional)"><button class="btn sm">Save person</button></form></details></section>
        <section class="sheet-section" style="--i:4"><h3>${icon('mail')}Your email</h3>${item.draft || contact ? composerHtml(item, { gmail: state.me.gmail })
          : `<p class="muted small">Add a person above and we can write the email.</p>`}</section>
        ${c.messages.length ? `<section class="sheet-section" style="--i:5"><h3>${icon('inbox')}Conversation <span class="count">${plural(c.messages.length, 'message')}</span></h3>${c.messages.map(messageView).join('')}</section>` : ''}
        <section class="sheet-section" style="--i:6"><h3>${icon('pen')}Notes <span class="small faint notes-state" aria-live="polite"></span></h3><textarea class="textarea" name="notes" placeholder="Context, follow-up plans, anything worth remembering">${esc(c.notes)}</textarea></section>
      </div>`;
    if (quiet) panel.querySelector('.sheet-body').scrollTop = scroll;
    const composer = panel.querySelector('.composer');
    if (composer) bindComposer(composer, item, { gmail: state.me.gmail });
    panel.querySelector('.add-person form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await post(`/companies/${id}/contacts`, Object.fromEntries(new FormData(e.target)));
        toast('Person saved');
        load({ quiet: true });
      } catch (error) { fail(error); }
    };
    let timer;
    const notes = panel.querySelector('[name=notes]');
    const noteState = panel.querySelector('.notes-state');
    notes.oninput = () => {
      clearTimeout(timer);
      noteState.textContent = 'Saving…';
      timer = setTimeout(() => patch('/companies/' + id, { notes: notes.value })
        .then(() => { noteState.textContent = 'Saved'; }).catch(fail), 600);
    };
  }

  panel.addEventListener('composer:reload', () => load({ quiet: true }));
  await load();
}
