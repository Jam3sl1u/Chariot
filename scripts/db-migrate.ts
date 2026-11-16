import { Postgres } from '../src/postgres.js';

// Schema changes go through the direct (unpooled) Neon URL when one is given.
const url = process.env.DIRECT_URL?.trim() || process.env.DATABASE_URL?.trim();
if (!url) { console.error('Set DATABASE_URL (and optionally DIRECT_URL) first.'); process.exit(1); }
const db = Postgres.connect(url);
try {
  await db.migrate();
  const counts = await db.counts();
  console.log(`Postgres tables are up to date: ${Object.entries(counts).map(([tab, n]) => `${tab} ${n}`).join(', ')} rows.`);
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error ? ` (code ${String((error as { code: unknown }).code)})` : '';
  console.error(`Migration failed${code}. Check the connection string and that the database accepts connections.`); process.exitCode = 1;
} finally { await db.close(); }
