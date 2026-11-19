// Uploaded PDFs (a resume, or LinkedIn's "Save to PDF" export). They are attached to the
// consolidation step, so their contents never need a separate model call.
import { createHash, randomUUID } from 'node:crypto';
import { getSetting, setSetting } from '../core/db.js';

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 2;

export function listDocuments() {
  return getSetting('profile_documents', []);
}

export function documentSummaries() {
  return listDocuments().map(({ id, name, size, kind, addedAt }) => ({ id, name, size, kind, addedAt }));
}

export function addDocument({ name, data, kind }) {
  if (typeof data !== 'string' || !data) throw new Error('Choose a PDF file.');
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length > MAX_BYTES) throw new Error('PDFs must be 4 MB or smaller.');
  if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('That file is not a PDF.');
  const sha = createHash('sha1').update(bytes).digest('hex');
  const docs = listDocuments().filter((d) => d.sha !== sha);
  const doc = {
    id: randomUUID().slice(0, 8), sha, size: bytes.length, addedAt: new Date().toISOString(),
    kind: kind === 'linkedin' ? 'linkedin' : 'resume',
    name: String(name || 'document.pdf').replace(/[^\w .()-]/g, '').slice(0, 80) || 'document.pdf',
    data: bytes.toString('base64'),
  };
  setSetting('profile_documents', [doc, ...docs].slice(0, MAX_FILES));
  return documentSummaries();
}

export function removeDocument(id) {
  setSetting('profile_documents', listDocuments().filter((d) => d.id !== id));
  return documentSummaries();
}
