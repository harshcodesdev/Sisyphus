import { q, J, userCompany } from '../core/db.js';
import { logoUrl } from '../discovery/logos.js';

let active = 0;
export const activeRequests = () => active;

// Route errors become { error } JSON with a readable message.
export const wrap = (fn) => async (req, res) => {
  active++;
  try { await fn(req, res); }
  catch (error) { if (!res.headersSent) res.status(error.status || 400).json({ error: error.message }); }
  finally { active--; }
};

export const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

export function companyCard(row) {
  if (!row) return null;
  const evidence = J(row.startup_evidence, {});
  return {
    id: row.id, name: row.name, domain: row.domain, website: row.website, logo: logoUrl(row.domain),
    description: row.description, sector: row.sector, city: row.city, stage: evidence.stage || null,
    teamSize: evidence.teamSize || null, qualification: row.startup_status, outreachStatus: userCompany(row.id).outreach_status,
  };
}

export const contactView = (c) => c && ({
  id: c.id, name: c.name, role: c.role, email: c.email, emailStatus: c.email_status, emailSource: c.email_source,
  linkedin: c.linkedin, source: c.source, sourceUrl: c.source_url, doNotContact: Boolean(c.do_not_contact),
});

export const companyById = (id) => q.get('SELECT * FROM companies WHERE id=?', id);
