import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { DateTime } from 'luxon';
import { Memory } from '../src/memory.js';
import { Postgres } from '../src/postgres.js';
import { Service } from '../src/service.js';
import { columns, type Storage, type Tab } from '../src/sheets.js';
import { storeConfig } from '../src/config.js';
import { WebApp } from '../src/web/api.js';

/** A real Postgres running inside the test process: no server, no network. */
async function database() {
  const lite = new PGlite();
  const db = new Postgres({ query: (text, params) => lite.query(text, params) as Promise<{ rows: Record<string, unknown>[] }> });
  await db.migrate();
  return { db, lite };
}
const church = { churchId: 'a', churchName: 'Church a', discordGuildId: 'guild', weeklyPostChannelId: 'rides', driverAskChannelId: 'drivers', timezone: 'America/Los_Angeles', activeMessageId: 'post-a', activeWeekDate: '2026-09-27' };
/** One week of ordinary use, run against any store. */
async function week(db: Storage) {
  const service = new Service(db, () => DateTime.fromISO('2026-09-24T12:00:00', { zone: 'America/Los_Angeles' }));
  await db.save('Churches', church);
  await db.save('Churches', { ...church, churchId: 'b', churchName: 'Church b', activeMessageId: 'post-b' });
  await db.save('Zones', { zoneId: 'z1', zoneName: 'Mesa Court', zonePriorityOrder: '1' });
  await service.runChurch('a', c => service.register(c, 'rider', { name: "Ada O'Neil", phone: '1', zone: 'Mesa Court', preferences: '=SUM(1); DROP TABLE members;--' }));
  await service.runChurch('a', c => service.register(c, 'driver', { name: 'Dee', phone: '2', zone: 'Mesa Court', isDriver: 'true', seatsAvailable: '3' }));
  await service.runChurch('a', c => service.reaction(c, 'rider', 'post-a', true));
  await service.runChurch('b', c => service.reaction(c, 'rider', 'post-b', true));
  await service.runChurch('a', c => service.setAvailability(c, 'driver', true));
  await service.runChurch('a', c => service.reaction(c, 'rider', 'post-a', false));
  await service.runChurch('a', c => service.patch('Churches', c, {}, { assignmentCompletedWeek: '2026-09-27' }));
  return service;
}
const snapshot = async (db: Storage) => Object.fromEntries(await Promise.all((Object.keys(columns) as Tab[]).map(async tab => [tab, (await db.read(tab)).rows.map(row => Object.fromEntries(Object.entries(row).filter(([name, value]) => value !== '' && !/Id$|createdAt/.test(name) || name === 'churchId')))])));

test('Postgres gives the same result as the Sheet double for a week of bot activity', async () => {
  const { db } = await database(); const memory = new Memory();
  await week(db); await week(memory);
  const [inPostgres, inMemory] = [await snapshot(db), await snapshot(memory)];
  assert.deepEqual(inPostgres, inMemory);
  assert.deepEqual(inPostgres.RideRequests.map((r: Record<string, string>) => [r.churchId, r.status]), [['a', 'CANCELLED'], ['b', 'PENDING']]);
  assert.equal((await db.read('Members')).rows[0].preferences, '=SUM(1); DROP TABLE members;--');
});
test('Postgres keeps row order, patches only named columns, and enforces the tenant column', async () => {
  const { db } = await database();
  for (const id of ['one', 'two', 'three']) await db.save('Members', { churchId: 'a', memberId: id, name: id });
  await db.save('Members', { churchId: 'a', name: 'TWO' }, 1);
  assert.deepEqual((await db.read('Members')).rows.map(r => [r.memberId, r.name]), [['one', 'one'], ['two', 'TWO'], ['three', 'three']]);
  assert.deepEqual((await db.read('Members')).headers, [...columns.Members]);
  await assert.rejects(db.save('Members', { name: 'No church' }), /churchId/);
  await assert.rejects(db.save('Members', { churchId: 'a', bogus: 'x' }), /db:migrate/);
  await assert.rejects(db.save('Members', { churchId: 'a', name: 'x' }, 99), /no row 99/);
  await db.save('Zones', { zoneId: 'z', zoneName: 'Shared', zonePriorityOrder: '1' });
  assert.equal((await db.counts()).Members, 3);
});
test('migrating twice changes nothing, and a column added later appears without touching rows', async () => {
  const { db, lite } = await database();
  await db.save('Members', { churchId: 'a', memberId: 'kept', name: 'Kept' });
  await lite.query('ALTER TABLE "members" DROP COLUMN "discordUsername"');
  await db.migrate(); await db.migrate();
  assert.deepEqual((await db.read('Members')).rows.map(r => [r.memberId, r.discordUsername]), [['kept', '']]);
});
test('the web app runs end to end on Postgres', async () => {
  const { db } = await database();
  await db.save('Churches', church);
  await db.save('Zones', { zoneId: 'z1', zoneName: 'Mesa Court', zonePriorityOrder: '1' });
  const app = new WebApp({ service: new Service(db) });
  const signup = await app.handle({ method: 'POST', path: '/api/auth/signup', ip: '1', headers: { 'x-chariot': '1' }, body: { name: 'Web Rider', phone: '9495550101', password: 'correct horse', churchId: 'a', zone: 'Mesa Court' } });
  assert.equal(signup.status, 200);
  const headers = { 'x-chariot': '1', 'x-chariot-csrf': signup.session!.csrf };
  assert.equal((await app.handle({ method: 'POST', path: '/api/portal/church/a/ride', ip: '1', headers, token: signup.session!.token, body: { wanted: true } })).status, 200);
  assert.deepEqual((await db.read('RideRequests')).rows.map(r => [r.status, r.source]), [['PENDING', 'WEB']]);
  assert.match((await db.read('Accounts')).rows[0].passwordHash, /^scrypt\$/);
});
test('the Sheet stays the default store; Postgres needs an explicit switch and a URL', () => {
  assert.equal(storeConfig({ GOOGLE_SHEET_ID: 's', GOOGLE_SERVICE_ACCOUNT_KEY_PATH: 'k', DATABASE_URL: 'postgres://x' }).kind, 'sheets');
  assert.deepEqual(storeConfig({ DATA_STORE: 'postgres', DATABASE_URL: 'postgres://x' }), { kind: 'postgres', url: 'postgres://x' });
  assert.throws(() => storeConfig({ DATA_STORE: 'postgres' }), /DATABASE_URL/);
  assert.throws(() => storeConfig({ DATA_STORE: 'mysql' }), /sheets.*postgres/);
});
