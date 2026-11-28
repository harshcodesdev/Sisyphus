import { q, getSetting, setSetting, tx, assignLegacyData } from './core/db.js';
import { SEED_SOURCES, RETIRED_SOURCES, fetchSource } from './discovery/sources/index.js';
import { ingest } from './discovery/scheduler.js';
import { migrateJobs } from './discovery/jobs.js';
import { migrateStartups, saveStartup } from './discovery/startups.js';
import boards from './discovery/sources/bengaluru-boards.json' with { type: 'json' };
import { normName } from './core/text.js';

export async function setupWorkspace() {
  for (const source of SEED_SOURCES) {
    q.run(`INSERT INTO sources(id,name,kind,scope,category,params,cadence_min,min_cadence,max_cadence,enabled,created_by)
      VALUES(?,?,?,?,?,?,?,?,?,?,'system') ON CONFLICT(id) DO UPDATE SET name=excluded.name,params=excluded.params,scope=excluded.scope,category=excluded.category
      WHERE sources.created_by='system'`, source.id, source.name, source.kind, source.scope, source.group || 'feeds', JSON.stringify(source.params),
      source.cadence_min || 60, source.min_cadence || 15, source.max_cadence || 720, source.enabled === false ? 0 : 1);
  }
  for (const id of RETIRED_SOURCES) q.run("DELETE FROM sources WHERE id=? AND created_by='system'",id);
  // Legacy agent-created queries were never useful on their own.
  q.run("DELETE FROM sources WHERE created_by='agent'");
  if (!getSetting('startup_workspace_v2',false)) {
    tx(() => {
      q.run("UPDATE sources SET scope='jobs' WHERE kind IN ('bengaluru','ashby','ycjobs','reader','indexedjobs','hnhiring','xjobs','reddit')");
      // Legacy GTM queries remain available for inspection but stop consuming discovery capacity.
      q.run("UPDATE sources SET enabled=0 WHERE created_by='agent'");
      for (const board of boards) {
        const companies = q.all('SELECT * FROM companies WHERE domain=? OR norm_name=?',board.domain,normName(board.company));
        for (const company of companies) {
          q.run('UPDATE companies SET startup_evidence=? WHERE id=?',JSON.stringify({ stage:board.stage,
            public:board.stage==='Public',sources:[{url:board.boardUrl,source:'Imported employer catalog',stage:board.stage}] }),company.id);
        }
      }
      for (const old of q.all('SELECT l.*,ct.email FROM outreach_log l LEFT JOIN contacts ct ON ct.id=l.contact_id')) {
        q.run(`INSERT OR IGNORE INTO outreach_messages(id,company_id,contact_id,account,recipient,subject,body,status,created_at,sent_at)
          VALUES(?,?,?,'legacy',?,?,?,'recorded',?,?)`, 'legacy-' + old.id, old.company_id, old.contact_id,
          old.recipient_email || old.email || 'Recipient not recorded', old.subject || '', old.body || '', old.sent_at, old.sent_at);
      }
      migrateJobs();
      migrateStartups();
      setSetting('startup_workspace_v2',true);
    });
  }
  // Data from the single-user era belongs to the first account.
  assignLegacyData();
  // Employers with a live career board are companies too, so their openings can be matched to founders.
  const catalog = { id: 'employer-catalog', name: 'Employer career boards' };
  for (const board of boards) {
    if (board.stage === 'Public') continue;
    saveStartup({ name: board.company, website: 'https://' + board.domain, stage: board.stage, sector: board.sector, city: 'Bengaluru' },
      { url: board.boardUrl, title: board.company + ' careers', summary: '' }, catalog);
  }
  const directory = SEED_SOURCES.find(s => s.id==='startup-directory');
  ingest(directory,await fetchSource(directory));
}
