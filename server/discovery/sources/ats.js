import { fetchJson } from '../../core/http.js';
import { stripHtml, toIso } from '../../core/text.js';
import { listing } from './listing.js';

export const ATS_HOSTS = {
  greenhouse: 'boards-api.greenhouse.io',
  lever: 'api.lever.co',
  ashby: 'api.ashbyhq.com',
};

export async function fetchAtsJobs(provider, board, company) {
  if (!Object.hasOwn(ATS_HOSTS, provider)) throw new Error('Unsupported ATS provider: ' + provider);
  const slug = encodeURIComponent(board);
  const base = 'https://' + ATS_HOSTS[provider];
  const paths = {
    greenhouse: '/v1/boards/' + slug + '/jobs',
    lever: '/v0/postings/' + slug + '?mode=json',
    ashby: '/posting-api/job-board/' + slug,
  };
  const data = await fetchJson(base + paths[provider], { timeoutMs: 45000, maxBytes: 32_000_000 });
  const jobs = provider === 'lever' ? data : data?.jobs;
  if (!Array.isArray(jobs)) throw new Error('Job board returned an unexpected listings format');
  return jobs.filter(j => j.isListed !== false).map(j => {
    if (provider === 'greenhouse') {
      return listing(j.title, j.absolute_url, toIso(j.first_published), stripHtml(j.content || ''),
        { company, location: [j.location?.name, ...(j.offices || []).map(o => o.name)].filter(Boolean).join(' · ') });
    }
    if (provider === 'lever') {
      return listing(j.text, j.hostedUrl, toIso(j.createdAt), j.descriptionPlain || stripHtml(j.description || ''),
        { company, employment: j.categories?.commitment,
          location: [...new Set([j.categories?.location, ...(j.categories?.allLocations || [])].filter(Boolean))].join(' · ') });
    }
    return listing(j.title, j.jobUrl, toIso(j.publishedAt), j.descriptionPlain || stripHtml(j.descriptionHtml || ''),
      { company, employment: j.employmentType,
        location: [j.location, j.address?.postalAddress?.addressCountry, ...(j.secondaryLocations || []).map(l => l.location)].filter(Boolean).join(' · ') });
  });
}
