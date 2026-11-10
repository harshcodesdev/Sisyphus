import { q, J, nowIso } from '../core/db.js';
import { canonicalUrl, sha1 } from '../core/text.js';

export function saveJobs(source, items) {
  let fresh = 0;
  const seenAt = nowIso();
  for (const item of items) {
    if (!/^https?:\/\//i.test(item.url)) continue;
    const hash = sha1(canonicalUrl(item.url));
    const previous = q.get('SELECT id FROM jobs WHERE url_hash=?', hash);
    const details = item.meta?.job || {
      type: item.meta?.hiringThread ? 'community-hiring-post' : 'job-source-post',
    };
    q.run(
      `INSERT INTO jobs(url_hash,url,title,employer,location,description,details,source_id,published_at,first_seen_at,last_seen_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(url_hash) DO UPDATE SET url=excluded.url,title=excluded.title,
      employer=COALESCE(excluded.employer,jobs.employer),location=excluded.location,description=excluded.description,
      details=excluded.details,published_at=COALESCE(jobs.published_at,excluded.published_at),last_seen_at=excluded.last_seen_at`,
      hash,
      item.url,
      item.title,
      details.company || null,
      details.location || null,
      item.summary || '',
      JSON.stringify(details),
      source.id,
      item.published_at || null,
      item.fetched_at || seenAt,
      seenAt
    );
    if (!previous) fresh++;
  }
  return fresh;
}

export function migrateJobs() {
  for (const row of q.all(
    `SELECT r.* FROM raw_items r LEFT JOIN sources s ON s.id=r.source_id
    WHERE s.scope='jobs' OR r.meta LIKE '%"job"%'`
  )) {
    const meta = J(row.meta, {});
    saveJobs({ id: row.source_id }, [{ ...row, meta }]);
  }
}
