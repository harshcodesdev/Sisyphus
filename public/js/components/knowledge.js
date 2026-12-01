// The candidate knowledge base: what research found, with every claim linked to its source.
import { esc, host, safeUrl } from '../lib/dom.js';
import { icon } from '../lib/icons.js';
import { openLayer, closeButton, avatar } from '../lib/ui.js';

const SITE_ICON = { 'linkedin.com': 'linkedin', 'github.com': 'github' };
const favicon = (site) => SITE_ICON[site] ? icon(SITE_ICON[site]) : `<img src="/company-logos/${esc(site)}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'site-dot'}))">`;

export function siteChips(knowledge) {
  const sites = [...new Set([...(knowledge.pages || []), ...(knowledge.sources || [])].map((p) => host(p.url)).filter(Boolean))];
  return sites.map((site) => `<span class="site-chip">${favicon(site)}${esc(site)}</span>`).join('');
}

function cite(urls = []) {
  return urls.map((url) => {
    if (url === '#imported-profile') return '<span class="cite">your text</span>';
    if (url.startsWith('#document')) return '<span class="cite">your PDF</span>';
    const site = host(url);
    const label = site === 'linkedin.com' ? (/\/posts\/|\/pulse\/|activity/.test(url) ? 'LinkedIn post' : 'LinkedIn profile')
      : site === 'github.com' ? (url.split('/').length > 4 ? 'Repository' : 'GitHub profile') : site;
    return `<a class="cite" href="${esc(safeUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  }).join(' ');
}

export function knowledgeHtml(knowledge = {}) {
  const b = knowledge.brief;
  const sites = new Set([...(knowledge.pages || []), ...(knowledge.sources || [])].map((p) => host(p.url)).filter(Boolean));
  if (!b) {
    return `<div class="empty">${icon('sparkle')}<h3>No knowledge base yet</h3><p>${esc(knowledge.briefError || 'Add your LinkedIn, GitHub or a resume and run research.')}</p></div>`;
  }
  const section = (title, body) => body ? `<section class="kb-section enter"><h3>${title}</h3>${body}</section>` : '';
  return `<div class="kb">
    ${section('How we researched you', `<p class="muted">We read ${knowledge.sources?.length || 0} sources across ${sites.size || 1} ${sites.size === 1 ? 'site' : 'sites'}.</p><div class="site-chips">${siteChips(knowledge)}</div>`)}
    ${section('What you do well', b.strengths?.length ? `<ul class="kb-list">${b.strengths.map((s) => `<li>${esc(s.fact)} ${cite(s.sources)}</li>`).join('')}</ul>` : '')}
    ${section('Your work we found online', b.foundOnline?.length ? `<ul class="kb-list found">${b.foundOnline.map((s) => `<li>${esc(s.text)} ${cite(s.sources)}</li>`).join('')}</ul>` : '')}
    ${section('Projects', b.projects?.length ? `<div class="kb-projects">${b.projects.map((p) => `<article><b>${esc(p.name)}</b><p>${esc(p.description)}</p>${p.stack?.length ? `<div class="kb-tags">${p.stack.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}<span class="cites">${cite(p.sources)}</span></article>`).join('')}</div>` : '')}
    ${section('Experience', b.experience?.length ? `<ul class="kb-timeline">${b.experience.map((e) => `<li><b>${esc(e.role)}</b><span>${esc(e.org)}</span><small>${esc(e.period)}</small></li>`).join('')}${(b.education || []).map((e) => `<li><b>${esc(e.degree || 'Education')}</b><span>${esc(e.school)}</span><small>${esc(e.period)}</small></li>`).join('')}</ul>` : '')}
    ${section('Skills', b.skills?.length ? `<div class="kb-tags">${b.skills.map((s) => `<span>${esc(s.name)}</span>`).join('')}</div>` : '')}
    ${section('In short', `<p class="kb-summary">${esc(b.summary)}</p>`)}
  </div>`;
}

export function openKnowledge(knowledge, me) {
  const pages = knowledge.sources?.length || 0;
  const sites = new Set([...(knowledge.pages || []), ...(knowledge.sources || [])].map((p) => host(p.url)).filter(Boolean)).size;
  openLayer({
    label: 'Your knowledge base',
    className: 'kb-modal',
    html: `<div class="modal-head">${avatar(me, 52)}<div><h2>${esc(knowledge.identity?.name || me?.name || 'You')}</h2>
      <p class="muted small">${knowledge.brief ? `From ${pages} ${pages === 1 ? 'page' : 'pages'} on ${sites} ${sites === 1 ? 'site' : 'sites'}` : 'Still reading. This fills in as we go.'}</p></div>${closeButton()}</div>
      <div class="modal-body">${knowledgeHtml(knowledge)}</div>`,
  });
}
