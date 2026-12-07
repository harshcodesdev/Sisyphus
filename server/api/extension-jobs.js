import { q, tx } from '../core/db.js';
import { canonicalUrl, sha1 } from '../core/text.js';
import { readBoard, savePastedJob, saveJob, moveCard } from '../outreach/board.js';

export function trackExtensionJob(job, applied) {
  const raw = String(job?.url || '').slice(0, 4096);
  let url;
  try { url = new URL(raw); } catch { throw new Error('Enter a valid job page URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter a public job page URL');
  const canonical = canonicalUrl(url.href);
  return tx(() => {
    const existing = readBoard('jobs').cards.find((card) => card.url && canonicalUrl(card.url) === canonical);
    const scraped = !existing && q.get('SELECT id FROM jobs WHERE url_hash=? OR url IN (?,?) LIMIT 1', sha1(canonical), canonical, url.href);
    const id = existing?.id ?? scraped?.id;
    let card = existing;
    if (!card && id) {
      saveJob(id);
      card = readBoard('jobs').cards.find((item) => item.id === id);
    }
    card ||= savePastedJob({ title: job.title, employer: job.employer, location: job.location, url: canonical });
    if (applied && card.stage === 'Saved') {
      moveCard('jobs', card.id, { stage: 'Applied' });
      card = { ...card, stage: 'Applied' };
    }
    return card;
  });
}
