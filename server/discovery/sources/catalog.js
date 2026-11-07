import bengaluruBoards from './bengaluru-boards.json' with { type: 'json' };

// Seed catalogue for Seed funding, fresh hiring posts, YC startups, and builder feeds.
const newsExtraction = process.env.AGENT_EXTRACT_NEWS === '1';
// Retired sources are removed on startup. They were noisy, duplicated better sources or read pages behind sign-in walls.
export const RETIRED_SOURCES = ['rd-india-early-career', 'gn-india-early-career', 'rd-bangalorejob', 'reader-linkedin', 'reader-indeed', 'reader-naukri',
  'inc42-buzz', 'yourstory', 'et-startups', 'mint-companies', 'techcrunch-india', 'techinasia', 'gn-series-a', 'gn-hiring-posts', 'gn-ai-startups',
  'gn-saas-funding', 'gn-dev-hiring', 'hn-who-hiring', 'hn-india', 'hn-bangalore', 'rd-devs-india', 'rd-indianstartups', 'rd-startupindia',
  'rd-remote-jobs', 'x-hiring-india','rd-fira', 'rd-saas-india', 'rbi-press', 'rbi-notifications', 'gn-competitors', 'gn-xb-payments', 'gn-export-policy', 'gn-payglocal',
  'yc-india', 'yc-jobs-india'];

const fast = { cadence_min: 10, min_cadence: 5, max_cadence: 20 };
// Keep existing source IDs, user settings and India-wide/remote coverage on overlapping boards.
const ashbySources = [['sarvam', 'Sarvam'], ['Meraki-Labs', 'Meraki Labs'], ['certa', 'Certa'], ['composio', 'Composio']].map(([board, company]) => {
  const mapped = bengaluruBoards.find(p => p.provider === 'ashby' && p.boardUrl.toLowerCase() === 'https://jobs.ashbyhq.com/' + board.toLowerCase());
  return { ...fast, id: 'ashby-' + board.toLowerCase(), name: company + ' careers', kind: 'ashby', params: { ...mapped, board, company } };
});
const mapSources = bengaluruBoards.filter(p => !ashbySources.some(s => s.params.domain === p.domain)).map(params => ({
  id: 'blr-' + params.domain, name: params.company + ' · Bengaluru', kind: 'bengaluru', params,
  cadence_min: 30, min_cadence: 15, max_cadence: 120, enabled: params.stage !== 'Public',
}));
export const SEED_SOURCES = [
  // Companies: who exists and what they build.
  { id: 'startup-directory', name: 'Bengaluru startup directory', kind: 'startupdirectory', group: 'companies', params: {}, cadence_min: 1440 },
  { id: 'yc-companies', name: 'Y Combinator · all companies', kind: 'yc', group: 'companies', params: { minYear: 2022 }, cadence_min: 720, min_cadence: 360, max_cadence: 1440 },
  // Funding news needs company extraction (AGENT_EXTRACT_NEWS=1 with a Groq or Gemini key). Off otherwise.
  ...[
    ['inc42', 'Inc42 funding news', 'https://inc42.com/feed/'],
    ['entrackr', 'Entrackr funding news', 'https://entrackr.com/rss'],
  ].map(([id, name, url]) => ({ id, name, kind: 'rss', group: 'companies', params: { url }, cadence_min: 60, enabled: newsExtraction })),
  { id: 'gn-seed-funding', name: 'Seed and Series A rounds · India', kind: 'gnews', group: 'companies', cadence_min: 90, enabled: newsExtraction,
    params: { query: '("seed round" OR "pre-seed" OR "Series A") India startup raises when:7d' } },

  // Hiring feeds: openings posted across many startups.
  { ...fast, cadence_min: 30, id: 'yc-jobs', name: 'YC startup jobs · worldwide', kind: 'ycjobs', group: 'feeds', params: {} },
  { ...fast, cadence_min: 60, id: 'hn-hiring-comments', name: 'Hacker News · Who is hiring', kind: 'hnhiring', group: 'feeds', params: {} },
  { id: 'indexed-jobs-india', name: 'Google Jobs (needs SERPAPI_API_KEY)', kind: 'indexedjobs', group: 'feeds', enabled: false,
    cadence_min: 120, min_cadence: 60, max_cadence: 240,
    params: { assumeIndia: true, query: 'startup software engineer OR AI engineer OR full stack India since yesterday' } },

  // Career boards: each startup's own applicant tracking system. The most reliable openings.
  ...ashbySources.map((s) => ({ ...s, group: 'boards' })),
  ...mapSources.map((s) => ({ ...s, group: 'boards' })),
];

// Source purpose determines its destination.
for (const source of SEED_SOURCES) source.scope = source.group === 'companies' ? 'companies' : 'jobs';
