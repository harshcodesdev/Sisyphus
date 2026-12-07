import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { userId, DEFAULT_USER } from './context.js';

// On Railway, an attached volume is exposed as RAILWAY_VOLUME_MOUNT_PATH; keep the DB there so it survives deploys.
const DB_PATH = process.env.DB_PATH
  || (process.env.RAILWAY_VOLUME_MOUNT_PATH && path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'leadintel.db'))
  || path.resolve('data/leadintel.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
// Files that belong next to the database (cached logos). In-memory test databases use a temp folder.
export const dbDirectory = DB_PATH === ':memory:' ? path.join(os.tmpdir(), 'sisyphus-test') : path.dirname(DB_PATH);

export const db = new DatabaseSync(DB_PATH);
// me() in SQL is the signed-in account of the current request (see core/context.js), so
// queries and views can scope personal rows with "user_id = me()".
db.function('me', { deterministic: false }, () => userId());
db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,                -- rss | gnews | reddit | hn | yc
  category TEXT NOT NULL DEFAULT 'leads', -- leads | intel | voice
  params TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  cadence_min INTEGER NOT NULL DEFAULT 60,
  min_cadence INTEGER NOT NULL DEFAULT 20,
  max_cadence INTEGER NOT NULL DEFAULT 720,
  created_by TEXT NOT NULL DEFAULT 'system', -- system | user | agent
  expires_at TEXT,
  last_run_at TEXT,
  next_run_at TEXT,
  last_status TEXT,
  last_error TEXT,
  runs INTEGER NOT NULL DEFAULT 0,
  items_total INTEGER NOT NULL DEFAULT 0,
  passed_total INTEGER NOT NULL DEFAULT 0,
  leads_total INTEGER NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS raw_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  url_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT,
  published_at TEXT,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  status TEXT NOT NULL DEFAULT 'new', -- new | filtered | dup | processing | done | error
  prefilter TEXT,
  meta TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_raw_published ON raw_items(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_raw_status ON raw_items(status, id);
CREATE INDEX IF NOT EXISTS idx_raw_fetched ON raw_items(fetched_at);

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  norm_name TEXT NOT NULL,
  domain TEXT,
  aliases TEXT NOT NULL DEFAULT '[]',
  sector TEXT,
  city TEXT,
  description TEXT,
  website TEXT,
  logo TEXT,
  size TEXT,
  is_indian INTEGER NOT NULL DEFAULT 1,
  sells_intl TEXT,
  markets TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'new', -- new | reviewed | contacted | qualified | dismissed
  feedback INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  breakdown TEXT NOT NULL DEFAULT '[]',
  why TEXT,
  pitch TEXT,
  enrichment TEXT,
  enriched_at TEXT,
  notes TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 0.5,
  first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_event_at TEXT,
  seen_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_comp_norm ON companies(norm_name);
CREATE INDEX IF NOT EXISTS idx_comp_domain ON companies(domain);
CREATE INDEX IF NOT EXISTS idx_comp_score ON companies(score DESC);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  raw_item_id INTEGER,
  source_id TEXT,
  type TEXT NOT NULL, -- funding | expansion | launch | export | hiring | pain | partnership | acquisition | directory | other
  title TEXT NOT NULL,
  summary TEXT,
  url TEXT,
  stage TEXT,
  amount_text TEXT,
  amount_usd_m REAL,
  investors TEXT NOT NULL DEFAULT '[]',
  markets TEXT NOT NULL DEFAULT '[]',
  signals TEXT NOT NULL DEFAULT '[]',
  competitors TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.5,
  corroborations INTEGER NOT NULL DEFAULT 1,
  extra_urls TEXT NOT NULL DEFAULT '[]',
  occurred_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_raw ON events(raw_item_id);
CREATE INDEX IF NOT EXISTS idx_events_company ON events(company_id, created_at);
CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at);

CREATE TABLE IF NOT EXISTS intel (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_item_id INTEGER,
  source_id TEXT,
  category TEXT NOT NULL, -- regulatory | competitor | market | voice
  title TEXT NOT NULL,
  summary TEXT,
  so_what TEXT,
  importance INTEGER NOT NULL DEFAULT 2, -- 1..3
  url TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_intel_created ON intel(created_at);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT,
  fetched INTEGER DEFAULT 0,
  new_items INTEGER DEFAULT 0,
  error TEXT
);

CREATE TABLE IF NOT EXISTS llm_usage (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0
);
`);

// People at a company we might reach out to. Every row records where it came from (DPDP provenance).
db.exec(`
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  norm_name TEXT NOT NULL,
  role TEXT,
  email TEXT,
  email_status TEXT,          -- verified | risky (accept-all domain) | null
  email_source TEXT,          -- apollo | hunter | manual
  email_checked_at TEXT,
  linkedin TEXT,
  source TEXT NOT NULL,       -- article | website | news | yc | apollo | manual
  source_url TEXT,
  evidence TEXT,
  confidence REAL NOT NULL DEFAULT 0.6,
  do_not_contact INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(company_id, norm_name)
);
CREATE INDEX IF NOT EXISTS idx_contacts_company ON contacts(company_id);

CREATE TABLE IF NOT EXISTS outreach_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id),
  status TEXT NOT NULL, -- sent | replied | interview | offer | rejected
  subject TEXT,
  body TEXT,
  recipient_email TEXT,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_outreach_sent ON outreach_log(sent_at);
CREATE INDEX IF NOT EXISTS idx_outreach_company ON outreach_log(company_id);
`);

// Additive migrations for databases created by earlier versions (e.g. the Railway volume).
function addColumn(table, col, type) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
}
addColumn('sources', 'scope', "TEXT NOT NULL DEFAULT 'companies'");
addColumn('companies', 'startup_evidence', "TEXT NOT NULL DEFAULT '{}'");
addColumn('companies', 'startup_status', 'TEXT');
addColumn('companies', 'startup_reason', 'TEXT');
addColumn('companies', 'outreach_status', "TEXT NOT NULL DEFAULT 'new'");
addColumn('companies', 'team', 'TEXT');           // { min, max, exact, source, url, evidence, at }
addColumn('companies', 'people_checked_at', 'TEXT');
addColumn('companies', 'application_status', "TEXT NOT NULL DEFAULT 'new'"); // new | sent | replied | interview | offer | rejected | archived
addColumn('companies', 'sent_at', 'TEXT');
addColumn('companies', 'follow_up_at', 'TEXT');
addColumn('companies', 'tech_stack', "TEXT NOT NULL DEFAULT '[]'");
addColumn('companies', 'email_draft', 'TEXT');
addColumn('companies', 'outreach_subject', 'TEXT');
addColumn('companies', 'role_match', 'TEXT');
addColumn('intel', 'meta', 'TEXT');                // classifier tags: topic, or Reddit sub/segment/intent/signals
addColumn('intel', 'score', 'INTEGER');            // Reddit buyer-intent score 0..100
addColumn('intel', 'status', "TEXT NOT NULL DEFAULT 'new'"); // Reddit triage: new | replied | lead | ignored
addColumn('intel', 'coverage', 'INTEGER NOT NULL DEFAULT 1'); // how many outlets ran the same story

export const nowIso = () => new Date().toISOString();

export const q = {
  get: (sql, ...p) => db.prepare(sql).get(...p),
  all: (sql, ...p) => db.prepare(sql).all(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
};

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const J = (s, fb) => {
  if (s == null) return fb;
  try { return JSON.parse(s); } catch { return fb; }
};

// Personal settings live under "user:<id>:<key>", one copy per account. Everything else
// (source state, migrations) is shared by the whole server.
export const USER_KEYS = new Set(['config', 'preferences', 'candidate_knowledge', 'profile_documents', 'shortlist', 'claimed_companies',
  'ignored_companies', 'onboarding', 'onboarding_version', 'onboarding_complete', 'gmail_account', 'gmail_tokens', 'disable_env_mailbox',
  'agent_thread', 'agent_chat_history', 'pasted_jobs', 'mail_review', 'application_profile']);
export const settingKey = (key, user = userId()) => (USER_KEYS.has(key) ? `user:${user}:${key}` : key);

export function getSetting(key, fallback) {
  const row = q.get('SELECT value FROM settings WHERE key = ?', settingKey(key));
  return row ? J(row.value, fallback) : fallback;
}

export function setSetting(key, value) {
  q.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', settingKey(key), JSON.stringify(value));
}

// Jobs and correspondence have independent identities and lifecycles.
db.exec(`
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY,
  url_hash TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  employer TEXT,
  location TEXT,
  description TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  source_id TEXT NOT NULL,
  published_at TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_published ON jobs(published_at DESC);
CREATE TABLE IF NOT EXISTS outreach_messages (
  id TEXT PRIMARY KEY,
  company_id INTEGER REFERENCES companies(id),
  contact_id INTEGER REFERENCES contacts(id),
  account TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'outbound',
  status TEXT NOT NULL,
  gmail_message_id TEXT UNIQUE,
  gmail_thread_id TEXT,
  rfc_message_id TEXT UNIQUE,
  error TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  synced_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_outreach_company_thread ON outreach_messages(company_id,gmail_thread_id);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS job_tracking (
  job_id INTEGER PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS contact_tracking (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  stage TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(contact_id,channel)
);
CREATE INDEX IF NOT EXISTS idx_correspondence_contact ON outreach_messages(contact_id,status);
`);

// Model results are cached by task key and input hash, so identical work is never paid for twice.
db.exec(`
CREATE TABLE IF NOT EXISTS ai_cache (
  key TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  result TEXT NOT NULL,
  model TEXT,
  cost REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_usage (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  cache_hits INTEGER NOT NULL DEFAULT 0
);
-- Model calls per signed-in account per day, for per-account limits.
CREATE TABLE IF NOT EXISTS ai_usage_accounts (
  day TEXT NOT NULL,
  account_id TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day, account_id)
);
-- One saved email per company and recipient. Regenerated only on an explicit rewrite.
CREATE TABLE IF NOT EXISTS drafts (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL DEFAULT 0,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  claimed INTEGER NOT NULL DEFAULT 0,
  edited INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(company_id, contact_id)
);
-- Follow-up drafts, one per step of a thread (step 1 is the first follow-up). A row with
-- stopped=1 and step 0 ends the sequence for that contact.
CREATE TABLE IF NOT EXISTS followups (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL,
  step INTEGER NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  edited INTEGER NOT NULL DEFAULT 0,
  stopped INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(company_id, contact_id, step)
);
`);

// ---- Multi-user: personal rows carry the owning account. ----
// Tables whose primary key must include the user are rebuilt once; rows from the single-user
// era get user_id 'default' and are handed to the first account by assignLegacyData().
function rebuild(table, ddl, columns) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (cols.includes('user_id')) return;
  db.exec('BEGIN');
  try {
    db.exec(`ALTER TABLE ${table} RENAME TO ${table}_single`);
    db.exec(ddl);
    db.exec(`INSERT INTO ${table}(user_id,${columns}) SELECT '${DEFAULT_USER}',${columns} FROM ${table}_single`);
    db.exec(`DROP TABLE ${table}_single`);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
rebuild('drafts', `CREATE TABLE drafts (
  user_id TEXT NOT NULL,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL DEFAULT 0,
  subject TEXT NOT NULL, body TEXT NOT NULL,
  claimed INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, company_id, contact_id))`, 'company_id,contact_id,subject,body,claimed,edited,updated_at');
rebuild('followups', `CREATE TABLE followups (
  user_id TEXT NOT NULL,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL, step INTEGER NOT NULL,
  subject TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  edited INTEGER NOT NULL DEFAULT 0, stopped INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, company_id, contact_id, step))`, 'company_id,contact_id,step,subject,body,edited,stopped,updated_at');
rebuild('job_tracking', `CREATE TABLE job_tracking (
  user_id TEXT NOT NULL,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, job_id))`, 'job_id,stage,updated_at');
rebuild('contact_tracking', `CREATE TABLE contact_tracking (
  user_id TEXT NOT NULL,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL, stage TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, contact_id, channel))`, 'contact_id,channel,stage,updated_at');
addColumn('outreach_messages', 'user_id', `TEXT NOT NULL DEFAULT '${DEFAULT_USER}'`);
// Contacts found by discovery are shared (owner NULL); ones a user adds are theirs alone.
addColumn('contacts', 'owner_id', 'TEXT');
db.exec(`
CREATE INDEX IF NOT EXISTS idx_messages_user ON outreach_messages(user_id, company_id);
-- A user's own view of a shared company: notes and how far outreach has gone.
CREATE TABLE IF NOT EXISTS user_companies (
  user_id TEXT NOT NULL,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  notes TEXT NOT NULL DEFAULT '',
  outreach_status TEXT NOT NULL DEFAULT 'new',
  PRIMARY KEY(user_id, company_id)
);`);

db.exec(`
-- A user's private view of a shared contact: a corrected email, or do-not-contact.
CREATE TABLE IF NOT EXISTS user_contacts (
  user_id TEXT NOT NULL,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  email TEXT,
  do_not_contact INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(user_id, contact_id)
);
-- Accounts (sign-in lives in auth/google.js; created here so boot-time migrations can read it).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  picture TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
DROP VIEW IF EXISTS my_contacts;
-- Contacts as the current user sees them: shared ones plus their own, with their overrides applied.
CREATE VIEW my_contacts AS
  SELECT c.id, c.company_id, c.name, c.norm_name, c.role,
    coalesce(u.email, c.email) AS email,
    CASE WHEN u.email IS NOT NULL THEN 'manual' ELSE c.email_status END AS email_status,
    c.email_source, c.linkedin, c.source, c.source_url, c.evidence, c.confidence, c.owner_id,
    coalesce(u.do_not_contact, 0) AS do_not_contact
  FROM contacts c LEFT JOIN user_contacts u ON u.contact_id = c.id AND u.user_id = me()
  WHERE c.owner_id IS NULL OR c.owner_id = me();
`);

export function setContactOverride(contactId, patch, user = userId()) {
  q.run('INSERT OR IGNORE INTO user_contacts(user_id,contact_id) VALUES(?,?)', user, contactId);
  if ('email' in patch) q.run('UPDATE user_contacts SET email=? WHERE user_id=? AND contact_id=?', patch.email || null, user, contactId);
  if ('doNotContact' in patch) q.run('UPDATE user_contacts SET do_not_contact=? WHERE user_id=? AND contact_id=?', patch.doNotContact ? 1 : 0, user, contactId);
}

// Per-user company state.
export function userCompany(companyId, user = userId()) {
  return q.get('SELECT notes,outreach_status FROM user_companies WHERE user_id=? AND company_id=?', user, companyId) || { notes: '', outreach_status: 'new' };
}
export function setOutreachStatus(companyId, status, { onlyForward = true } = {}, user = userId()) {
  q.run(`INSERT INTO user_companies(user_id,company_id,outreach_status) VALUES(?,?,?)
    ON CONFLICT(user_id,company_id) DO UPDATE SET outreach_status=excluded.outreach_status
    WHERE ? = 0 OR user_companies.outreach_status != 'replied' OR excluded.outreach_status = 'replied'`, user, companyId, status, onlyForward ? 1 : 0);
}
export function setCompanyNotes(companyId, notes, user = userId()) {
  q.run(`INSERT INTO user_companies(user_id,company_id,notes) VALUES(?,?,?)
    ON CONFLICT(user_id,company_id) DO UPDATE SET notes=excluded.notes`, user, companyId, notes);
}

// Single-user data (settings without a user prefix, rows owned by 'default') belongs to the
// workspace's first account. Runs at boot; does nothing once moved or when there is no account.
export function assignLegacyData() {
  const owner = q.get("SELECT id FROM users ORDER BY created_at LIMIT 1")?.id;
  if (!owner || getSetting('multi_user_v1', false)) return;
  tx(() => {
    for (const key of USER_KEYS) {
      const row = q.get('SELECT value FROM settings WHERE key=?', key);
      if (row && !q.get('SELECT 1 FROM settings WHERE key=?', `user:${owner}:${key}`)) q.run('INSERT INTO settings(key,value) VALUES(?,?)', `user:${owner}:${key}`, row.value);
      q.run('DELETE FROM settings WHERE key=?', key);
      const scoped = q.get('SELECT value FROM settings WHERE key=?', `user:${DEFAULT_USER}:${key}`);
      if (scoped && !q.get('SELECT 1 FROM settings WHERE key=?', `user:${owner}:${key}`)) q.run('INSERT INTO settings(key,value) VALUES(?,?)', `user:${owner}:${key}`, scoped.value);
      q.run('DELETE FROM settings WHERE key=?', `user:${DEFAULT_USER}:${key}`);
    }
    for (const table of ['drafts', 'followups', 'job_tracking', 'contact_tracking', 'outreach_messages']) q.run(`UPDATE OR IGNORE ${table} SET user_id=? WHERE user_id=?`, owner, DEFAULT_USER);
    q.run(`INSERT OR IGNORE INTO user_companies(user_id,company_id,notes,outreach_status)
      SELECT ?,id,coalesce(notes,''),coalesce(outreach_status,'new') FROM companies WHERE coalesce(notes,'')!='' OR coalesce(outreach_status,'new')!='new'`, owner);
    q.run("UPDATE contacts SET owner_id=? WHERE source='manual' AND owner_id IS NULL", owner);
    q.run('INSERT OR IGNORE INTO user_contacts(user_id,contact_id,do_not_contact) SELECT ?,id,1 FROM contacts WHERE do_not_contact=1', owner);
    q.run('UPDATE contacts SET do_not_contact=0');
    q.run("UPDATE OR IGNORE ai_cache SET key=? WHERE key='research:run'", 'research:run:' + owner);
    q.run("INSERT OR REPLACE INTO settings(key,value) VALUES('multi_user_v1','true')");
  });
}
