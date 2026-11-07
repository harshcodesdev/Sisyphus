import { load } from 'cheerio';
import { fetchJson, fetchText } from '../../core/http.js';
import { toIso } from '../../core/text.js';
import { listing } from './listing.js';
import { ATS_HOSTS, fetchAtsJobs } from './ats.js';

const region = /\b(?:bengaluru|bangalore|karnataka)\b/i;
const providers = {
  ...ATS_HOSTS,
  smartrecruiters: 'api.smartrecruiters.com',
  workable: 'apply.workable.com',
  google: 'www.google.com',
  phonepe: 'www.phonepe.com',
  amazon: 'www.amazon.jobs',
};

export function boardHost({ provider, boardUrl }) {
  return provider === 'workday' ? new URL(boardUrl).host : providers[provider];
}

function rows(data, key) {
  const items = key ? data?.[key] : data;
  if (!Array.isArray(items)) throw new Error('Job board returned an unexpected listings format');
  return items;
}

function role(title, url, location, posted, employment, description) {
  return listing(title, url, toIso(posted), description, {
    location, employment, approximate: typeof posted === 'string' && /^\d{4}-\d\d-\d\d$/.test(posted),
  });
}

// Retain the matching location when a listing's primary office is in another country.
const locations = values => [...new Set(values.filter(Boolean))].join(' · ');

const boards = {
  ...Object.fromEntries(Object.keys(ATS_HOSTS).map(provider => [
    provider, (base, slug, params) => fetchAtsJobs(provider, decodeURIComponent(slug), params.company),
  ])),
  async smartrecruiters(base, slug) {
    const data = await fetchJson(base + '/v1/companies/' + slug + '/postings?limit=100');
    return rows(data, 'content').filter(j => j.id).map(j => role(j.name,
      'https://jobs.smartrecruiters.com/' + slug + '/' + encodeURIComponent(j.id),
      locations([j.location?.city, j.location?.region, j.location?.country]), j.releasedDate, j.typeOfEmployment?.label));
  },
  async workable(base, slug) {
    const data = await fetchJson(base + '/api/v1/widget/accounts/' + slug);
    return rows(data, 'jobs').map(j => role(j.title, j.url,
      locations([j.city, j.state, j.country]), j.published_on, j.employment_type));
  },
  async workday(base, site, { boardUrl }) {
    const tenant = new URL(boardUrl).hostname.split('.')[0];
    const url = base + '/wday/cxs/' + tenant + '/' + site + '/jobs';
    const matches = [];
    for (const searchText of ['Bangalore', 'Bengaluru']) {
      const data = await fetchJson(url, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText }) });
      for (const j of rows(data, 'jobPostings')) {
        if (!region.test(j.locationsText) || !j.externalPath?.startsWith('/job/')) continue;
        const days = /^Posted (\d+)\+? Days? Ago$/i.exec(j.postedOn)?.[1];
        const age = /^Posted Today$/i.test(j.postedOn) ? 0 : /^Posted Yesterday$/i.test(j.postedOn) ? 1 : days;
        // Workday's relative labels have only day precision.
        const posted = age == null ? null : new Date(Date.now() - Number(age) * 86400000).toISOString().slice(0, 10);
        matches.push(role(j.title, base + '/en-US/' + site + j.externalPath, j.locationsText, posted));
      }
    }
    return matches;
  },
  async phonepe(base) {
    const data = await fetchJson(base + '/apollo/job-postings/latest.json');
    return rows(data, 'results').filter(j => j.status === 'PUBLIC')
      .map(j => role(j.title, j.applyUrl, j.location, null, j.type));
  },
  async amazon(base) {
    const data = await fetchJson(base + '/en/search.json?loc_query=Bengaluru%2C%20India&result_limit=20&sort=recent&country=IND');
    return rows(data, 'jobs').filter(j => j.job_path?.startsWith('/')).map(j => role(j.title, base + j.job_path,
      locations([j.normalized_location, j.location]), j.posted_date, j.job_schedule_type));
  },
  async google(base, slug, { boardUrl }) {
    const search = new URL(boardUrl);
    const matches = [];
    for (let page = 1; page <= 3; page++) {
      search.searchParams.set('page', page);
      const { text } = await fetchText(search.href, { accept: 'text/html' });
      const $ = load(text);
      const links = $('a[aria-label^="Learn more about "][href*="jobs/results/"]');
      if (!links.length) {
        if (/no (?:matching )?(?:jobs|results)|did not match any jobs/i.test($('main').text())) break;
        throw new Error('Google Careers listings missing from page');
      }
      for (const link of links) {
        const title = $(link).attr('aria-label').slice('Learn more about '.length);
        const target = new URL($(link).attr('href'), base + '/about/careers/applications/');
        if (!/\/jobs\/results\/\d/.test(target.pathname) || target.origin !== base) continue;
        // Search parameters describe the results page, not the vacancy.
        matches.push(role(title, target.origin + target.pathname, 'Bengaluru, Karnataka, India'));
      }
      if (!$('a[href*="page=' + (page + 1) + '"]').length) break;
    }
    return matches;
  },
};

export async function fetchBengaluruBoard(params) {
  const { provider, company, boardUrl } = params;
  if (!Object.hasOwn(boards, provider)) throw new Error('Unsupported Bengaluru board: ' + provider);
  const slug = new URL(boardUrl).pathname.split('/').filter(Boolean).pop();
  const items = await boards[provider]('https://' + boardHost(params), slug, params);
  const seen = new Set();
  const local = [];
  for (const item of items) {
    if (!region.test(item.meta.job.location) || !item.title?.trim() || !/^https?:\/\//i.test(item.url) || seen.has(item.url)) continue;
    seen.add(item.url);
    item.meta.job.company = company;
    local.push(item);
  }
  return local;
}
