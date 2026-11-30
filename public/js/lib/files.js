// PDF uploads travel as base64 JSON. Only real PDFs up to 4 MB are accepted (the server checks too).
import { post } from './api.js';

export function readPdf(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('Choose a PDF file.'));
    if (file.type && file.type !== 'application/pdf') return reject(new Error('That file is not a PDF.'));
    if (file.size > 4 * 1024 * 1024) return reject(new Error('PDFs must be 4 MB or smaller.'));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

export async function uploadPdf(file, kind = 'resume') {
  return post('/profile/documents', { name: file.name, data: await readPdf(file), kind });
}
