import { q } from '../core/db.js';
import { splitHeadline } from './headline.js';
import { jobEmployerDirectory, RECENT_JOB_DAYS } from './company-jobs.js';

// Match whole words, with a prefix on the last word so search works while typing.
// Keep + and # so searches such as C++ and C# stay distinct.
export function jobSearchWords(value) {
  return String(value || '').toLowerCase().match(/[\p{L}\p{N}+#]+/gu) || [];
}

export function matchesJobSearch(job, words) {
  if (!words.length) return true;
  return [job.title, job.employer, job.company, job.location, job.description].some((field) => {
    const tokens = jobSearchWords(field);
    return tokens.some((_, i) => words.every((word, j) => {
      const token = tokens[i + j];
      if (j === words.length - 1 && !/[+#]/.test(word)) return token?.startsWith(word);
      return token === word;
    }));
  });
}


export function searchJobRows({ days = RECENT_JOB_DAYS, query, companyId, limit = 3000 } = {}) {
  const words = jobSearchWords(typeof query === 'string' ? query.slice(0, 160) : '');
  const { companies, resolveJob } = jobEmployerDirectory();
  // A canonical company name can match even when no raw field contains the query.
  const prefilter = words.length && /^[a-z0-9+#]+$/.test(words[0]) &&
    !companies.some((company) => matchesJobSearch({ company: company.name }, words));
  const parameters = [`-${days} days`];
  if (prefilter) parameters.push(words[0]);
  const rows = q.all(`SELECT j.*,t.stage,s.name source FROM jobs j LEFT JOIN job_tracking t ON t.job_id=j.id AND t.user_id=me()
    LEFT JOIN sources s ON s.id=j.source_id
    WHERE julianday(coalesce(j.published_at,j.first_seen_at)) >= julianday('now',?)
      ${prefilter ? "AND instr(lower(j.title || ' ' || coalesce(j.employer,'') || ' ' || coalesce(j.location,'') || ' ' || coalesce(j.description,'')), ?) > 0" : ''}
    ORDER BY julianday(coalesce(j.published_at,j.first_seen_at)) DESC, j.id ASC
    ${words.length || companyId ? '' : 'LIMIT ?'}`, ...parameters, ...(words.length || companyId ? [] : [limit]));
  const results = [];
  for (const row of rows) {
    const headline = splitHeadline(row.title);
    const employer = row.employer || headline.company || null;
    const company = resolveJob({ ...row, employer });
    if (companyId && company?.id !== companyId) continue;
    if (!matchesJobSearch({ ...row, employer, company: company?.name }, words)) continue;
    results.push({ ...row, company, employer, headline });
    if (results.length >= limit) break;
  }
  return results;
}
