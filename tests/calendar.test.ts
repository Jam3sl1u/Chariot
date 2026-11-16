import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fixture } from './fixtures.js';
import { GoogleCalendar, calendarConfig, syncCalendars } from '../src/services/calendar.js';
import { WebApp } from '../src/web/api.js';

const config = { clientId: 'client', clientSecret: 'secret', redirectUri: 'https://chariot.test/api/portal/calendar/callback', key: randomBytes(32) };
/** A stand-in for Google: records calls, hands out tokens, and keeps events in a map. */
function google() {
  const events = new Map<string, any>(); const calls: string[] = []; let next = 1; let revoked = false;
  const request = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET'; calls.push(`${method} ${url.replace(/\?.*/, '')}`);
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      const form = new URLSearchParams(String(init.body));
      if (revoked) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return Response.json(form.get('grant_type') === 'authorization_code' ? { access_token: 'at', refresh_token: `refresh-for-${form.get('code')}` } : { access_token: `at-${form.get('refresh_token')}` });
    }
    const id = decodeURIComponent(url.split('/events/')[1] ?? '');
    if (method === 'POST') { const made = `event-${next++}`; events.set(made, JSON.parse(String(init.body))); return Response.json({ id: made }); }
    if (!events.has(id)) return new Response('', { status: 404 });
    if (method === 'PATCH') { events.set(id, JSON.parse(String(init.body))); return Response.json({ id }); }
    events.delete(id); return new Response(null, { status: 204 });
  }) as typeof fetch;
  return { events, calls, request, revoke: () => { revoked = true; } };
}

test('calendar settings are all-or-nothing and the key must be 32 bytes', () => {
  assert.equal(calendarConfig({}), undefined);
  assert.throws(() => calendarConfig({ GOOGLE_OAUTH_CLIENT_ID: 'x' }), /missing GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI, CALENDAR_TOKEN_ENC_KEY/);
  const env = { GOOGLE_OAUTH_CLIENT_ID: 'a', GOOGLE_OAUTH_CLIENT_SECRET: 'b', GOOGLE_OAUTH_REDIRECT_URI: 'c', CALENDAR_TOKEN_ENC_KEY: 'c2hvcnQ=' };
  assert.throws(() => calendarConfig(env), /32 random bytes/);
  assert.equal(calendarConfig({ ...env, CALENDAR_TOKEN_ENC_KEY: randomBytes(32).toString('base64') })!.key.length, 32);
});
test('refresh tokens are encrypted at rest, and only the events scope is requested', async () => {
  const g = google(); const calendar = new GoogleCalendar(config, g.request);
  const stored = await calendar.connect('abc');
  assert.ok(!stored.includes('refresh-for-abc')); assert.equal(calendar.decrypt(stored), 'refresh-for-abc');
  assert.notEqual(stored, calendar.encrypt('refresh-for-abc'));
  const tampered = Buffer.from(stored, 'base64'); tampered[tampered.length - 1] ^= 1;
  assert.throws(() => calendar.decrypt(tampered.toString('base64')));
  const url = new URL(calendar.consentUrl('state-1'));
  assert.deepEqual([url.searchParams.get('scope'), url.searchParams.get('access_type'), url.searchParams.get('state')], ['https://www.googleapis.com/auth/calendar.events', 'offline', 'state-1']);
});
test('a published week puts pickups on a connected driver\'s calendar, keeps one event, and removes it when the car empties', async () => {
  const f = fixture(); const g = google(); const calendar = new GoogleCalendar(config, g.request);
  await f.service.runChurch('a', c => f.service.register(c, 'web:driver', { name: 'Dee', phone: '1', zone: 'Zone a', isDriver: 'true', seatsAvailable: '3' }));
  await f.service.runChurch('a', c => f.service.register(c, 'web:rider', { name: 'Ray', phone: '949-555-0202', zone: 'Zone a' }));
  const driver = f.db.data.Drivers[0]; driver.calendarRefreshToken = calendar.encrypt('r1');
  f.db.data.Assignments.push({ weekDate: '2026-09-27', churchId: 'a', driverId: driver.driverId, memberId: f.db.data.Members[1].memberId, seatPosition: '1', notified: 'false', unassignedReason: '', assignmentStatus: 'ASSIGNED' });
  assert.deepEqual(await syncCalendars(f.service, 'a', calendar), { saved: 0, removed: 0, failed: 0, disconnected: 0 });
  f.db.data.Churches[0].assignmentCompletedWeek = '2026-09-27';
  assert.deepEqual(await syncCalendars(f.service, 'a', calendar), { saved: 1, removed: 0, failed: 0, disconnected: 0 });
  assert.deepEqual([...g.events.values()], [{ summary: 'Chariot: Sunday ride pickups (Church a)', location: 'Zone a', description: '1. Ray — 949-555-0202 — Zone a', start: { date: '2026-09-27' }, end: { date: '2026-09-28' } }]);
  assert.deepEqual([f.db.data.Drivers[0].calendarEventId, f.db.data.Drivers[0].calendarEventWeek], ['event-1', '2026-09-27']);
  await syncCalendars(f.service, 'a', calendar);
  assert.equal(g.events.size, 1); assert.ok(g.calls.includes('PATCH https://www.googleapis.com/calendar/v3/calendars/primary/events/event-1'));
  f.db.data.Assignments[0].assignmentStatus = 'CANCELLED';
  assert.deepEqual(await syncCalendars(f.service, 'a', calendar), { saved: 0, removed: 1, failed: 0, disconnected: 0 });
  assert.equal(g.events.size, 0); assert.equal(f.db.data.Drivers[0].calendarEventId, '');
  f.db.data.Assignments[0].assignmentStatus = 'ASSIGNED'; g.revoke();
  assert.deepEqual(await syncCalendars(f.service, 'a', calendar), { saved: 0, removed: 0, failed: 0, disconnected: 1 });
  assert.equal(f.db.data.Drivers[0].calendarRefreshToken, '');
});
test('connecting needs a driver, a matching one-time state and the same account; the token never reaches a browser', async () => {
  const f = fixture(); const g = google();
  const app = new WebApp({ service: f.service, calendar: new GoogleCalendar(config, g.request) });
  await app.accounts.bootstrap('9495550000', 'owner-password');
  const sign = async (path: string, body: unknown) => app.handle({ method: 'POST', path, body, ip: '1', headers: { 'x-chariot': '1' } });
  const as = (session: { token: string; csrf: string }) => ({
    post: (path: string, body: unknown = {}) => app.handle({ method: 'POST', path, body, ip: '1', token: session.token, headers: { 'x-chariot': '1', 'x-chariot-csrf': session.csrf } }),
    get: (path: string, query = '') => app.handle({ method: 'GET', path, query: new URLSearchParams(query), ip: '1', token: session.token, headers: {} }),
  });
  const rider = as((await sign('/api/auth/signup', { name: 'Ray', phone: '9495550101', password: 'correct horse', churchId: 'a', zone: 'Zone a' })).session!);
  assert.equal((await rider.post('/api/portal/calendar/connect')).status, 400);
  const driver = as((await sign('/api/auth/signup', { name: 'Dee', phone: '9495550102', password: 'correct horse', churchId: 'a', zone: 'Zone a', isDriver: true, seats: '3' })).session!);
  const state = new URL(((await driver.post('/api/portal/calendar/connect')).body as { url: string }).url).searchParams.get('state')!;
  assert.equal((await rider.get('/api/portal/calendar/callback', `state=${state}&code=stolen`)).redirect, '/portal/profile?calendar=failed');
  const second = new URL(((await driver.post('/api/portal/calendar/connect')).body as { url: string }).url).searchParams.get('state')!;
  assert.equal((await driver.get('/api/portal/calendar/callback', 'state=made-up&code=x')).redirect, '/portal/profile?calendar=failed');
  assert.equal(f.db.data.Drivers[0].calendarRefreshToken ?? '', '');
  assert.equal((await driver.get('/api/portal/calendar/callback', `state=${second}&code=good`)).redirect, '/portal/profile?calendar=connected');
  assert.equal((await driver.get('/api/portal/calendar/callback', `state=${second}&code=again`)).redirect, '/portal/profile?calendar=failed');
  assert.ok(f.db.data.Drivers[0].calendarRefreshToken);
  assert.equal(((await driver.get('/api/portal')).body as { calendarConnected: boolean }).calendarConnected, true);
  const owner = as((await sign('/api/auth/login', { phone: '9495550000', password: 'owner-password' })).session!);
  const grid = (await owner.get('/api/admin/data/Drivers')).body as { headers: string[]; rows: { index: number; row: Record<string, string> }[] };
  assert.ok(!grid.headers.includes('calendarRefreshToken') && !JSON.stringify(grid).includes(f.db.data.Drivers[0].calendarRefreshToken));
  assert.equal((await owner.post('/api/admin/data/Drivers', { index: 0, original: grid.rows[0].row, values: { calendarRefreshToken: 'x' } })).status, 400);
  assert.equal((await owner.post('/api/admin/data/Drivers', { index: 0, original: grid.rows[0].row, values: { seatsAvailable: '5' } })).status, 200);
  assert.equal((await driver.post('/api/portal/calendar/disconnect')).status, 200);
  assert.equal(f.db.data.Drivers[0].calendarRefreshToken, '');
});
