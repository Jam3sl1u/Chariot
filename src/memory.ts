import { columns, type Row, type Storage, type Tab } from './sheets.js';

/** In-memory stand-in for the Sheet: used by the tests and by the web app's demo mode. */
export class Memory implements Storage {
  data = Object.fromEntries(Object.keys(columns).map(k => [k, []])) as unknown as Record<Tab, Row[]>;
  writes: { tab: Tab; row: Row }[] = [];
  async read(tab: Tab) { return { headers: [...columns[tab]], rows: structuredClone(this.data[tab]) }; }
  async save(tab: Tab, row: Row, index?: number) {
    this.writes.push({ tab, row: structuredClone(row) });
    if (index === undefined) this.data[tab].push(structuredClone(row));
    else this.data[tab][index] = { ...this.data[tab][index], ...row };
  }
}
