import { sheetConfig } from '../src/config.js';
import { Postgres } from '../src/postgres.js';
import { Sheets, columns, type Tab } from '../src/sheets.js';

/**
 * Copies every tab of the Google Sheet into Postgres, row for row and in order.
 * Run it with the bot and web app stopped. It refuses to write into tables that already hold
 * rows, so it can never merge or duplicate. `--dry-run` only reports what it would copy.
 */
const dryRun = process.argv.includes('--dry-run');
const url = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();
if (!url) { console.error('Set DATABASE_URL first.'); process.exit(1); }
const sheet = sheetConfig();
const source = Sheets.connect(sheet.sheetId, sheet.keyPath);
const target = Postgres.connect(url);
try {
  await target.migrate();
  const existing = await target.counts();
  const filled = (Object.keys(existing) as Tab[]).filter(tab => existing[tab] > 0);
  if (filled.length && !dryRun) throw new Error(`These Postgres tables already have rows: ${filled.join(', ')}. Nothing was copied. Empty them first if you mean to import again.`);
  for (const tab of Object.keys(columns) as Tab[]) {
    let rows;
    try { rows = (await source.read(tab)).rows.filter(row => Object.values(row).some(Boolean)); }
    catch { console.log(`${tab}: not in the Sheet, skipped`); continue; }
    if (!dryRun) for (const row of rows) await target.save(tab, Object.fromEntries(Object.entries(row).filter(([name]) => (columns[tab] as readonly string[]).includes(name))));
    console.log(`${tab}: ${rows.length} rows ${dryRun ? 'would be copied' : 'copied'}`);
  }
  console.log(dryRun ? 'Dry run only: nothing was written.' : 'Import finished. Set DATA_STORE=postgres to start using it.');
} catch (error) {
  console.error(error instanceof Error && !('status' in error) && !('code' in error) ? error.message : 'Import failed. Check both sets of credentials.'); process.exitCode = 1;
} finally { await target.close(); }
