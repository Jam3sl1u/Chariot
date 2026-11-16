import { createPublicKey, verify } from 'node:crypto';

/** US numbers in any common format, or an international number written with a +, as E.164. */
export function toE164(phone: string | undefined) {
  const raw = (phone ?? '').trim(); const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : undefined;
  if (digits.length === 10) return `+1${digits}`;
  return digits.length === 11 && digits.startsWith('1') ? `+${digits}` : undefined;
}
export interface SmsConfig { apiKey: string; from: string; messagingProfileId?: string; publicKey?: string; statusWebhookUrl?: string }
/** Telnyx settings from the environment. Undefined when SMS is simply not set up; an error when it is half set up. */
export function smsConfig(env = process.env): SmsConfig | undefined {
  const apiKey = env.TELNYX_API_KEY?.trim(); const from = toE164(env.TELNYX_FROM_NUMBER);
  if (!apiKey && !env.TELNYX_FROM_NUMBER?.trim()) return undefined;
  if (!apiKey || !from) throw new Error('SMS needs both TELNYX_API_KEY and TELNYX_FROM_NUMBER (E.164, for example +18005550123).');
  return { apiKey, from, messagingProfileId: env.TELNYX_MESSAGING_PROFILE_ID?.trim() || undefined, publicKey: env.TELNYX_PUBLIC_KEY?.trim() || undefined, statusWebhookUrl: env.TELNYX_STATUS_WEBHOOK_URL?.trim() || undefined };
}
/** A failed send. `reason` is safe to store: it is Telnyx's error title or "timeout", never the message or number. */
export class SmsError extends Error { constructor(readonly reason: string) { super(`SMS failed: ${reason}`); } }
export interface InboundSms { eventId: string; from: string; text: string }

/** Telnyx messaging (PRD §2.9.1): one attempt per send with a 5-second limit, and signed inbound webhooks. */
export class Telnyx {
  constructor(private config: SmsConfig, private request: typeof fetch = fetch, private clock: () => number = Date.now) {}

  async send(to: string, text: string) {
    const number = toE164(to);
    if (!number) throw new SmsError('not a valid phone number');
    let response: Response;
    try {
      response = await this.request('https://api.telnyx.com/v2/messages', {
        method: 'POST', signal: AbortSignal.timeout(5000),
        headers: { Authorization: `Bearer ${this.config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: this.config.from, to: number, text, ...(this.config.messagingProfileId ? { messaging_profile_id: this.config.messagingProfileId } : {}), ...(this.config.statusWebhookUrl ? { webhook_url: this.config.statusWebhookUrl } : {}) }),
      });
    } catch (error) { throw new SmsError(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error'); }
    const body = await response.json().catch(() => ({})) as { data?: { id?: string }; errors?: { code?: string; title?: string }[] };
    if (!response.ok) throw new SmsError(`${body.errors?.[0]?.title ?? 'rejected'} (HTTP ${response.status}${body.errors?.[0]?.code ? `, code ${body.errors[0].code}` : ''})`.slice(0, 160));
    return { id: body.data?.id ?? '' };
  }

  /** True only for a body Telnyx signed with its Ed25519 key within the last five minutes. */
  verifyWebhook(rawBody: string, signature: string | undefined, timestamp: string | undefined) {
    if (!this.config.publicKey || !signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
    if (Math.abs(this.clock() / 1000 - Number(timestamp)) > 300) return false;
    try {
      // Telnyx publishes the raw 32-byte key; Node wants it wrapped as an SPKI document.
      const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(this.config.publicKey, 'base64')]), format: 'der', type: 'spki' });
      return verify(null, Buffer.from(`${timestamp}|${rawBody}`), key, Buffer.from(signature, 'base64'));
    } catch { return false; }
  }

  /** The text message in a webhook body, or undefined for delivery receipts and anything else. */
  static inbound(rawBody: string): InboundSms | undefined {
    try {
      const data = (JSON.parse(rawBody) as { data?: { id?: string; event_type?: string; payload?: { from?: { phone_number?: string }; text?: string } } }).data;
      const from = toE164(data?.payload?.from?.phone_number);
      return data?.event_type === 'message.received' && data.id && from ? { eventId: data.id, from, text: (data.payload?.text ?? '').trim() } : undefined;
    } catch { return undefined; }
  }
}
