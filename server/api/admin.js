// Admin only: the whole startups table, searchable, filterable and exportable as CSV.
// Access is limited to the emails in ADMIN_EMAILS, checked on the server for every request;
// hiding the button in the UI is only a convenience.
import express from 'express';
import { q, J } from '../core/db.js';
import { logoUrl } from '../discovery/logos.js';
import { isAdmin } from '../auth/roles.js';
import { wrap } from './http.js';

export { isAdmin };

const SORTS = {
  newest: 'c.first_seen_at DESC',
  name: 'c.norm_name ASC',
  score: 'c.score DESC, c.first_seen_at DESC',
  active: 'COALESCE(c.last_event_at, c.first_seen_at) DESC',
};

function query({ search = '', status = '', sort = 'newest' }) {
  const where = [];
  const args = [];
  if (search.trim()) {
    const like = `%${search.trim().toLowerCase()}%`;
    where.push('(c.norm_name LIKE ? OR LOWER(COALESCE(c.domain,\'\')) LIKE ? OR LOWER(COALESCE(c.city,\'\')) LIKE ? OR LOWER(COALESCE(c.sector,\'\')) LIKE ?)');
    args.push(like, like, like, like);
  }
  if (status === 'unchecked') where.push('c.startup_status IS NULL');
  else if (status) { where.push('c.startup_status = ?'); args.push(status); }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', args, order: SORTS[sort] || SORTS.newest };
}

const row = (c) => {
  const evidence = J(c.startup_evidence, {});
  return {
    id: c.id, name: c.name, domain: c.domain, website: c.website, logo: logoUrl(c.domain),
    city: c.city, sector: c.sector, description: c.description, stage: evidence.stage || null,
    status: c.startup_status || 'unchecked', reason: c.startup_reason || null,
    score: c.score, sources: c.sources ? c.sources.split(',') : [], contacts: c.contacts,
    firstSeen: c.first_seen_at, lastEvent: c.last_event_at,
  };
};

const SELECT = `SELECT c.*,
  (SELECT GROUP_CONCAT(DISTINCT e.source_id) FROM events e WHERE e.company_id = c.id) AS sources,
  (SELECT COUNT(*) FROM contacts k WHERE k.company_id = c.id AND k.owner_id IS NULL) AS contacts
  FROM companies c`;

export const admin = express.Router();
admin.use('/admin', (req, res, next) => (isAdmin(req.account) ? next() : res.status(403).json({ error: 'Admins only.' })));

admin.get('/admin/startups', wrap((req, res) => {
  const { sql, args, order } = query(req.query);
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const offset = Math.max(0, Number(req.query.offset) || 0);
  const total = q.get(`SELECT COUNT(*) AS n FROM companies c ${sql}`, ...args).n;
  const statuses = q.all("SELECT COALESCE(startup_status,'unchecked') AS status, COUNT(*) AS n FROM companies GROUP BY 1 ORDER BY 2 DESC");
  const rows = q.all(`${SELECT} ${sql} ORDER BY ${order} LIMIT ? OFFSET ?`, ...args, limit, offset).map(row);
  res.json({ total, statuses, rows, offset, limit });
}));

const csvCell = (v) => {
  const s = Array.isArray(v) ? v.join(' ') : String(v ?? '');
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

admin.get('/admin/startups.csv', wrap((req, res) => {
  const { sql, args, order } = query(req.query);
  const cols = ['id', 'name', 'domain', 'website', 'city', 'sector', 'stage', 'status', 'reason', 'score', 'contacts', 'sources', 'firstSeen', 'lastEvent'];
  const lines = [cols.join(',')];
  for (const c of q.all(`${SELECT} ${sql} ORDER BY ${order}`, ...args).map(row)) lines.push(cols.map((k) => csvCell(c[k])).join(','));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="sisyphus-startups.csv"' });
  res.send(lines.join('\n'));
}));
