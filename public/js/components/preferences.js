// Preferences editor: chip groups, tag inputs and sliders (a two-handle one for pay).
// Every change saves on its own after a short pause. The agent edits the same fields.
import { esc } from '../lib/dom.js';
import { icon } from '../lib/icons.js';

const unit = (p) => (p.payCurrency === 'USD' ? 'k USD' : 'LPA');
const FORMAT = {
  noticeDays: (v) => (v ? `${v} days notice` : 'Can join immediately'),
  experienceYears: (v) => (v >= 20 ? '20+ years' : `${v} year${v === 1 ? '' : 's'}`),
  currentPay: (v, p) => (v ? `${v} ${unit(p)}` : 'Prefer not to say'),
  dailyFounders: (v) => `${v} founder${v === 1 ? '' : 's'} a day`,
  dailySends: (v) => (v ? `Up to ${v} email${v === 1 ? '' : 's'} a day` : 'Never send automatically'),
};
const TICKS = { noticeDays: [[0, 'Now'], [15, '15d'], [30, '30d'], [60, '60d'], [90, '90d']], experienceYears: [[0, '0'], [5, '5'], [10, '10'], [15, '15'], [20, '20+']] };

const chips = (key, options, selected) => `<div class="chip-group" data-pref="${key}">${options.map(([v, label]) =>
  `<button type="button" class="chip" data-value="${esc(v)}" aria-pressed="${selected.includes(v)}">${esc(label)}</button>`).join('')}</div>`;

const tags = (key, values, placeholder) => `<div class="tag-input" data-tags="${key}">${values.map((v) => `<span class="tag">${esc(v)}<button type="button" aria-label="Remove ${esc(v)}">${icon('x')}</button></span>`).join('')}
  <input class="tag-field" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></div>`;

function slider(key, [min, max], value, p) {
  const ticks = TICKS[key] ? `<div class="ticks">${TICKS[key].map(([v, l]) => `<span style="--at:${(v - min) / (max - min)}">${l}</span>`).join('')}</div>` : '';
  return `<div class="range" data-range="${key}" style="--a:0;--b:${(value - min) / (max - min)}">
    <div class="range-value"><b>${esc(FORMAT[key]?.(value, p) ?? value)}</b></div>
    <div class="range-track"><i></i><input type="range" min="${min}" max="${max}" value="${value}" aria-label="${esc(key)}"></div>${ticks}</div>`;
}

function payRange(p, [min, max]) {
  return `<div class="range dual" data-range="pay" style="--a:${(p.payMin - min) / (max - min)};--b:${(p.payMax - min) / (max - min)}">
    <div class="range-value"><b>${p.payMin} to ${p.payMax} ${unit(p)}</b>
      <span class="seg-mini" role="group" aria-label="Currency">${['INR', 'USD'].map((c) => `<button type="button" data-currency="${c}" aria-pressed="${p.payCurrency === c}">${c === 'INR' ? '₹ LPA' : '$ k/yr'}</button>`).join('')}</span></div>
    <div class="range-track"><i></i><input type="range" min="${min}" max="${max}" value="${p.payMin}" data-end="payMin" aria-label="Minimum expected pay">
      <input type="range" min="${min}" max="${max}" value="${p.payMax}" data-end="payMax" aria-label="Maximum expected pay"></div>
    <div class="ticks">${[0, 25, 50, 75, 100].map((v) => `<span style="--at:${v / 100}">${v}${v === 100 ? '+' : ''}</span>`).join('')}</div></div>`;
}

const group = (title, hint, body) => `<div class="pref"><span class="pref-label">${title}${hint ? ` <small>${hint}</small>` : ''}</span>${body}</div>`;

export function preferencesHtml({ preferences: p, options: o, ranges: r }, candidate) {
  return `<div class="pref-section"><h3 class="sub">${icon('briefcase')}Role</h3>
      ${group('Categories', 'Pick as many as you like', chips('categories', o.categories, p.categories))}
      ${group('Skills', 'Press Enter to add', tags('skills', candidate.skills || [], 'Add a skill, e.g. React'))}
      ${group('Job type', '', chips('jobTypes', o.jobTypes, p.jobTypes))}
      ${group('Experience', '', slider('experienceYears', r.experienceYears, p.experienceYears, p))}</div>
    <div class="pref-section"><h3 class="sub">${icon('pin')}Where and when</h3>
      ${group('Workplace', '', chips('workplace', o.workplace, p.workplace))}
      ${group('Locations', 'Cities, or Remote', tags('locations', p.locations, 'Add a city'))}
      ${group('Availability', '', slider('noticeDays', r.noticeDays, p.noticeDays, p))}</div>
    <div class="pref-section"><h3 class="sub">${icon('chart')}Pay</h3>
      ${group('Expected pay', 'Drag both ends', payRange(p, r.payMin))}
      ${group('Current pay', 'Optional', slider('currentPay', r.currentPay, p.currentPay, p))}
      <label><input type="checkbox" data-autofill-current-pay ${p.autofillCurrentPay ? 'checked' : ''}> Include current pay in application autofill</label></div>
    <div class="pref-section"><h3 class="sub">${icon('sparkle')}Companies</h3>
      ${group('Size', '', chips('companySize', o.companySize, p.companySize))}
      ${group('Funding stage', '', chips('fundingStage', o.fundingStage, p.fundingStage))}
      ${group('Business model', '', chips('businessModel', o.businessModel, p.businessModel))}
      ${group('Customers', '', chips('customers', o.customers, p.customers))}</div>
    <div class="pref-section"><h3 class="sub">${icon('clock')}Daily rhythm</h3>
      ${group('Founders shown', 'Your daily shortlist', slider('dailyFounders', r.dailyFounders, p.dailyFounders, p))}
      ${group('Send cap', 'The agent never sends more than this', slider('dailySends', r.dailySends, p.dailySends, p))}</div>`;
}

// onChange(patch) for preferences, onSkills(list) for profile skills.
export function bindPreferences(el, data, { onChange, onSkills }) {
  const p = data.preferences;
  const r = data.ranges;
  el.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-pref] .chip');
    if (chip) {
      const key = chip.parentElement.dataset.pref;
      const set = new Set(p[key]);
      set.has(chip.dataset.value) ? set.delete(chip.dataset.value) : set.add(chip.dataset.value);
      p[key] = [...set];
      chip.setAttribute('aria-pressed', String(set.has(chip.dataset.value)));
      chip.animate?.([{ transform: 'scale(.94)' }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.34,1.4,.64,1)' });
      onChange({ [key]: p[key] });
    }
    const currency = e.target.closest('[data-currency]');
    if (currency) {
      p.payCurrency = currency.dataset.currency;
      for (const b of currency.parentElement.children) b.setAttribute('aria-pressed', String(b === currency));
      paintPay();
      onChange({ payCurrency: p.payCurrency });
    }
    const remove = e.target.closest('.tag button');
    if (remove) {
      const box = remove.closest('[data-tags]');
      const tag = remove.parentElement;
      tag.animate?.([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.8)' }], { duration: 160, fill: 'forwards' }).finished.then(() => { tag.remove(); commitTags(box); });
    }
  });

  // Tags: Enter or comma adds, Backspace on an empty field removes the last one.
  const values = (box) => [...box.querySelectorAll('.tag')].map((t) => t.textContent.trim());
  function commitTags(box) {
    const list = values(box);
    if (box.dataset.tags === 'skills') onSkills(list);
    else { p.locations = list; onChange({ locations: list }); }
  }
  el.addEventListener('keydown', (e) => {
    const field = e.target.closest('.tag-field');
    if (!field) return;
    const box = field.parentElement;
    if ((e.key === 'Enter' || e.key === ',') && field.value.trim()) {
      e.preventDefault();
      const value = field.value.trim().replace(/,$/, '').slice(0, 40);
      field.value = '';
      if (values(box).some((v) => v.toLowerCase() === value.toLowerCase())) return;
      field.insertAdjacentHTML('beforebegin', `<span class="tag pop">${esc(value)}<button type="button" aria-label="Remove ${esc(value)}">${icon('x')}</button></span>`);
      commitTags(box);
    } else if (e.key === 'Backspace' && !field.value && box.querySelector('.tag')) {
      [...box.querySelectorAll('.tag')].at(-1).remove();
      commitTags(box);
    }
  });
  el.addEventListener('click', (e) => { const box = e.target.closest('.tag-input'); if (box && !e.target.closest('button')) box.querySelector('.tag-field').focus(); });

  // Sliders.
  function paintPay() {
    const box = el.querySelector('[data-range=pay]');
    const [lo, hi] = r.payMin;
    box.style.setProperty('--a', (p.payMin - lo) / (hi - lo));
    box.style.setProperty('--b', (p.payMax - lo) / (hi - lo));
    box.querySelector('.range-value b').textContent = `${p.payMin} to ${p.payMax}${p.payMax >= 100 ? '+' : ''} ${unit(p)}`;
  }
  el.addEventListener('input', (e) => {
    if (e.target.matches('[data-autofill-current-pay]')) {
      p.autofillCurrentPay = e.target.checked;
      onChange({ autofillCurrentPay: p.autofillCurrentPay });
      return;
    }
    const input = e.target.closest('.range input');
    if (!input) return;
    const box = input.closest('[data-range]');
    const key = box.dataset.range;
    const value = Number(input.value);
    if (key === 'pay') {
      const end = input.dataset.end;
      // The two handles cannot cross; the dragged one stops at the other.
      if (end === 'payMin') p.payMin = Math.min(value, p.payMax);
      else p.payMax = Math.max(value, p.payMin);
      input.value = p[end];
      paintPay();
      onChange({ payMin: p.payMin, payMax: p.payMax });
      return;
    }
    const [lo, hi] = r[key];
    p[key] = value;
    box.style.setProperty('--b', (value - lo) / (hi - lo));
    box.querySelector('.range-value b').textContent = FORMAT[key]?.(value, p) ?? value;
    onChange({ [key]: value });
  });
}
