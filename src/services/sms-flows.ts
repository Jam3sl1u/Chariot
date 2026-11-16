import { InputError, truth, type Service } from '../service.js';
import type { Row } from '../sheets.js';
import { weekDate } from '../time.js';
import { recipientOf, type Notifier } from './notify.js';
import { toE164, type InboundSms } from './sms.js';

const STOP = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);
const START = new Set(['START', 'UNSTOP']);

/**
 * Asks every active driver who has not answered this week whether they can drive (PRD §8.5), over
 * their preferred channel. They answer by replying YES or NO to the text, or in the portal.
 * Call inside `service.runChurch`.
 */
export async function askDriversByMessage(service: Service, church: Row, notifier: Notifier) {
  const week = weekDate(church, service.now());
  if (church.assignmentCompletedWeek === week) throw new InputError('Assignments have run for this week, so drivers were not asked.');
  const members = await service.rows('Members', church);
  let sent = 0; let failed = 0;
  for (const driver of await service.rows('Drivers', church)) {
    if (driver.isActive?.toLowerCase() === 'false' || driver.askedWeek === week || driver.respondedWeek === week || (truth(driver.isAvailableThisWeek) && driver.availabilityWeek === week)) continue;
    const member = members.find(row => row.discordId && row.discordId === driver.discordId);
    const result = await notifier.send(recipientOf('DRIVER', driver.driverId, church.churchId, member, driver.discordId), 'DRIVER_AVAILABILITY_ASK',
      `[${church.churchName}] Can you drive this Sunday, ${week}? ${result_hint(notifier, member)}`);
    if (result.ok) { sent++; await service.patch('Drivers', church, { driverId: driver.driverId }, { askedWeek: week }); } else failed++;
  }
  return { sent, failed };
}
const result_hint = (notifier: Notifier, member: Row | undefined) => notifier.plan(recipientOf('DRIVER', '', '', member))[0] === 'SMS' ? 'Reply YES or NO.' : 'Open Chariot to answer, or react to the driver post.';

/**
 * Applies one inbound text: STOP/START change the opt-out, YES/NO set the sender's driver
 * availability in every church they drive for. Returns the reply to text back, if any.
 * Safe to receive twice: Telnyx retries, and an event already seen is ignored (BE-028).
 */
export async function handleInboundSms(service: Service, sms: InboundSms): Promise<string | undefined> {
  const fresh = await service.exclusive(async () => {
    if ((await service.db.read('WebhookEvents')).rows.some(row => row.eventId === sms.eventId)) return false;
    await service.db.save('WebhookEvents', { eventId: sms.eventId, source: 'telnyx', receivedAt: service.now().toISO()! });
    return true;
  });
  if (!fresh) return undefined;
  const word = sms.text.toUpperCase().replace(/[^A-Z]/g, '');
  const mine = (await service.db.read('Members')).rows.filter(member => toE164(member.phone) === sms.from);
  const inChurch = <T>(member: Row, work: (church: Row) => Promise<T>) => service.runChurch(member.churchId, work);
  if (STOP.has(word) || START.has(word)) {
    for (const member of mine) await inChurch(member, church => service.patch('Members', church, { memberId: member.memberId }, { smsOptedOut: String(STOP.has(word)) }));
    // The carrier sends its own confirmation for STOP; anything more from us would break the opt-out.
    return START.has(word) && mine.length ? 'Chariot: you will get ride texts again. Reply STOP to opt out.' : undefined;
  }
  if (word !== 'YES' && word !== 'NO') return mine.length ? 'Chariot: reply YES or NO to say whether you can drive this Sunday, or STOP to opt out of texts.' : undefined;
  const outcomes: string[] = [];
  for (const member of mine) {
    if (!member.discordId) continue;
    try {
      await inChurch(member, async church => {
        const driver = (await service.rows('Drivers', church)).find(row => row.discordId === member.discordId && row.isActive?.toLowerCase() !== 'false');
        if (!driver) return;
        await service.setAvailability(church, member.discordId, word === 'YES');
        outcomes.push(word === 'YES' ? `you are down to drive for ${church.churchName} this Sunday` : `you are marked as not driving for ${church.churchName} this Sunday`);
      });
    } catch (error) { if (!(error instanceof InputError)) throw error; outcomes.push(error.message); }
  }
  return outcomes.length ? `Chariot: ${outcomes.join('; ')}. Thank you!` : 'Chariot: this number is not signed up as a driver. Ask your church admin for help.';
}
