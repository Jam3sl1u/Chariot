import { randomUUID } from 'node:crypto';
import type { Service } from '../service.js';
import type { Row } from '../sheets.js';
import { SmsError, toE164 } from './sms.js';

export type Channel = 'SMS' | 'DISCORD_DM';
export type NotificationType = 'SIGN_IN_CODE' | 'DRIVER_ASSIGNMENT' | 'MEMBER_ASSIGNMENT' | 'MEMBER_UNASSIGNED' | 'DRIVER_AVAILABILITY_ASK' | 'SMS_REPLY';
export interface Recipient { kind: 'MEMBER' | 'DRIVER' | 'ACCOUNT'; id: string; churchId: string; phone?: string; discordId?: string; preference?: string; smsOptedOut?: boolean }
export interface Channels { sms?: (to: string, text: string) => Promise<unknown>; dm?: (discordId: string, text: string) => Promise<unknown> }
const isDiscordId = (id: string | undefined) => !!id && /^\d{5,25}$/.test(id);
export const optedOut = (member: Row | undefined) => member?.smsOptedOut?.toLowerCase() === 'true';
/** Who to reach for a Members row (or the member behind a Drivers row). */
export const recipientOf = (kind: 'MEMBER' | 'DRIVER', id: string, churchId: string, member: Row | undefined, discordId?: string): Recipient =>
  ({ kind, id, churchId, phone: member?.phone, discordId: discordId ?? member?.discordId, preference: member?.notificationPreference, smsOptedOut: optedOut(member) });

/**
 * Sends one message over the right channel (PRD §8): the person's preferred channel first, the other
 * as fallback, never SMS to someone who opted out. One attempt per channel, each written to
 * NotificationLog without the message text or the phone number.
 */
export class Notifier {
  constructor(private service: Service, private channels: Channels) {}
  get sms() { return !!this.channels.sms; }
  get dm() { return !!this.channels.dm; }

  /** The channels that could reach this person right now, in the order they would be tried. */
  plan(to: Recipient): Channel[] {
    const usable: Channel[] = [];
    if (this.channels.sms && !to.smsOptedOut && toE164(to.phone)) usable.push('SMS');
    if (this.channels.dm && isDiscordId(to.discordId)) usable.push('DISCORD_DM');
    return to.preference === 'DISCORD_DM' ? usable.reverse() : usable;
  }
  async send(to: Recipient, type: NotificationType, text: string): Promise<{ ok: boolean; channel?: Channel }> {
    for (const channel of this.plan(to)) {
      try {
        if (channel === 'SMS') await this.channels.sms!(to.phone!, text); else await this.channels.dm!(to.discordId!, text);
        await this.log(to, type, channel, 'SENT', '');
        return { ok: true, channel };
      } catch (error) {
        const details = error && typeof error === 'object' ? error as { code?: unknown } : {};
        await this.log(to, type, channel, 'FAILED', error instanceof SmsError ? error.reason : typeof details.code === 'number' || typeof details.code === 'string' ? `code ${details.code}` : 'delivery failed');
      }
    }
    return { ok: false };
  }
  /** Logging is best effort: a store that cannot record the attempt must not stop the message. */
  private async log(to: Recipient, type: NotificationType, channel: Channel, status: 'SENT' | 'FAILED', failureReason: string) {
    // An append, so it needs no turn in the write queue (and sends often run inside one already).
    try { await this.service.db.save('NotificationLog', { logId: randomUUID(), churchId: to.churchId, recipientType: to.kind, recipientId: to.id, type, channel, status, failureReason, createdAt: this.service.now().toISO()! }); }
    catch { /* the NotificationLog tab or table is missing: run setup:sheets or db:migrate */ }
  }
}
