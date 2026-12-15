import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures.js';
import { WebApp, type DiscordBridge, type WebResponse } from '../src/web/api.js';
import { hashPassword, normalizePhone, verifyPassword } from '../src/web/accounts.js';
import { createWebServer } from '../src/web/server.js';
import { createDemo } from '../src/web/demo.js';
import { Notifier } from '../src/services/notify.js';
import { Telnyx } from '../src/services/sms.js';
import { Bot } from '../src/bot.js';
import { discordFixture } from './fixtures.js';

/** One browser: keeps its cookie and CSRF token between calls, like the real client. */
function browser(app: WebApp, ip = '10.0.0.1') {
  let token: string | undefined; let csrf = '';
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-chariot': '1' }): Promise<WebResponse & { body: any }> => {
    const result = await app.handle({ method, path, body, token, ip, headers: { ...headers, 'x-chariot-csrf': csrf } });
    if (result.session === null) { token = undefined; csrf = ''; }
    else if (result.session) { token = result.session.token; csrf = result.session.csrf; }
    return result as WebResponse & { body: any };
  };
  return { get: (path: string) => call('GET', path), post: (path: string, body: unknown = {}) => call('POST', path, body), call };
}
function setup(options: { bridge?: boolean; minutes?: number; sms?: boolean; telnyx?: Telnyx } = {}) {
  const f = fixture();
  let clock = 1_000_000;
  const sent: { to: string; content: string }[] = []; const commands: unknown[] = [];
  const bridge: DiscordBridge = { command: async command => { commands.push(command); return ['Completed.']; } };
  const notifier = new Notifier(f.service, { dm: async (to, content) => { sent.push({ to, content }); }, sms: options.sms ? async (to, content) => { sent.push({ to, content }); } : undefined });
  const app = new WebApp({ service: f.service, bridge: options.bridge ? bridge : undefined, notifier: options.bridge || options.sms ? notifier : undefined, telnyx: options.telnyx, sessionMinutes: options.minutes ?? 30, clock: () => clock });
  return { ...f, app, sent, commands, advance: (ms: number) => { clock += ms; } };
}
const signup = { name: 'Web Rider', phone: '(949) 555-0101', password: 'correct horse', churchId: 'a', zone: 'Zone a', preferences: '' };
async function superAdmin(s: ReturnType<typeof setup>) {
  await s.app.accounts.bootstrap('9495550000', 'owner-password');
  const b = browser(s.app, '10.9.9.9');
  assert.equal((await b.post('/api/auth/login', { phone: '949-555-0000', password: 'owner-password' })).status, 200);
  return b;
}

test('passwords are stored as salted one-way hashes', async () => {
  const hash = await hashPassword('correct horse');
  assert.match(hash, /^scrypt\$/); assert.ok(!hash.includes('correct'));
  assert.notEqual(hash, await hashPassword('correct horse'));
  assert.equal(await verifyPassword('correct horse', hash), true);
  assert.equal(await verifyPassword('wrong', hash), false); assert.equal(await verifyPassword('anything', ''), false);
  assert.equal(normalizePhone('+1 (949) 555-0101'), '9495550101');
});
test('sign-up creates an account and a member under a web identity, then the portal can request and cancel a ride', async () => {
  const s = setup(); const b = browser(s.app);
  const created = await b.post('/api/auth/signup', signup);
  assert.equal(created.status, 200); assert.equal(created.body.user.role, 'MEMBER');
  const account = s.db.data.Accounts[0];
  assert.equal(account.phone, '9495550101'); assert.ok(!JSON.stringify(s.db.data.Accounts).includes('correct horse'));
  assert.deepEqual(s.db.data.Members.map(m => [m.churchId, m.discordId, m.profileStatus]), [['a', `web:${account.accountId}`, 'COMPLETE']]);
  assert.equal((await b.post('/api/portal/church/a/ride', { wanted: true })).status, 200);
  assert.deepEqual(s.db.data.RideRequests.map(r => [r.churchId, r.status, r.source]), [['a', 'PENDING', 'WEB']]);
  let portal = (await b.get('/api/portal')).body;
  assert.equal(portal.churches.find((c: any) => c.churchId === 'a').ride.status, 'PENDING');
  // A ride at the second church reuses the one profile, as in Discord.
  await b.post('/api/portal/church/b/ride', { wanted: true });
  assert.deepEqual(s.db.data.Members.map(m => [m.churchId, m.zone]), [['a', 'Zone a'], ['b', 'Zone a']]);
  await b.post('/api/portal/church/a/ride', { wanted: false });
  portal = (await b.get('/api/portal')).body;
  assert.equal(portal.churches.find((c: any) => c.churchId === 'a').ride.status, 'CANCELLED');
  assert.equal(s.db.data.RideRequests.length, 2);
});
test('sign-in checks the password, rejects a duplicate phone, and limits repeated guesses', async () => {
  const s = setup(); const b = browser(s.app);
  await b.post('/api/auth/signup', signup); await b.post('/api/auth/logout');
  assert.equal((await b.get('/api/portal')).status, 401);
  assert.equal((await browser(s.app).post('/api/auth/signup', signup)).status, 409);
  assert.equal((await b.post('/api/auth/login', { phone: signup.phone, password: 'nope' })).status, 401);
  assert.equal((await b.post('/api/auth/login', { phone: '5550000000', password: 'nope' })).status, 401);
  assert.equal((await b.post('/api/auth/login', { phone: '+1 949 555 0101', password: signup.password })).status, 200);
  await b.post('/api/auth/logout');
  for (let i = 0; i < 8; i++) await b.post('/api/auth/login', { phone: signup.phone, password: 'nope' });
  assert.equal((await b.post('/api/auth/login', { phone: signup.phone, password: signup.password })).status, 429);
});
test('writes need the app header and the session CSRF token; a session ends after inactivity', async () => {
  const s = setup({ minutes: 5 }); const b = browser(s.app);
  assert.equal((await b.call('POST', '/api/auth/signup', signup, {})).status, 403);
  await b.post('/api/auth/signup', signup);
  const stolen = browser(s.app);
  const token = (await s.app.handle({ method: 'GET', path: '/api/session', headers: {}, ip: 'x' })).body as { user: unknown };
  assert.equal(token.user, null);
  assert.equal((await stolen.post('/api/portal/church/a/ride', { wanted: true })).status, 401);
  s.advance(4 * 60_000); assert.equal((await b.get('/api/portal')).status, 200);
  // Looking at the session does not keep it alive; real activity does.
  s.advance(4 * 60_000); assert.equal((await b.get('/api/session')).body.user.name, 'Web Rider');
  s.advance(2 * 60_000); assert.equal((await b.get('/api/session')).body.user, null);
  assert.equal((await b.post('/api/portal/church/a/ride', { wanted: true })).status, 401);
});
test('a forgotten password is reset with a one-time code sent over Discord, and wrong codes run out', async () => {
  const s = setup({ bridge: true }); const b = browser(s.app);
  await b.post('/api/auth/signup', signup);
  s.db.data.Accounts[0].discordId = '123456789012345678';
  assert.deepEqual((await b.post('/api/auth/forgot', { phone: '0000000000' })).body, { ok: true });
  assert.equal(s.sent.length, 0);
  assert.deepEqual((await b.post('/api/auth/forgot', { phone: signup.phone })).body, { ok: true });
  assert.equal(s.sent[0].to, '123456789012345678');
  const code = /code is (\d{6})/.exec(s.sent[0].content)![1];
  assert.ok(!JSON.stringify(s.db.data.Accounts).includes(code));
  assert.equal((await b.post('/api/auth/reset', { phone: signup.phone, code: '000000', password: 'brand new pass' })).status, 400);
  assert.equal((await b.post('/api/auth/reset', { phone: signup.phone, code, password: 'short' })).status, 400);
  assert.equal((await b.post('/api/auth/reset', { phone: signup.phone, code, password: 'brand new pass' })).status, 200);
  assert.equal((await b.post('/api/auth/reset', { phone: signup.phone, code, password: 'another pass' })).status, 400);
  await b.post('/api/auth/logout');
  assert.equal((await b.post('/api/auth/login', { phone: signup.phone, password: signup.password })).status, 401);
  assert.equal((await b.post('/api/auth/login', { phone: signup.phone, password: 'brand new pass' })).status, 200);
  await b.post('/api/auth/forgot', { phone: signup.phone });
  const next = /code is (\d{6})/.exec(s.sent[1].content)![1];
  const other = browser(s.app, '10.0.0.2');
  for (let i = 0; i < 4; i++) await other.post('/api/auth/reset', { phone: signup.phone, code: 'BADCODE', password: 'brand new pass' });
  s.db.data.Accounts[0].resetAttempts = '5';
  assert.equal((await browser(s.app, '10.0.0.3').post('/api/auth/reset', { phone: '9495550101', code: next, password: 'brand new pass' })).status, 429);
});
test('someone registered in Discord must prove it with a code before the web account takes over that profile', async () => {
  const s = setup({ bridge: true }); const b = browser(s.app);
  await s.service.runChurch('a', c => s.service.register(c, '123456789012345678', { name: 'Discord Person', phone: '949.555.0101', zone: 'Zone a' }));
  const first = await b.post('/api/auth/signup', signup);
  assert.deepEqual(first.body, { needsCode: true, sent: true });
  assert.equal((await b.get('/api/session')).body.user, null);
  assert.equal(s.db.data.Members.length, 1); assert.equal(s.db.data.Accounts[0].passwordHash, '');
  assert.equal((await b.post('/api/auth/login', { phone: signup.phone, password: '' })).status, 401);
  const code = /code is (\d{6})/.exec(s.sent[0].content)![1];
  const done = await b.post('/api/auth/reset', { phone: signup.phone, code, password: signup.password });
  assert.equal(done.body.user.discordLinked, true);
  await b.post('/api/portal/church/a/ride', { wanted: true });
  assert.equal(s.db.data.Members.length, 1); assert.equal(s.db.data.RideRequests[0].memberId, s.db.data.Members[0].memberId);
});
test('members cannot reach admin routes, and a church admin cannot touch another church', async () => {
  const s = setup(); const owner = await superAdmin(s); const b = browser(s.app);
  await b.post('/api/auth/signup', signup);
  assert.equal((await b.get('/api/admin/overview')).status, 403);
  assert.equal((await b.get('/api/admin/church/a/week')).status, 403);
  assert.equal((await b.post('/api/admin/church/a/assign/run')).status, 403);
  const accountId = s.db.data.Accounts.find(a => a.phone === '9495550101')!.accountId;
  assert.equal((await owner.post(`/api/admin/accounts/${accountId}`, { role: 'ADMIN', adminChurches: [] })).status, 400);
  assert.equal((await owner.post(`/api/admin/accounts/${accountId}`, { role: 'ADMIN', adminChurches: ['a', 'nope'] })).status, 200);
  assert.equal(s.db.data.Accounts.find(a => a.accountId === accountId)!.adminChurches, 'a');
  // Their old session ended with the role change.
  assert.equal((await b.get('/api/admin/overview')).status, 401);
  await b.post('/api/auth/login', { phone: signup.phone, password: signup.password });
  assert.deepEqual((await b.get('/api/admin/overview')).body.churches.map((c: any) => c.churchId), ['a']);
  assert.equal((await b.get('/api/admin/church/a/week')).status, 200);
  assert.equal((await b.get('/api/admin/church/b/week')).status, 403);
  assert.equal((await b.post('/api/admin/church/b/settings', { churchName: 'Mine now' })).status, 403);
  assert.equal((await b.get('/api/admin/data/Members')).status, 403);
  assert.equal((await b.get('/api/admin/accounts')).status, 403);
  assert.equal((await b.post('/api/admin/church/a/settings', { churchName: 'Renamed', discordGuildId: '999999999999999999' })).status, 200);
  assert.equal(s.a.churchName, 'Church a'); // fixture reference is a copy source; check the store
  assert.equal(s.db.data.Churches[0].churchName, 'Renamed'); assert.equal(s.db.data.Churches[0].discordGuildId, 'guild-a');
  assert.equal((await owner.post(`/api/admin/accounts/${s.db.data.Accounts[0].accountId}`, { role: 'MEMBER' })).status, 400);
});
test('the assignment run seats riders per church, keeps seats on a rerun, frees a cancelled seat, and reset reuses rows', async () => {
  const s = setup(); const owner = await superAdmin(s);
  const riders = [browser(s.app, '1'), browser(s.app, '2'), browser(s.app, '3')];
  for (const [i, b] of riders.entries()) { await b.post('/api/auth/signup', { ...signup, name: `Rider ${i}`, phone: `94955502${i}0` }); await b.post('/api/portal/church/a/ride', { wanted: true }); }
  const driver = browser(s.app, '4');
  await driver.post('/api/auth/signup', { ...signup, name: 'Driver', phone: '9495550300', isDriver: true, seats: '2' });
  assert.equal(s.db.data.Drivers[0].isAvailableThisWeek, 'false');
  await driver.post('/api/portal/church/a/driver', { available: true });
  const other = browser(s.app, '5');
  await other.post('/api/auth/signup', { ...signup, name: 'B Driver', phone: '9495550400', churchId: 'b', zone: 'Zone b', isDriver: true, seats: '9' });
  await other.post('/api/portal/church/b/driver', { available: true });
  assert.deepEqual((await owner.post('/api/admin/church/a/assign/run')).body, { week: '2026-09-27', added: 3, updated: 0, seated: 2, unseated: 1 });
  const rows = () => s.db.data.Assignments.map(r => [r.churchId, r.assignmentStatus, r.seatPosition, r.driverId ? 'car' : '']);
  assert.deepEqual(rows(), [['a', 'ASSIGNED', '1', 'car'], ['a', 'ASSIGNED', '2', 'car'], ['a', 'UNASSIGNED', '', '']]);
  assert.ok(s.db.data.Assignments.every(r => r.driverId !== s.db.data.Drivers[1].driverId));
  // Unpublished: the rider still sees "pending". Published: they see their driver.
  const seatedIndex = s.db.data.Members.findIndex(m => m.memberId === s.db.data.Assignments[0].memberId);
  assert.equal((await riders[seatedIndex].get('/api/portal')).body.churches[0].ride.status, 'PENDING');
  await owner.post('/api/admin/church/a/publish', { published: true });
  const published = (await riders[seatedIndex].get('/api/portal')).body.churches[0];
  assert.deepEqual([published.ride.status, published.ride.driverName, published.ride.stop, published.ride.stops], ['ASSIGNED', 'Driver', 1, 2]);
  assert.equal((await driver.get('/api/portal')).body.churches[0].driver.passengers.length, 2);
  assert.equal((await browser(s.app, '6').post('/api/auth/signup', { ...signup, phone: '9495550999' })).status, 200);
  await owner.post('/api/admin/church/a/publish', { published: false });
  await riders[seatedIndex].post('/api/portal/church/a/ride', { wanted: false });
  assert.deepEqual((await owner.post('/api/admin/church/a/assign/run')).body, { week: '2026-09-27', added: 0, updated: 2, seated: 2, unseated: 0 });
  assert.equal(s.db.data.Assignments.length, 3); assert.equal(s.db.data.Assignments[0].assignmentStatus, 'CANCELLED');
  assert.deepEqual((await owner.post('/api/admin/church/a/assign/reset')).body, { cleared: 2 });
  await owner.post('/api/admin/church/a/assign/run');
  assert.equal(s.db.data.Assignments.length, 3);
  assert.equal(s.db.data.Assignments.filter(r => r.assignmentStatus === 'ASSIGNED').length, 2);
});
test('an admin can move a rider between cars and out of one, and seat numbers close up', async () => {
  const s = setup(); const owner = await superAdmin(s);
  for (let i = 0; i < 3; i++) { const b = browser(s.app, `r${i}`); await b.post('/api/auth/signup', { ...signup, name: `Rider ${i}`, phone: `94955502${i}0` }); await b.post('/api/portal/church/a/ride', { wanted: true }); }
  for (let i = 0; i < 2; i++) { const b = browser(s.app, `d${i}`); await b.post('/api/auth/signup', { ...signup, name: `Driver ${i}`, phone: `94955503${i}0`, isDriver: true, seats: '3' }); await b.post('/api/portal/church/a/driver', { available: true }); }
  await owner.post('/api/admin/church/a/assign/run');
  // Everyone shares a zone, so the planner fills one car first.
  const one = s.db.data.Assignments[0].driverId; const two = s.db.data.Drivers.find(d => d.driverId !== one)!.driverId;
  const members = s.db.data.Members.slice(0, 3).map(m => m.memberId);
  assert.ok(one && s.db.data.Assignments.every(r => r.driverId === one));
  assert.equal((await owner.post('/api/admin/church/a/assign/move', { memberId: members[0], driverId: two })).status, 200);
  const seat = (memberId: string) => { const r = s.db.data.Assignments.find(a => a.memberId === memberId)!; return [r.driverId, r.seatPosition, r.assignmentStatus]; };
  assert.deepEqual(seat(members[0]), [two, '1', 'ASSIGNED']);
  assert.deepEqual([seat(members[1])[1], seat(members[2])[1]].sort(), ['1', '2']);
  await owner.post('/api/admin/church/a/assign/move', { memberId: members[1], driverId: '' });
  assert.deepEqual(seat(members[1]), ['', '', 'UNASSIGNED']);
  assert.equal((await owner.post('/api/admin/church/a/assign/move', { memberId: members[0], driverId: 'someone-elses-driver' })).status, 400);
  assert.equal(s.db.data.Assignments.length, 3);
});
test('admin edits stay inside the church, an invite code activates a hand-added member, and results go out once', async () => {
  const s = setup({ bridge: true }); const owner = await superAdmin(s);
  s.db.data.Members.push({ memberId: 'sheet-1', churchId: 'a', name: 'Sheet Person', discordId: '', zone: 'Zone a', createdAt: '', phone: '949-555-0777', preferences: '', notificationPreference: '', profileStatus: 'COMPLETE', canDrive: '', discordUsername: '' });
  s.db.data.Members.push({ memberId: 'other-1', churchId: 'b', name: 'B Person', discordId: '223456789012345678', zone: 'Zone b', createdAt: '', phone: '1', preferences: '', notificationPreference: '', profileStatus: 'COMPLETE', canDrive: '', discordUsername: '' });
  assert.equal((await owner.post('/api/admin/church/a/member/other-1', { name: 'Hijacked' })).status, 404);
  assert.equal((await owner.post('/api/admin/church/a/member/sheet-1', { zone: 'Nowhere' })).status, 400);
  assert.equal((await owner.post('/api/admin/church/a/member/sheet-1', { name: 'Sheet P.', zone: 'Other / Not Listed' })).status, 200);
  assert.equal(s.db.data.Members[0].name, 'Sheet P.'); assert.equal(s.db.data.Members[1].name, 'B Person');
  const invite = (await owner.post('/api/admin/church/a/member/sheet-1/invite')).body;
  assert.match(invite.code, /^[A-Z2-9]{8}$/); assert.equal(invite.sent, false);
  assert.match(s.db.data.Members[0].discordId, /^web:/);
  const b = browser(s.app);
  assert.equal((await b.post('/api/auth/reset', { phone: '9495550777', code: invite.code.toLowerCase(), password: 'welcome aboard' })).status, 200);
  assert.equal((await b.get('/api/portal')).body.profile.name, 'Sheet P.');
  // Results: a Discord rider and driver get one DM each; a second send does nothing.
  await s.service.runChurch('a', c => s.service.register(c, '323456789012345678', { name: 'Disco Rider', phone: '5', zone: 'Zone a' }));
  await s.service.runChurch('a', c => s.service.register(c, '423456789012345678', { name: 'Disco Driver', phone: '6', zone: 'Zone a', isDriver: 'true', seatsAvailable: '4' }));
  s.advance(5000); // rows written outside the web app show up once the short read cache expires
  const week = (await owner.get('/api/admin/church/a/week')).body;
  const rider = week.members.find((m: any) => m.name === 'Disco Rider'); const driver = week.drivers.find((d: any) => d.name === 'Disco Driver');
  assert.equal((await owner.post('/api/admin/church/a/request', { memberId: rider.memberId, wanted: true })).status, 200);
  assert.equal((await owner.post(`/api/admin/church/a/driver/${driver.driverId}`, { available: true, seats: '5' })).status, 200);
  await owner.post('/api/admin/church/a/assign/run');
  s.sent.length = 0;
  assert.deepEqual((await owner.post('/api/admin/church/a/notify')).body, { sent: 2, failed: 0 });
  assert.deepEqual(s.sent.map(m => m.to).sort(), ['323456789012345678', '423456789012345678']);
  assert.match(s.sent.find(m => m.to === '423456789012345678')!.content, /1\. Disco Rider/);
  assert.deepEqual((await owner.post('/api/admin/church/a/notify')).body, { sent: 0, failed: 0 });
  assert.deepEqual((await owner.post('/api/admin/church/a/discord', { action: 'post' })).body, { lines: ['Completed.'] });
  assert.deepEqual(s.commands, [{ kind: 'post', churchId: 'a' }]);
});
test('schedules and broadcasts are validated like the Sheet rows the bot reads, and raw edits refuse a stale row', async () => {
  const s = setup(); const owner = await superAdmin(s);
  assert.equal((await owner.post('/api/admin/schedules', { jobId: 'new-job', enabled: true, churchId: 'a', day: 'Thurs', time: '12:00', command: '/rides post church:a' })).status, 400);
  assert.equal((await owner.post('/api/admin/schedules', { jobId: 'new-job', enabled: true, churchId: 'a', day: 'Friday', time: '17:30', command: '/rides post church:zzz' })).status, 400);
  assert.equal((await owner.post('/api/admin/schedules', { jobId: 'new-job', enabled: true, churchId: 'a', day: 'Friday', time: '17:30', command: '/rides post church:a' })).status, 200);
  assert.equal((await owner.post('/api/admin/schedules', { jobId: 'ask-a', enabled: false, churchId: 'a', day: 'Thursday', time: '13:00', command: '/rides ask-drivers church:a' })).status, 200);
  assert.deepEqual(s.db.data.Schedules.map(r => [r.jobId, r.enabled, r.time]), [['ask-a', 'FALSE', '13:00'], ['ask-b', 'TRUE', '12:00'], ['new-job', 'TRUE', '17:30']]);
  assert.equal((await owner.post('/api/admin/broadcasts', { broadcastId: 'sunday', type: 'post', churches: 'a, a', greeting: 'Hi' })).status, 400);
  assert.equal((await owner.post('/api/admin/broadcasts', { broadcastId: 'sunday', type: 'post', churches: 'a, b', greeting: 'Hi {weekDate}' })).status, 200);
  assert.equal((await owner.post('/api/admin/broadcasts/run', { broadcastId: 'sunday' })).status, 400);
  assert.equal((await owner.post('/api/admin/zones', { zoneName: 'New Hall', priority: '3', latitude: '33.6', longitude: '-117.8' })).status, 200);
  assert.equal((await owner.post('/api/admin/churches', { churchId: 'A', churchName: 'Dup', timezone: 'America/Los_Angeles' })).status, 400);
  assert.equal((await owner.post('/api/admin/churches', { churchId: 'CH03', churchName: 'Third', timezone: 'Mars/Olympus' })).status, 400);
  assert.equal((await owner.post('/api/admin/churches', { churchId: 'CH03', churchName: 'Third', timezone: 'America/Chicago' })).status, 200);
  assert.equal((await owner.get('/api/admin/data/Accounts')).status, 404);
  const zones = (await owner.get('/api/admin/data/Zones')).body;
  const target = zones.rows.find((r: any) => r.row.zoneName === 'New Hall');
  s.db.data.Zones[target.index].zonePriorityOrder = '7';
  assert.equal((await owner.post('/api/admin/data/Zones', { index: target.index, original: target.row, values: { zonePriorityOrder: '1' } })).status, 409);
  assert.equal((await owner.post('/api/admin/data/Zones', { index: target.index, original: { ...target.row, zonePriorityOrder: '7' }, values: { zonePriorityOrder: '1', bogus: 'x' } })).status, 400);
  assert.equal((await owner.post('/api/admin/data/Zones', { index: target.index, original: { ...target.row, zonePriorityOrder: '7' }, values: { zonePriorityOrder: '1' } })).status, 200);
  assert.equal(s.db.data.Zones[target.index].zonePriorityOrder, '1');
});
test('deleting an account anonymizes the person, cancels their open request, and ends the sign-in', async () => {
  const s = setup(); const b = browser(s.app);
  await b.post('/api/auth/signup', { ...signup, isDriver: true, seats: '3' }); await b.post('/api/portal/church/a/ride', { wanted: true });
  assert.equal((await b.post('/api/auth/delete', { password: 'wrong' })).status, 400);
  assert.equal((await b.post('/api/auth/delete', { password: signup.password })).status, 200);
  assert.deepEqual([s.db.data.Members[0].name, s.db.data.Members[0].phone, s.db.data.RideRequests[0].status, s.db.data.Drivers[0].isActive], ['Deleted User', '', 'CANCELLED', 'false']);
  assert.match(s.db.data.Members[0].discordId, /^deleted:/);
  assert.equal((await b.get('/api/portal')).status, 401);
  assert.equal((await b.post('/api/auth/login', { phone: signup.phone, password: signup.password })).status, 401);
  assert.equal((await browser(s.app).post('/api/auth/signup', signup)).status, 200);
});
test('/rides sync leaves a ride requested on the web alone', async () => {
  const s = setup(); const d = discordFixture(s);
  await s.service.runChurch('a', c => s.service.register(c, 'web:someone', { name: 'Web Rider', phone: '1', zone: 'Zone a' }));
  await s.service.runChurch('a', c => s.service.setRequest(c, 'web:someone', true, undefined, 'WEB'));
  await s.service.runChurch('a', c => s.service.register(c, 'reactor', { name: 'Reactor', phone: '2', zone: 'Zone a' }));
  await s.service.runChurch('a', c => s.service.reaction(c, 'reactor', 'post-a', true));
  await s.service.runChurch('a', c => (d.bot as Bot).reconcile(c));
  assert.deepEqual(s.db.data.RideRequests.map(r => [r.source ?? '', r.status]), [['WEB', 'PENDING'], ['', 'CANCELLED']]);
});
test('the HTTP server sets security headers, an HttpOnly cookie, and rejects non-JSON writes', async () => {
  const s = setup();
  const { server } = createWebServer({ service: s.service, staticDir: 'does-not-exist' });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const page = await fetch(`${base}/portal`);
    assert.equal(page.status, 503); assert.equal(page.headers.get('x-frame-options'), 'DENY'); assert.match(page.headers.get('content-security-policy')!, /default-src 'self'/); assert.match(page.headers.get('content-security-policy')!, /img-src 'self' data: https:\/\/tile\.openstreetmap\.org;/);
    assert.equal((await fetch(`${base}/api/auth/login`, { method: 'POST', body: 'phone=1', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 415);
    assert.equal((await fetch(`${base}/api/auth/signup`, { method: 'POST', body: JSON.stringify(signup), headers: { 'content-type': 'application/json' } })).status, 403);
    const ok = await fetch(`${base}/api/auth/signup`, { method: 'POST', body: JSON.stringify(signup), headers: { 'content-type': 'application/json', 'x-chariot': '1' } });
    assert.equal(ok.status, 200); assert.match(ok.headers.get('set-cookie')!, /^chariot_session=[\w-]+; Path=\/; HttpOnly; SameSite=Lax$/);
    assert.equal((await fetch(`${base}/package.json`)).status, 404);
  } finally { server.close(); }
});
test('the demo data set builds and its accounts can sign in', async () => {
  const demo = await createDemo(); const app = new WebApp(demo); const b = browser(app);
  const login = await b.post('/api/auth/login', { phone: demo.demo!.accounts[0].phone, password: demo.demo!.accounts[0].password });
  assert.equal(login.body.user.role, 'SUPER_ADMIN');
  const overview = (await b.get('/api/admin/overview')).body.churches;
  assert.equal(overview.length, 2); assert.ok(overview.every((c: any) => c.riders > 0 && c.drivers > 0));
  assert.equal((await b.post('/api/admin/church/CH01/assign/run')).status, 200);
});
