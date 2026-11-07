import { clip } from '../../core/text.js';

// Shared collector output. Company facts stay in meta.entity and vacancy fields in meta.job.
export function listing(title, url, published_at, description, details) {
  return { title, url, published_at, summary: clip(description, 12000), meta: { job: details } };
}
