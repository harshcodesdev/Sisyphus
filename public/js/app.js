// App shell: top bar, router, live activity and onboarding hand-off.
import { $, esc, swap } from './lib/dom.js';
import { icon } from './lib/icons.js';
import { avatar, toast, fail, closeAllLayers, confirmDialog } from './lib/ui.js';
import { on } from './lib/stream.js';
import { state, refreshMe } from './state.js';
import { foundersView } from './views/founders.js';
import { companySheet } from './views/company.js';
import { sendView } from './views/send.js';
import { jobsView } from './views/jobs.js';
import { trackerView } from './views/tracker.js';
import { inboxView } from './views/inbox.js';
import { sourcesView } from './views/sources.js';
import { profileView } from './views/profile.js';
import { agentView } from './views/agent.js';
import { startOnboarding } from './onboarding/index.js';

const NAV = [['agent', 'Agent', 'chat'], ['founders', 'Founders', 'sparkle'], ['jobs', 'Jobs', 'briefcase'], ['tracker', 'Tracker', 'board'], ['inbox', 'Inbox', 'inbox']];
const VIEWS = { founders: foundersView, send: sendView, jobs: jobsView, tracker: trackerView, inbox: inboxView, sources: sourcesView, profile: profileView, agent: agentView };

let generation = 0;
const main = $('#view');

function shell() {
  $('#nav').innerHTML = NAV.map(([key, label, ic]) => `<a href="#${key}" data-nav="${key}">${icon(ic)}<span>${label}</span></a>`).join('');
  $('#mobileNav').innerHTML = $('#nav').innerHTML;
  paintFollowupBadge();
  paintAccount();
}

function paintAccount() {
  const me = state.me;
  if (!me || !$('#accountMenu')) return;
  $('#accountButton').innerHTML = avatar(me, 32);
  // Known people are shown as themselves, signed in with Google or not.
  const subtitle = me.headline || me.email || (me.guest ? 'Not linked to Google' : '');
  $('#accountMenu').innerHTML = `<div class="menu-head">${avatar(me, 40)}<div><b>${esc(me.name || (me.guest ? 'Guest' : 'You'))}</b>${subtitle ? `<span class="small muted">${esc(subtitle)}</span>` : ''}</div></div>
    ${me.canLinkGoogle ? `<a href="/auth/google" role="menuitem">${icon('lock')}Save with Google</a>` : ''}
    <a href="#profile" role="menuitem">${icon('user')}Profile</a><a href="#sources" role="menuitem">${icon('sources')}Sources</a>
    <button type="button" role="menuitem" data-replay>${icon('refresh')}Replay onboarding</button>
    <button type="button" role="menuitem" data-logout>${icon('logout')}Sign out</button>`;
}

// Inbox shows how many follow-ups are due.
function paintFollowupBadge() {
  const n = state.me?.followupsDue || 0;
  for (const link of document.querySelectorAll('[data-nav=inbox]')) {
    let badge = link.querySelector('.nav-badge');
    if (!n) { badge?.remove(); continue; }
    if (!badge) { badge = Object.assign(document.createElement('i'), { className: 'nav-badge' }); link.append(badge); }
    badge.textContent = n;
    badge.title = `${n} follow-up${n === 1 ? '' : 's'} due`;
  }
}
document.addEventListener('followups:changed', paintFollowupBadge);
document.addEventListener('me:changed', paintAccount);
// Finished research brings a name, headline and photo; show them without a reload.
on('research', (r) => { if (r && !r.running && r.finishedAt) refreshMe().catch(() => {}); });

function toggleMenu(open) {
  const menu = $('#accountMenu');
  const next = open ?? menu.hidden;
  $('#accountButton').setAttribute('aria-expanded', String(next));
  if (next) { menu.hidden = false; menu.classList.remove('leaving'); }
  else if (!menu.hidden) { menu.classList.add('leaving'); setTimeout(() => { menu.hidden = true; menu.classList.remove('leaving'); }, 160); }
}

async function route() {
  const token = ++generation;
  const [view = 'founders', id, extra] = location.hash.slice(1).split('/');
  const name = VIEWS[view] ? view : 'founders';
  for (const link of document.querySelectorAll('[data-nav]')) link.classList.toggle('active', link.dataset.nav === (name === 'send' ? 'founders' : name));
  toggleMenu(false);
  closeAllLayers();
  const isCurrent = () => token === generation;
  try {
    if (name === 'founders' && id) {
      // Company details open as a sheet over the founders list.
      if (!main.dataset.view || main.dataset.view !== 'founders') await render('founders', undefined, isCurrent);
      companySheet(id, () => { if (location.hash === '#founders/' + id) history.replaceState(null, '', '#founders'); });
      return;
    }
    await render(name, id, isCurrent, extra);
  } catch (error) {
    if (isCurrent()) swap(main, `<div class="page"><div class="card empty">${icon('x')}<h3>Something went wrong</h3><p>${esc(error.message)}</p><button class="btn" onclick="location.reload()">Reload</button></div></div>`);
  }
}

async function render(name, id, isCurrent, extra) {
  main.dataset.view = name;
  await VIEWS[name]({ root: main, id, extra, isCurrent });
  window.scrollTo({ top: 0 });
}

// Live activity pill: shows what sources and the agent are doing right now.
function live() {
  const pill = $('#livePill');
  const running = new Set();
  let agentLabel = '', idleTimer;
  const paint = () => {
    const busy = running.size || agentLabel;
    pill.querySelector('.dot-live').classList.toggle('idle', !busy);
    pill.querySelector('span:last-child').textContent = agentLabel || (running.size ? `Scanning ${running.size} ${running.size === 1 ? 'source' : 'sources'}` : 'Up to date');
  };
  on('source', (e) => {
    if (e.status === 'running') running.add(e.id); else running.delete(e.id);
    if (e.fresh > 0) pill.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 400 });
    paint();
  });
  on('agent', (e) => {
    agentLabel = e.done ? '' : e.label || '';
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { agentLabel = ''; paint(); }, 90_000);
    paint();
  });
  on('research', (s) => { agentLabel = s?.running ? 'Researching your profile' : ''; paint(); });
  paint();
}

async function boot() {
  try { await refreshMe(); } catch (error) { fail(error); return; }
  shell();
  live();
  $('#accountButton').onclick = (e) => { e.stopPropagation(); toggleMenu(); };
  document.addEventListener('click', (e) => { if (!e.target.closest('#accountMenu')) toggleMenu(false); });
  $('#accountMenu').addEventListener('click', async (e) => {
    if (e.target.closest('[data-logout]')) {
      // A guest cannot sign back in, so signing out deletes their workspace.
      const guest = state.me.guest;
      if (guest) {
        toggleMenu(false);
        const ok = await confirmDialog({ title: 'Sign out and delete this guest workspace?',
          body: `Guests cannot sign back in, so your profile, matches, drafts and tracker are deleted.${state.me.canLinkGoogle ? ' Choose Save with Google in this menu first to keep them.' : ''}`,
          confirm: 'Delete and sign out', danger: true });
        if (!ok) return;
      }
      try { await fetch('/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ discard: guest }) }); }
      finally { location.replace('/login'); }
    }
    if (e.target.closest('[data-replay]')) { toggleMenu(false); startOnboarding({ replay: true, onDone: route }); }
  });
  const params = new URLSearchParams(location.search);
  if (params.has('gmail')) {
    if (params.get('gmail') === 'connected') { toast('Gmail connected'); await refreshMe(); }
    else fail(params.get('message') || 'Gmail connection failed');
    history.replaceState(null, '', location.pathname + location.hash);
  }
  window.addEventListener('hashchange', route);
  // Cmd+K (Ctrl+K) opens the agent from anywhere.
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (location.hash !== '#agent') location.hash = '#agent'; else document.querySelector('.agent-input textarea')?.focus(); }
  });
  document.body.classList.add('ready');
  if (!state.me.onboarding.done) startOnboarding({ onDone: () => { location.hash = '#founders'; route(); } });
  else route();
}

boot();
