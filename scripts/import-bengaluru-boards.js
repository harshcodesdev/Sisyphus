// Refresh the deployable board list after running the startup map's discovery scraper.
import { readFileSync, writeFileSync } from 'node:fs';

const input = process.argv[2] || new URL('../bangalore-startup-map-backdoor/raw/scrape.json', import.meta.url);
const { companies } = JSON.parse(readFileSync(input, 'utf8'));
const boards = new Map();
for (const { name, domain, sector, stage, ats, board } of companies) {
  if (ats === 'careers') continue;
  if (!['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday', 'google', 'phonepe', 'amazon'].includes(ats)) {
    throw new Error('Unsupported board provider: ' + ats);
  }
  if (!name || !domain || !board || new URL(board).protocol !== 'https:') throw new Error('Incomplete board for ' + name);
  boards.set(domain, { company: name, domain, sector: sector === 'Devtools' ? 'DevTools' : sector, stage, provider: ats, boardUrl: board });
}
if (!boards.size) throw new Error('No employer boards in the snapshot');
const rows = [...boards.values()].sort((a, b) => a.domain.localeCompare(b.domain));
writeFileSync(new URL('../server/sources/bengaluru-boards.json', import.meta.url), '[\n' + rows.map(row => '  ' + JSON.stringify(row)).join(',\n') + '\n]\n');
console.log('Imported ' + rows.length + ' Bengaluru employer boards');
