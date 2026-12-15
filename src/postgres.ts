import pg from 'pg';
import { columns, sharedKey, softColumns, type Row, type Storage, type Tab, type Table } from './sheets.js';

/** The one call this store needs from a Postgres client. `pg.Pool` and the in-process test database both fit. */
export interface Sql { query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }

const table = (tab: Tab) => `"${tab.replace(/[A-Z]/g, (letter, i) => (i ? '_' : '') + letter.toLowerCase())}"`;
const quote = (name: string) => { if (!/^[A-Za-z][A-Za-z0-9]*$/.test(name)) throw new Error(`Invalid column name: ${name}`); return `"${name}"`; };

/**
 * The same tables as the Google Sheet, in Postgres (Neon). One table per tab and one text column per
 * Sheet column, so the bot and web app behave identically on either store and a Sheet can be copied
 * across unchanged. `seq` keeps rows in insertion order, which is what "row number" means to callers.
 */
export class Postgres implements Storage {
  private known = new Map<Tab, string[]>();
  constructor(private sql: Sql) {}

  static connect(url: string) {
    // Neon closes idle connections; a small pool reconnects on demand.
    const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
    pool.on('error', () => { /* an idle client dropped; the next query opens a new one */ });
    return Object.assign(new Postgres(pool), { close: () => pool.end() });
  }

  /** Creates missing tables and columns. Safe to run again: it never drops or rewrites anything. */
  async migrate() {
    for (const tab of Object.keys(columns) as Tab[]) {
      await this.sql.query(`CREATE TABLE IF NOT EXISTS ${table(tab)} (seq BIGSERIAL PRIMARY KEY)`);
      for (const name of columns[tab]) await this.sql.query(`ALTER TABLE ${table(tab)} ADD COLUMN IF NOT EXISTS ${quote(name)} TEXT NOT NULL DEFAULT ''`);
      const key = sharedKey[tab] ?? 'churchId';
      await this.sql.query(`CREATE INDEX IF NOT EXISTS "${table(tab).slice(1, -1)}_${key}_idx" ON ${table(tab)} (${quote(key)})`);
    }
    this.known.clear();
  }

  private async headers(tab: Tab) {
    const cached = this.known.get(tab);
    if (cached) return cached;
    const { rows } = await this.sql.query('SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position', [table(tab).slice(1, -1)]);
    const names = rows.map(row => String(row.column_name)).filter(name => name !== 'seq');
    if (!names.includes(sharedKey[tab] ?? 'churchId')) throw new Error(`Invalid ${tab} headers`);
    this.known.set(tab, names);
    return names;
  }

  async read(tab: Tab): Promise<Table> {
    const headers = await this.headers(tab);
    const { rows } = await this.sql.query(`SELECT ${headers.map(quote).join(', ')} FROM ${table(tab)} ORDER BY seq`);
    return { headers, rows: rows.map(row => Object.fromEntries(headers.map(name => [name, String(row[name] ?? '')]))) };
  }

  async save(tab: Tab, row: Row, index?: number) {
    if (!sharedKey[tab] && !row.churchId) throw new Error('Every write requires churchId');
    const headers = await this.headers(tab);
    row = Object.fromEntries(Object.entries(row).filter(([name]) => headers.includes(name) || !softColumns.has(name)));
    for (const name of Object.keys(row)) if (!headers.includes(name)) throw new Error(`Missing ${tab}.${name}; run db:migrate`);
    const names = Object.keys(row);
    if (index === undefined) {
      if (!names.length) return;
      await this.sql.query(`INSERT INTO ${table(tab)} (${names.map(quote).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, names.map(name => row[name] ?? ''));
      return;
    }
    if (!names.length) return;
    // `index` is the row's position in `read`, exactly as it is a row number in the Sheet.
    const { rows } = await this.sql.query(`UPDATE ${table(tab)} SET ${names.map((name, i) => `${quote(name)} = $${i + 2}`).join(', ')} WHERE seq = (SELECT seq FROM ${table(tab)} ORDER BY seq OFFSET $1 LIMIT 1) RETURNING seq`, [index, ...names.map(name => row[name] ?? '')]);
    if (!rows.length) throw new Error(`${tab} has no row ${index}`);
  }

  /** Row counts per table, for checks that must not print data. */
  async counts() {
    const result: Partial<Record<Tab, number>> = {};
    for (const tab of Object.keys(columns) as Tab[]) result[tab] = Number((await this.sql.query(`SELECT COUNT(*) AS n FROM ${table(tab)}`)).rows[0].n);
    return result as Record<Tab, number>;
  }
}
