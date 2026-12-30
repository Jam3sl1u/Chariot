import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { along, buildBoard, buildTrip, list, ordinal, space } from '../web/designs/src/core/model.js';
import { arch, area, relax, shatter, slice, turn, type Point } from '../web/designs/src/core/geometry.js';
import { DESIGNS } from '../web/designs/src/list.js';

const near = (a: number, b: number, by = 1e-6) => assert.ok(Math.abs(a - b) < by, `${a} is not close to ${b}`);
const member = (memberId: string, name: string, zone = 'North') => ({ memberId, name, phone: '', zone, preferences: '', canDrive: false, pending: false, discordUsername: '', via: 'web' as const, hasLogin: true });
const driver = (driverId: string, name: string, seats: number, more = {}) => ({ driverId, memberId: `m-${driverId}`, name, seats, homeZone: 'North', active: true, available: true, pending: false, discordUsername: '', phone: '', ...more });
const request = (memberId: string, status = 'PENDING') => ({ requestId: `r-${memberId}`, memberId, status, source: 'web' as const });
const row = (memberId: string, driverId: string, stop: number, status = 'ASSIGNED') => ({ memberId, driverId, stop, status, reason: '', notified: false });
type Week = Parameters<typeof buildBoard>[0];
const week = (more: Partial<Week>): Week => ({ church: { churchId: 'CH01', churchName: 'Test Church' }, week: '2027-01-03', timezoneValid: true, published: false, discord: { connected: false, postLive: false, askLive: false }, zones: [], members: [], drivers: [], requests: [], assignments: [], ...more });

test('designs: a board seats riders in pickup order and counts who is left', () => {
  const board = buildBoard(week({
    members: [member('a', 'Ann Lee'), member('b', 'Ben Cho'), member('c', 'Cy Park'), member('d', 'Dee Fox')],
    drivers: [driver('d1', 'Dan Wu', 3), driver('d2', 'Off Duty', 4, { available: false })],
    requests: [request('a'), request('b'), request('c'), request('d', 'CANCELLED')], assignments: [row('a', 'd1', 2), row('b', 'd1', 1), row('c', '', 0, 'UNASSIGNED')],
  }));
  assert.deepEqual(board.cars.map(car => [car.name, car.free, car.riders.map(person => person.first)]), [['Dan Wu', 1, ['Ben', 'Ann']]]);
  assert.deepEqual(board.waiting.map(person => person.id), ['c']); assert.equal(board.seated, 2); near(board.settled, 2 / 3); assert.equal(board.status, '1 rider still needs a seat.');
});
test('designs: a driver who went unavailable still shows while they have riders', () => {
  const board = buildBoard(week({ members: [member('a', 'Ann Lee')], drivers: [driver('d1', 'Dan Wu', 0, { available: false })], requests: [request('a')], assignments: [row('a', 'd1', 1)] }));
  assert.equal(board.cars.length, 1); assert.equal(board.cars[0].free, 0); assert.equal(board.waiting.length, 0);
});
test('designs: a rider sees their own stop and nobody else’s name', () => {
  const trip = buildTrip({ churchId: 'CH01', churchName: 'Test Church', week: '2027-01-03', published: true, joined: true, pickup: 'South', driver: null, ride: { status: 'ASSIGNED', driverName: 'Dan Wu', stop: 2, stops: 2, route: ['North', 'East', 'South'] } });
  assert.equal(trip.state, 'seated'); assert.equal(trip.start, 'North'); assert.deepEqual(trip.stops.map(stop => [stop.zone, stop.name, stop.mine]), [['East', '', false], ['South', 'You', true]]); assert.match(trip.detail, /2nd of 2 stops/);
});
test('designs: small words', () => { assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 112].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '112th']); assert.equal(list(['A']), 'A'); assert.equal(list(['A', 'B', 'C']), 'A, B and C'); });
test('designs: stops keep their order, their spacing and stay on the road', () => {
  assert.deepEqual(space([0, 5, 10], 10, 12, 2), [0, 6, 12]);
  for (const stops of [[0, 0, 0, 0], [9, 9.1, 9.2, 10], [0, 10], [3]]) { const x = space(stops, 10, 12, 2); x.forEach((at, i) => { assert.ok(at >= 0 && at <= 12 + 1e-9); if (i) assert.ok(at - x[i - 1] >= 2 - 1e-9); }); }
  const crowded = space(Array(20).fill(0), 10, 12, 2); near(crowded[0], 0); near(crowded[19], 12); assert.deepEqual(space([], 10, 12, 2), []);
  const points = [{ zoneName: 'A', latitude: 33.64, longitude: -117.84 }, { zoneName: 'B', latitude: 33.65, longitude: -117.84 }, { zoneName: 'No pin', latitude: null, longitude: null }];
  const [a, unknown, b] = along('A', ['A', 'No pin', 'B'], points); assert.equal(a, 0); assert.equal(unknown, 0); assert.ok(b >= 0 && b < 1);
});
test('designs: cut glass fills its window without overlapping', () => {
  const outline = arch(4, 8); const spots: Point[] = [[-1, -2], [1, -2], [0, 0], [-0.8, 1.5], [0.8, 1.5]]; const sites = relax(spots, outline, 3).map((at, owner) => ({ at, owner }));
  const whole = shatter(sites, outline, 0, 0); near(whole.reduce((sum, shard) => sum + area(shard.poly), 0), area(outline), 1e-6);
  const leaded = shatter(sites, outline, 0.05, 0.1); assert.equal(leaded.length, 5); leaded.forEach((shard, i) => assert.ok(area(shard.poly) < area(whole[i].poly)));
  assert.equal(shatter([{ at: [0, 0], owner: 1 }, { at: [0, 0], owner: 2 }], outline).length, 1);
});
test('designs: a wheel turns the short way round', () => {
  near(turn(0, Math.PI / 2), Math.PI / 2); near(turn(0.1, Math.PI * 2), -0.1); near(Math.abs(turn(0, Math.PI)), Math.PI); near(turn(-7, -7 + Math.PI * 4), 0);
  assert.equal(slice(0, 1, () => 1, () => 2, 0.05).length, slice(0, 1, () => 1, () => 2).length);
});
test('designs: five ideas and three combinations, each with a screen and a picture', () => {
  const root = new URL('../web/designs/', import.meta.url); const built = readdirSync(new URL('src/designs/', root)).filter(name => !name.startsWith('.')).sort();
  assert.deepEqual(DESIGNS.map(design => design.id).sort(), built); assert.equal(DESIGNS.filter(design => !design.from).length, 5);
  for (const design of DESIGNS) { assert.ok(existsSync(new URL(`src/designs/${design.id}/index.tsx`, root)), design.id); assert.ok(existsSync(new URL(`shots/${design.id}.jpg`, root)), `${design.id} picture`); design.from?.forEach(id => assert.ok(DESIGNS.some(other => other.id === id && !other.from))); }
});
