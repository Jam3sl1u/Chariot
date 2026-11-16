import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures.js';
import { DistanceMatrix, GeoError, Geocoder } from '../src/services/geo.js';
import { WebApp } from '../src/web/api.js';

test('address lookups identify the app, run one at a time a second apart, and report no match plainly', async () => {
  const calls: { url: string; agent: string; at: number }[] = []; let now = 10_000; const slept: number[] = [];
  const answers: unknown[] = [[{ lat: '33.6434', lon: '-117.8419', display_name: 'Berkeley Court, Irvine' }], [], 'fail'];
  const geocoder = new Geocoder('Chariot/1.0 (test)', (async (url: string, init: RequestInit) => {
    calls.push({ url, agent: (init.headers as Record<string, string>)['User-Agent'], at: now });
    const answer = answers.shift();
    return answer === 'fail' ? new Response('', { status: 503 }) : Response.json(answer);
  }) as typeof fetch, () => now, async ms => { slept.push(ms); now += ms; });
  const all = await Promise.allSettled([geocoder.lookup('Berkeley Court, Irvine, CA'), geocoder.lookup('Nowhere at all'), geocoder.lookup('x')]);
  assert.deepEqual((all[0] as PromiseFulfilledResult<unknown>).value, { latitude: 33.6434, longitude: -117.8419, displayName: 'Berkeley Court, Irvine' });
  assert.equal((all[1] as PromiseFulfilledResult<unknown>).value, undefined);
  assert.ok((all[2] as PromiseRejectedResult).reason instanceof GeoError);
  assert.match(calls[0].url, /^https:\/\/nominatim\.openstreetmap\.org\/search\?q=Berkeley\+Court%2C\+Irvine%2C\+CA&format=json&limit=1/);
  assert.equal(calls[0].agent, 'Chariot/1.0 (test)');
  assert.deepEqual(slept, [1000, 1000]); assert.deepEqual(calls.map(call => call.at), [10_000, 11_000, 12_000]);
  assert.equal(Geocoder.fromEnv({}), undefined);
});
test('driving distances cover each pair once, skip pairs with no route, and split large lists into 25 by 25 requests', async () => {
  const requests: { origins: number; destinations: number }[] = [];
  const fake = (async (url: string) => {
    const params = new URL(url).searchParams; const origins = params.get('origins')!.split('|'); const destinations = params.get('destinations')!.split('|');
    requests.push({ origins: origins.length, destinations: destinations.length });
    assert.equal(params.get('key'), 'maps-key');
    return Response.json({ status: 'OK', rows: origins.map(from => ({ elements: destinations.map(to => from === '0,2' || to === '0,2' ? { status: 'ZERO_RESULTS' } : { status: 'OK', distance: { value: 1000 }, duration: { value: 90 } }) })) });
  }) as typeof fetch;
  const points = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `P${i}`, latitude: 0, longitude: i }));
  const small = await new DistanceMatrix('maps-key', fake).pairs(points(4));
  assert.deepEqual(small.map(pair => `${pair.locationA}-${pair.locationB}`), ['P0-P1', 'P0-P3', 'P1-P3']);
  assert.deepEqual([small[0].distanceFeet, small[0].distanceMiles, small[0].driveSeconds], [3281, 0.621, 90]);
  requests.length = 0;
  const large = await new DistanceMatrix('maps-key', fake).pairs(points(30));
  assert.equal(large.length, 30 * 29 / 2 - 29);
  assert.deepEqual(requests, [{ origins: 25, destinations: 25 }, { origins: 25, destinations: 5 }, { origins: 5, destinations: 5 }]);
  await assert.rejects(new DistanceMatrix('k', (async () => Response.json({ status: 'REQUEST_DENIED' })) as typeof fetch).pairs(points(2)), /REQUEST_DENIED.*Nothing was changed/);
});
test('recomputing distances writes new and changed pairs only, and a Google failure leaves the old ones whole', async () => {
  const f = fixture();
  f.db.data.Zones.length = 0;
  for (const [i, name] of ['Mesa', 'Verano', 'Plaza'].entries()) f.db.data.Zones.push({ zoneId: `z${i}`, zoneName: name, zonePriorityOrder: '1', latitude: '33.6', longitude: String(-117.8 - i / 100) });
  f.db.data.Zones.push({ zoneId: 'z9', zoneName: 'No coordinates', zonePriorityOrder: '9', latitude: '', longitude: '' });
  f.db.data.ZoneDistances.push({ locationA: 'Verano', locationB: 'Mesa', distanceFeet: '3281', distanceMiles: '0.621' }, { locationA: 'Mesa', locationB: 'Plaza', distanceFeet: '1', distanceMiles: '0' });
  let fail = false;
  const distances = new DistanceMatrix('k', (async (url: string) => { const n = new URL(url).searchParams.get('origins')!.split('|').length; return Response.json(fail ? { status: 'OVER_QUERY_LIMIT' } : { status: 'OK', rows: Array.from({ length: n }, () => ({ elements: Array.from({ length: n }, () => ({ status: 'OK', distance: { value: 1000 }, duration: { value: 60 } })) })) }); }) as typeof fetch);
  const app = new WebApp({ service: f.service, distances });
  await app.accounts.bootstrap('9495550000', 'owner-password');
  const login = await app.handle({ method: 'POST', path: '/api/auth/login', ip: '1', headers: { 'x-chariot': '1' }, body: { phone: '9495550000', password: 'owner-password' } });
  const post = (path: string) => app.handle({ method: 'POST', path, ip: '1', token: login.session!.token, headers: { 'x-chariot': '1', 'x-chariot-csrf': login.session!.csrf }, body: {} });
  assert.deepEqual((await post('/api/admin/zones/distances')).body, { pairs: 3, written: 2, expected: 3 });
  assert.deepEqual(f.db.data.ZoneDistances.map(r => [r.locationA, r.locationB, r.distanceFeet]), [['Verano', 'Mesa', '3281'], ['Mesa', 'Plaza', '3281'], ['Verano', 'Plaza', '3281']]);
  fail = true; f.db.data.ZoneDistances[0].distanceFeet = '5';
  const failed = await post('/api/admin/zones/distances');
  assert.equal(failed.status, 502); assert.equal(f.db.data.ZoneDistances[0].distanceFeet, '5');
  assert.equal((await post('/api/admin/zones/lookup')).status, 400);
});
