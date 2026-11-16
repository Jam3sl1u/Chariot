import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { fixture } from './fixtures.js';
import { Notifier, recipientOf } from '../src/services/notify.js';
import { SmsError, Telnyx, smsConfig, toE164 } from '../src/services/sms.js';
import { askDriversByMessage, handleInboundSms } from '../src/services/sms-flows.js';
import { WebApp } from '../src/web/api.js';
import { createWebServer } from '../src/web/server.js';

const keys = generateKeyPairSync('ed25519');
const publicKey = Buffer.from(keys.publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64');
const signed = (body: string, at = Math.floor(Date.now() / 1000)) => ({ signature: sign(null, Buffer.from(`${at}|${body}`), keys.privateKey).toString('base64'), timestamp: String(at) });
const inbound = (id: string, from: string, text: string) => JSON.stringify({ data: { id, event_type: 'message.received', payload: { from: { phone_number: from }, to: [{ phone_number: '+18005550123' }], text } } });
const config = { apiKey: 'KEY-secret', from: '+18005550123', messagingProfileId: 'profile-1', publicKey };
function channels() {
  const sent: { channel: string; to: string; text: string }[] = []; const failing = new Set<string>();
  return { sent, failing, sms: async (to: string, text: string) => { if (failing.has('SMS')) throw new SmsError('timeout'); sent.push({ channel: 'SMS', to, text }); }, dm: async (to: string, text: string) => { if (failing.has('DM')) throw Object.assign(new Error('x'), { code: 50007 }); sent.push({ channel: 'DM', to, text }); } };
}

test('phone numbers are normalized to E.164 or rejected', () => {
  assert.equal(toE164('(949) 555-0101'), '+19495550101'); assert.equal(toE164('1-949-555-0101'), '+19495550101'); assert.equal(toE164('+44 20 7946 0958'), '+442079460958');
  assert.equal(toE164('555-0101'), undefined); assert.equal(toE164(''), undefined);
});
test('SMS is off when unconfigured and refuses a half-configured setup', () => {
  assert.equal(smsConfig({}), undefined);
  assert.throws(() => smsConfig({ TELNYX_API_KEY: 'k' }), /TELNYX_FROM_NUMBER/);
  assert.equal(smsConfig({ TELNYX_API_KEY: 'k', TELNYX_FROM_NUMBER: '800-555-0123' })!.from, '+18005550123');
});
test('a Telnyx send posts the documented body, and failures carry a safe reason only', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  let reply: () => Response | Promise<Response> = () => Response.json({ data: { id: 'msg-1' } });
  const telnyx = new Telnyx(config, (async (url: string, init: RequestInit) => { calls.push({ url, init }); return reply(); }) as typeof fetch);
  assert.deepEqual(await telnyx.send('949 555 0101', 'Hello'), { id: 'msg-1' });
  assert.equal(calls[0].url, 'https://api.telnyx.com/v2/messages');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer KEY-secret');
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { from: '+18005550123', to: '+19495550101', text: 'Hello', messaging_profile_id: 'profile-1' });
  reply = () => Response.json({ errors: [{ code: '40300', title: "Invalid 'to' phone number", detail: 'The number +19495550101 is bad' }] }, { status: 400 });
  await assert.rejects(telnyx.send('9495550101', 'secret text'), (error: SmsError) => error.reason === "Invalid 'to' phone number (HTTP 400, code 40300)" && !error.message.includes('9495550101') && !error.message.includes('secret text'));
  reply = () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }); };
  await assert.rejects(telnyx.send('9495550101', 'x'), (error: SmsError) => error.reason === 'timeout');
  await assert.rejects(telnyx.send('12', 'x'), /not a valid phone number/);
  assert.equal(calls.length, 3);
});
test('webhooks are accepted only with a fresh, valid Ed25519 signature', () => {
  const telnyx = new Telnyx(config); const body = inbound('evt-1', '+19495550101', 'YES');
  const good = signed(body);
  assert.equal(telnyx.verifyWebhook(body, good.signature, good.timestamp), true);
  assert.equal(telnyx.verifyWebhook(body.replace('YES', 'NO'), good.signature, good.timestamp), false);
  assert.equal(telnyx.verifyWebhook(body, good.signature, String(Number(good.timestamp) + 1)), false);
  const old = signed(body, Math.floor(Date.now() / 1000) - 3600);
  assert.equal(telnyx.verifyWebhook(body, old.signature, old.timestamp), false);
  assert.equal(telnyx.verifyWebhook(body, undefined, good.timestamp), false);
  assert.equal(new Telnyx({ ...config, publicKey: undefined }).verifyWebhook(body, good.signature, good.timestamp), false);
  assert.deepEqual(Telnyx.inbound(body), { eventId: 'evt-1', from: '+19495550101', text: 'YES' });
  assert.equal(Telnyx.inbound(JSON.stringify({ data: { id: 'x', event_type: 'message.finalized' } })), undefined);
});
test('the preferred channel is tried first, the other is the fallback, and an opt-out never gets a text', async () => {
  const f = fixture(); const c = channels(); const notifier = new Notifier(f.service, c);
  const person = { kind: 'MEMBER' as const, id: 'm1', churchId: 'a', phone: '(949) 555-0101', discordId: '123456789012345678' };
  assert.deepEqual(notifier.plan({ ...person, preference: 'SMS' }), ['SMS', 'DISCORD_DM']);
  assert.deepEqual(notifier.plan({ ...person, preference: 'DISCORD_DM' }), ['DISCORD_DM', 'SMS']);
  assert.deepEqual(notifier.plan({ ...person, preference: 'SMS', smsOptedOut: true }), ['DISCORD_DM']);
  assert.deepEqual(notifier.plan({ ...person, discordId: 'web:abc', smsOptedOut: true }), []);
  assert.deepEqual(await notifier.send({ ...person, preference: 'DISCORD_DM' }, 'MEMBER_ASSIGNMENT', 'private words'), { ok: true, channel: 'DISCORD_DM' });
  c.failing.add('SMS');
  assert.deepEqual(await notifier.send({ ...person, preference: 'SMS' }, 'MEMBER_ASSIGNMENT', 'private words'), { ok: true, channel: 'DISCORD_DM' });
  c.failing.add('DM');
  assert.deepEqual(await notifier.send({ ...person, preference: 'SMS' }, 'MEMBER_ASSIGNMENT', 'private words'), { ok: false });
  assert.deepEqual(f.db.data.NotificationLog.map(r => [r.channel, r.status, r.failureReason]), [['DISCORD_DM', 'SENT', ''], ['SMS', 'FAILED', 'timeout'], ['DISCORD_DM', 'SENT', ''], ['SMS', 'FAILED', 'timeout'], ['DISCORD_DM', 'FAILED', 'code 50007']]);
  assert.ok(!JSON.stringify(f.db.data.NotificationLog).includes('private words') && !JSON.stringify(f.db.data.NotificationLog).includes('555'));
});
test('inbound texts: STOP opts out, YES and NO set driver availability, and a retried event is applied once', async () => {
  const f = fixture();
  await f.service.runChurch('a', c => f.service.register(c, 'web:driver', { name: 'Dee', phone: '949-555-0101', zone: 'Zone a', isDriver: 'true', seatsAvailable: '3' }));
  await f.service.runChurch('a', c => f.service.register(c, 'web:rider', { name: 'Ray', phone: '949-555-0202', zone: 'Zone a' }));
  const text = (id: string, from: string, body: string) => handleInboundSms(f.service, { eventId: id, from, text: body });
  assert.match((await text('e1', '+19495550101', ' yes! '))!, /down to drive for Church a/);
  assert.equal(f.db.data.Drivers[0].isAvailableThisWeek, 'true');
  assert.match((await text('e2', '+19495550101', 'No'))!, /not driving for Church a/);
  assert.equal(await text('e2', '+19495550101', 'YES'), undefined);
  assert.equal(f.db.data.Drivers[0].isAvailableThisWeek, 'false');
  assert.match((await text('e3', '+19495550202', 'YES'))!, /not signed up as a driver/);
  assert.match((await text('e4', '+19495550202', 'what time?'))!, /reply YES or NO/);
  assert.equal(await text('e5', '+15550000000', 'hello'), undefined);
  assert.equal(await text('e6', '+19495550101', 'STOP'), undefined);
  assert.equal(f.db.data.Members[0].smsOptedOut, 'true'); assert.equal(f.db.data.Members[1].smsOptedOut ?? '', '');
  assert.match((await text('e7', '+19495550101', 'START'))!, /ride texts again/);
  assert.equal(f.db.data.Members[0].smsOptedOut, 'false');
  assert.equal(f.db.data.WebhookEvents.length, 7);
});
test('drivers who have not answered are asked once, over their own channel', async () => {
  const f = fixture(); const c = channels(); const notifier = new Notifier(f.service, c);
  await f.service.runChurch('a', ch => f.service.register(ch, 'web:one', { name: 'One', phone: '949-555-0101', zone: 'Zone a', isDriver: 'true', seatsAvailable: '3' }));
  await f.service.runChurch('a', ch => f.service.register(ch, '223456789012345678', { name: 'Two', phone: '949-555-0102', zone: 'Zone a', isDriver: 'true', seatsAvailable: '3' }));
  await f.service.runChurch('a', ch => f.service.register(ch, 'web:three', { name: 'Three', phone: '949-555-0103', zone: 'Zone a', isDriver: 'true', seatsAvailable: '3' }));
  await f.service.runChurch('a', ch => f.service.setAvailability(ch, 'web:three', true));
  assert.deepEqual(await f.service.runChurch('a', ch => askDriversByMessage(f.service, ch, notifier)), { sent: 2, failed: 0 });
  assert.deepEqual(c.sent.map(m => [m.channel, m.to, /Reply YES or NO/.test(m.text)]), [['SMS', '949-555-0101', true], ['DM', '223456789012345678', false]]);
  assert.deepEqual(await f.service.runChurch('a', ch => askDriversByMessage(f.service, ch, notifier)), { sent: 0, failed: 0 });
});
test('on the web: a code reaches a web-only account by text, results go out by text, and the webhook needs a signature', async () => {
  const f = fixture(); const c = channels(); const notifier = new Notifier(f.service, { sms: c.sms });
  const telnyx = new Telnyx(config);
  const { server, app } = createWebServer({ service: f.service, notifier, telnyx, staticDir: 'does-not-exist' });
  const post = (path: string, body: unknown, extra: Record<string, string> = {}) => app.handle({ method: 'POST', path, body, ip: '1', headers: { 'x-chariot': '1', ...extra } });
  const made = await post('/api/auth/signup', { name: 'Web Rider', phone: '(949) 555-0101', password: 'correct horse', churchId: 'a', zone: 'Zone a' });
  assert.equal((made.body as { config: { sms: boolean } }).config.sms, true);
  await post('/api/auth/forgot', { phone: '9495550101' });
  assert.deepEqual([c.sent[0].channel, c.sent[0].to], ['SMS', '9495550101']);
  const code = /code is (\d{6})/.exec(c.sent[0].text)![1];
  assert.equal((await post('/api/auth/reset', { phone: '9495550101', code, password: 'brand new pass' })).status, 200);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true });
    await f.service.runChurch('a', ch => f.service.register(ch, 'web:driver', { name: 'Dee', phone: '949-555-0303', zone: 'Zone a', isDriver: 'true', seatsAvailable: '3' }));
    const body = inbound('evt-9', '+19495550303', 'YES'); const good = signed(body);
    assert.equal((await fetch(`${base}/api/webhooks/telnyx`, { method: 'POST', body, headers: { 'telnyx-signature-ed25519': 'AAAA', 'telnyx-timestamp': good.timestamp } })).status, 401);
    assert.equal(f.db.data.Drivers[0].isAvailableThisWeek, 'false');
    const ok = await fetch(`${base}/api/webhooks/telnyx`, { method: 'POST', body, headers: { 'telnyx-signature-ed25519': good.signature, 'telnyx-timestamp': good.timestamp } });
    assert.deepEqual([ok.status, await ok.json()], [200, { received: true }]);
    assert.equal(f.db.data.Drivers[0].isAvailableThisWeek, 'true');
    assert.match(c.sent.at(-1)!.text, /down to drive/); assert.equal(c.sent.at(-1)!.to, '+19495550303');
  } finally { server.close(); }
  assert.ok(recipientOf('MEMBER', 'm', 'a', f.db.data.Members[0]).phone);
});
