// Turns a founder's name and company domain into an email address, most reliable source first:
//   1. an address a page publishes (found by the founder lookup, kept as is);
//   2. the company's own pattern, learned from any known address at the same domain;
//   3. Hunter's email finder, when HUNTER_API_KEY is set;
//   4. a mailbox check against the company's mail server, when EMAIL_VERIFY=smtp: MX lookup, then
//      SMTP RCPT for each likely pattern. Nothing is ever sent. A random address is tried first, so
//      domains that accept every address ("accept-all") are recognised and not trusted;
//   5. otherwise first@domain, marked as a guess.
// Every result keeps its status (public, verified, pattern, risky, guessed) so the UI can say how sure it is.
import net from 'node:net';
import dns from 'node:dns/promises';
import { randomBytes } from 'node:crypto';
import { q, nowIso } from '../core/db.js';

const ascii = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

// Splits "Priya S. Raman" into first "priya" and last "raman". Initials and suffixes are dropped.
export function nameParts(name) {
  const parts = String(name || '').replace(/\(.*?\)/g, ' ').split(/\s+/).map(ascii)
    .filter((p) => p.length > 1 && !['jr', 'sr', 'ii', 'iii', 'dr', 'mr', 'ms', 'mrs'].includes(p));
  return { first: parts[0] || '', last: parts.length > 1 ? parts.at(-1) : '' };
}

// The usual patterns, most common at small startups first.
export const PATTERNS = {
  first: ({ first }) => first,
  'first.last': ({ first, last }) => last && `${first}.${last}`,
  firstlast: ({ first, last }) => last && `${first}${last}`,
  flast: ({ first, last }) => last && `${first[0]}${last}`,
  'f.last': ({ first, last }) => last && `${first[0]}.${last}`,
  'first.l': ({ first, last }) => last && `${first}.${last[0]}`,
  firstl: ({ first, last }) => last && `${first}${last[0]}`,
  first_last: ({ first, last }) => last && `${first}_${last}`,
  'first-last': ({ first, last }) => last && `${first}-${last}`,
  last: ({ last }) => last,
};

export function candidates(name, domain) {
  const parts = nameParts(name);
  if (!parts.first || !domain) return [];
  const seen = new Set();
  return Object.entries(PATTERNS).map(([pattern, make]) => ({ pattern, local: make(parts) }))
    .filter((c) => c.local && !seen.has(c.local) && seen.add(c.local))
    .map((c) => ({ pattern: c.pattern, email: `${c.local}@${domain}` }));
}

// Which pattern a known address follows for its owner's name, if any.
export function patternOf(email, name) {
  const [local] = String(email || '').toLowerCase().split('@');
  const parts = nameParts(name);
  if (!parts.first) return null;
  return Object.entries(PATTERNS).find(([, make]) => make(parts) === local)?.[0] || null;
}

export function applyPattern(pattern, name, domain) {
  const local = PATTERNS[pattern]?.(nameParts(name));
  return local && domain ? `${local}@${domain}` : null;
}

// ---- Hunter (optional) ----
async function hunter(name, domain) {
  const key = process.env.HUNTER_API_KEY?.trim();
  const { first, last } = nameParts(name);
  if (!key || !first || !last) return null;
  const url = 'https://api.hunter.io/v2/email-finder?' + new URLSearchParams({ domain, first_name: first, last_name: last, api_key: key });
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) return null;
  const data = (await response.json())?.data;
  if (!data?.email) return null;
  const status = data.verification?.status;
  return { email: data.email.toLowerCase(), status: status === 'valid' ? 'verified' : status === 'accept_all' ? 'risky' : 'pattern', source: 'hunter' };
}

// ---- Mailbox check over SMTP (opt-in) ----
// One SMTP conversation: EHLO, MAIL FROM, then RCPT TO for each address. Returns the reply code per
// address. QUIT ends it before any DATA, so no message can be sent.
export function smtpProbe(host, addresses, { port = 25, timeoutMs = 9000, from = process.env.EMAIL_VERIFY_FROM || 'verify@example.com', helo = 'localhost' } = {}) {
  return new Promise((resolve) => {
    const codes = {};
    const socket = net.connect({ host, port });
    const queue = [`EHLO ${helo}`, `MAIL FROM:<${from}>`, ...addresses.map((a) => `RCPT TO:<${a}>`), 'QUIT'];
    let sent = -1;
    let buffer = '';
    const done = () => { socket.destroy(); resolve(codes); };
    socket.setTimeout(timeoutMs, done);
    socket.on('error', done);
    socket.on('close', done);
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      // A reply ends with a line "NNN text"; "NNN-text" lines continue it.
      while (/^\d{3} .*\r?\n/m.test(buffer)) {
        const match = buffer.match(/^(\d{3}) .*\r?\n/m);
        const code = Number(match[1]);
        buffer = buffer.slice(match.index + match[0].length);
        const command = queue[sent];
        if (command?.startsWith('RCPT TO:<')) codes[command.slice(9, -1)] = code;
        if (sent === -1 && code !== 220) return done();
        if ((command?.startsWith('EHLO') || command?.startsWith('MAIL')) && code !== 250) return done();
        if (++sent >= queue.length) return done();
        socket.write(queue[sent] + '\r\n');
      }
    });
  });
}

const accepted = (code) => code === 250 || code === 251;

async function mxHost(domain, resolveMx = dns.resolveMx) {
  try { return (await resolveMx(domain)).sort((a, b) => a.priority - b.priority)[0]?.exchange || null; } catch { return null; }
}

// Checks a domain once: does it have mail, does it accept everything, and which candidates exist.
export async function smtpCheck(domain, list, { resolveMx, port } = {}) {
  const host = await mxHost(domain, resolveMx);
  if (!host) return { mail: false };
  const random = `zz${randomBytes(5).toString('hex')}@${domain}`;
  const codes = await smtpProbe(host, [random, ...list.map((c) => c.email)], { port });
  if (!(random in codes)) return { mail: true, unknown: true };
  if (accepted(codes[random])) return { mail: true, acceptAll: true };
  const hit = list.find((c) => accepted(codes[c.email]));
  return { mail: true, hit: hit || null };
}

// ---- Putting it together ----
// Known addresses at the same domain teach the company's pattern.
function learnedPattern(domain) {
  const known = q.all(`SELECT c.name, c.email FROM contacts c JOIN companies co ON co.id = c.company_id
    WHERE co.domain = ? AND c.email IS NOT NULL AND c.email_status IN ('public','verified') AND c.email LIKE ?`, domain, `%@${domain}`);
  for (const k of known) { const p = patternOf(k.email, k.name); if (p) return p; }
  return null;
}

export async function findEmail({ name, domain }, { resolveMx, port } = {}) {
  const list = candidates(name, domain);
  if (!list.length) return null;
  const guess = { email: list[0].email, status: 'guessed', source: 'pattern' };

  const pattern = learnedPattern(domain);
  if (pattern) {
    const email = applyPattern(pattern, name, domain);
    if (email) return { email, status: 'pattern', source: `company pattern (${pattern})` };
  }
  try { const found = await hunter(name, domain); if (found) return found; } catch { /* fall through */ }
  if (process.env.EMAIL_VERIFY === 'smtp') {
    const check = await smtpCheck(domain, list.slice(0, 8), { resolveMx, port }).catch(() => ({ unknown: true }));
    if (check.mail === false) return { email: null, status: 'no-mail', source: 'mx' };
    if (check.hit) return { email: check.hit.email, status: 'verified', source: 'mailbox check' };
    if (check.acceptAll) return { ...guess, status: 'risky', source: 'accept-all domain' };
  }
  return guess;
}

// Fills in or upgrades addresses for contacts that only have a guess. Each contact is checked once.
export async function resolveEmails(companyIds, { onStep = () => {}, resolveMx, port } = {}) {
  if (!companyIds.length) return { checked: 0 };
  const rows = q.all(`SELECT c.id, c.name, co.domain FROM contacts c JOIN companies co ON co.id = c.company_id
    WHERE c.company_id IN (${companyIds.map(() => '?').join(',')}) AND co.domain IS NOT NULL
      AND (c.email IS NULL OR c.email_status = 'guessed') AND c.email_checked_at IS NULL AND c.do_not_contact = 0`, ...companyIds);
  if (rows.length) onStep({ label: `Checking ${rows.length === 1 ? 'one founder address' : `${rows.length} founder addresses`}` });
  for (const row of rows) {
    const found = await findEmail(row, { resolveMx, port });
    if (found?.status === 'no-mail') {
      // The domain has no mail server, so any address there would bounce.
      q.run("UPDATE contacts SET email=NULL, email_status='no-mail', email_source='mx', email_checked_at=?, updated_at=? WHERE id=?", nowIso(), nowIso(), row.id);
    } else if (found?.email) {
      q.run('UPDATE contacts SET email=?, email_status=?, email_source=?, email_checked_at=?, updated_at=? WHERE id=?',
        found.email, found.status, found.source, nowIso(), nowIso(), row.id);
    } else {
      q.run('UPDATE contacts SET email_checked_at=?, updated_at=? WHERE id=?', nowIso(), nowIso(), row.id);
    }
  }
  return { checked: rows.length };
}
