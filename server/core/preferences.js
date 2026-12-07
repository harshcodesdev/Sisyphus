// What the candidate is looking for, beyond who they are: categories, job type, notice period,
// workplace, pay, and the kind of company. One schema serves the Profile page and the agent's
// tools, so both are validated the same way. Stored as one setting, separate from the profile.
import { createHash } from 'node:crypto';
import { getSetting, setSetting } from './db.js';

// value → label. The values are what the agent and the matcher use.
export const OPTIONS = {
  categories: [['software & ai', 'Software & AI'], ['product', 'Product'], ['design', 'Design'], ['data', 'Data'],
    ['growth', 'Growth & marketing'], ['sales', 'Sales & BD'], ['operations', 'Operations']],
  jobTypes: [['full-time', 'Full-time'], ['internship', 'Internship'], ['contract', 'Contract'], ['part-time', 'Part-time']],
  workplace: [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['onsite', 'In office']],
  companySize: [['startup', 'Startup, under 50'], ['small', 'Small, 50 to 200'], ['mid', 'Mid-size, 200 to 1,000'], ['large', 'Large, 1,000+']],
  fundingStage: [['early', 'Early stage'], ['growth', 'Growth'], ['late', 'Late stage'], ['other', 'Bootstrapped or other']],
  businessModel: [['product', 'Product'], ['service', 'Service'], ['staffing', 'Staffing'], ['marketplace', 'Marketplace'], ['hybrid', 'Hybrid']],
  customers: [['b2b', 'B2B'], ['b2c', 'B2C'], ['both', 'Both']],
};

// Numbers: [min, max, default].
export const RANGES = {
  noticeDays: [0, 90, 0],
  experienceYears: [0, 20, 1],
  payMin: [0, 100, 8],
  payMax: [0, 100, 20],
  currentPay: [0, 100, 0],
  dailyFounders: [1, 30, 8],
  dailySends: [0, 50, 10],
};

export const DEFAULT_PREFERENCES = {
  categories: ['software & ai'], jobTypes: ['full-time'], workplace: ['remote', 'hybrid'], locations: ['Bengaluru', 'Remote'],
  companySize: ['startup', 'small'], fundingStage: ['early', 'growth'], businessModel: ['product'], customers: ['b2b', 'b2c'],
  ...Object.fromEntries(Object.entries(RANGES).map(([k, [, , d]]) => [k, d])),
  payCurrency: 'INR', autofillCurrentPay: false,
};

const clamp = (n, [min, max, fallback]) => (Number.isFinite(Number(n)) ? Math.min(max, Math.max(min, Math.round(Number(n)))) : fallback);
const pickList = (value, key) => {
  const allowed = new Set(OPTIONS[key].map(([v]) => v));
  const list = (Array.isArray(value) ? value : [value]).map((v) => String(v || '').trim().toLowerCase()).filter((v) => allowed.has(v));
  return [...new Set(list)];
};

export function getPreferences() {
  return normalize({ ...DEFAULT_PREFERENCES, ...getSetting('preferences', {}) });
}

function normalize(p) {
  const out = { ...p };
  for (const key of Object.keys(OPTIONS)) out[key] = pickList(p[key], key);
  for (const [key, range] of Object.entries(RANGES)) out[key] = clamp(p[key], range);
  if (out.payMin > out.payMax) [out.payMin, out.payMax] = [out.payMax, out.payMin];
  out.locations = [...new Set((Array.isArray(p.locations) ? p.locations : String(p.locations || '').split(','))
    .map((s) => String(s).trim().slice(0, 60)).filter(Boolean))].slice(0, 10);
  out.payCurrency = ['INR', 'USD'].includes(p.payCurrency) ? p.payCurrency : 'INR';
  out.autofillCurrentPay = p.autofillCurrentPay === true;
  return out;
}

// Applies a partial update. Unknown keys and invalid values are dropped, never stored.
// Returns the saved preferences and a list of what actually changed.
export function updatePreferences(patch = {}) {
  const before = getPreferences();
  const allowed = new Set([...Object.keys(OPTIONS), ...Object.keys(RANGES), 'locations', 'payCurrency', 'autofillCurrentPay']);
  const merged = { ...before };
  for (const [key, value] of Object.entries(patch || {})) if (allowed.has(key)) merged[key] = value;
  const after = normalize(merged);
  const changes = [];
  for (const key of allowed) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes.push({ key, label: LABELS[key] || key, from: show(key, before[key]), to: show(key, after[key]) });
  }
  const confirmed = Array.isArray(before.screeningFields) ? before.screeningFields : [];
  const screeningFields = [...new Set([...confirmed, ...['noticeDays', 'payMin', 'payMax'].filter((key) =>
    typeof patch?.[key] === 'number' && Number.isFinite(patch[key]))])];
  if (changes.length || screeningFields.length !== confirmed.length) setSetting('preferences', { ...after, screeningFields });
  return { preferences: after, changes };
}

export const LABELS = {
  categories: 'Categories', jobTypes: 'Job type', workplace: 'Workplace', companySize: 'Company size', fundingStage: 'Funding stage',
  businessModel: 'Business model', customers: 'Customers', locations: 'Locations', noticeDays: 'Notice period',
  experienceYears: 'Experience', payMin: 'Expected pay, minimum', payMax: 'Expected pay, maximum', currentPay: 'Current pay',
  autofillCurrentPay: 'Include current pay in autofill',
  dailyFounders: 'Founders per day', dailySends: 'Emails per day', payCurrency: 'Pay currency',
};

// A readable value, for change lists and the agent's context.
export function show(key, value) {
  if (OPTIONS[key]) return value.length ? value.map((v) => OPTIONS[key].find(([x]) => x === v)?.[1] || v).join(', ') : 'Any';
  if (key === 'noticeDays') return value ? `${value} days` : 'Can join immediately';
  if (key === 'experienceYears') return `${value} year${value === 1 ? '' : 's'}`;
  if (/pay/i.test(key) && key !== 'payCurrency') return value ? `${value} ${getSetting('preferences', {}).payCurrency === 'USD' ? 'k USD' : 'LPA'}` : 'Not set';
  if (key === 'locations') return value.join(', ') || 'Anywhere';
  return String(value);
}

// Compact text for model prompts.
export function preferencesSummary(p = getPreferences()) {
  const unit = p.payCurrency === 'USD' ? 'k USD a year' : 'LPA';
  return {
    categories: show('categories', p.categories), jobTypes: show('jobTypes', p.jobTypes), workplace: show('workplace', p.workplace),
    locations: show('locations', p.locations), availability: show('noticeDays', p.noticeDays), experience: show('experienceYears', p.experienceYears),
    expectedPay: `${p.payMin} to ${p.payMax} ${unit}`, companySize: show('companySize', p.companySize), fundingStage: show('fundingStage', p.fundingStage),
    businessModel: show('businessModel', p.businessModel), customers: show('customers', p.customers),
    foundersPerDay: p.dailyFounders, emailsPerDay: p.dailySends,
  };
}

// Changes to what matters for matching make the saved shortlist stale.
export function preferencesKey(p = getPreferences()) {
  const { dailySends, currentPay, payCurrency, autofillCurrentPay, screeningFields, ...rest } = p;
  return createHash('sha1').update(JSON.stringify(rest)).digest('hex').slice(0, 12);
}

// Whether a company's known facts fit the size and stage the candidate chose. Unknown facts pass.
export function companyFits(evidence = {}, p = getPreferences()) {
  const team = Number(evidence.teamSize) || 0;
  if (team && p.companySize.length) {
    const size = team < 50 ? 'startup' : team < 200 ? 'small' : team < 1000 ? 'mid' : 'large';
    if (!p.companySize.includes(size)) return false;
  }
  const stage = String(evidence.stage || '');
  if (stage && p.fundingStage.length) {
    const bucket = /pre.?seed|seed|angel|series a\b/i.test(stage) ? 'early' : /series [bc]\b|growth/i.test(stage) ? 'growth'
      : /series [d-z]|late|pre.?ipo/i.test(stage) ? 'late' : /bootstrap/i.test(stage) ? 'other' : null;
    if (bucket && !p.fundingStage.includes(bucket)) return false;
  }
  return true;
}
