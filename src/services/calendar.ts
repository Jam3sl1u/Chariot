import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DateTime } from 'luxon';
import { truth, type Service } from '../service.js';
import type { Row } from '../sheets.js';
import { weekDate } from '../time.js';

const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
export interface CalendarConfig { clientId: string; clientSecret: string; redirectUri: string; key: Buffer }
/** Google Calendar settings from the environment. Undefined when not set up; an error when half set up. */
export function calendarConfig(env = process.env): CalendarConfig | undefined {
  const names = ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI', 'CALENDAR_TOKEN_ENC_KEY'] as const;
  const values = names.map(name => env[name]?.trim() ?? '');
  if (values.every(value => !value)) return undefined;
  const missing = names.filter((_, i) => !values[i]);
  if (missing.length) throw new Error(`Google Calendar needs all four settings; missing ${missing.join(', ')}.`);
  const key = Buffer.from(values[3], 'base64');
  if (key.length !== 32) throw new Error('CALENDAR_TOKEN_ENC_KEY must be 32 random bytes in base64 (openssl rand -base64 32).');
  return { clientId: values[0], clientSecret: values[1], redirectUri: values[2], key };
}
/** The driver took back access in their Google account, or the token expired. */
export class CalendarRevoked extends Error {}
export interface CalendarEvent { summary: string; location: string; description: string; date: string }

/**
 * Google Calendar for drivers (PRD §2.9.4): each driver connects their own calendar, and their
 * Sunday pickups appear on it. Only the events scope is requested. Refresh tokens are stored
 * encrypted (AES-256-GCM); access tokens are fetched when needed and never stored.
 */
export class GoogleCalendar {
  constructor(private config: CalendarConfig, private request: typeof fetch = fetch) {}

  encrypt(text: string) {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', this.config.key, iv);
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
  }
  decrypt(stored: string) {
    const raw = Buffer.from(stored, 'base64'); const decipher = createDecipheriv('aes-256-gcm', this.config.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
  /** Where to send the driver to grant access. `state` ties the answer back to their session. */
  consentUrl(state: string) {
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: this.config.clientId, redirect_uri: this.config.redirectUri, response_type: 'code', scope: SCOPE, access_type: 'offline', prompt: 'consent', state })}`;
  }
  private async token(form: Record<string, string>) {
    const response = await this.request('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: this.config.clientId, client_secret: this.config.clientSecret, ...form }), signal: AbortSignal.timeout(10_000) });
    const body = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; error?: string };
    if (body.error === 'invalid_grant') throw new CalendarRevoked('Google Calendar access was withdrawn.');
    if (!response.ok) throw new Error(`Google token request failed (HTTP ${response.status})`);
    return body;
  }
  /** Trades the one-time code from Google for the encrypted refresh token to store. */
  async connect(code: string) {
    const body = await this.token({ grant_type: 'authorization_code', code, redirect_uri: this.config.redirectUri });
    if (!body.refresh_token) throw new Error('Google did not return a refresh token.');
    return this.encrypt(body.refresh_token);
  }
  private async access(storedToken: string) {
    let refresh: string;
    try { refresh = this.decrypt(storedToken); } catch { throw new CalendarRevoked('Stored calendar token could not be read.'); }
    const body = await this.token({ grant_type: 'refresh_token', refresh_token: refresh });
    if (!body.access_token) throw new Error('Google did not return an access token.');
    return body.access_token;
  }
  private async call(storedToken: string, method: string, url: string, body?: unknown) {
    const response = await this.request(url, { method, headers: { Authorization: `Bearer ${await this.access(storedToken)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10_000) });
    if (response.status === 401) throw new CalendarRevoked('Google Calendar access was withdrawn.');
    return response;
  }
  /** Creates the event, or updates it when `eventId` still exists. Returns the event's ID. */
  async save(storedToken: string, eventId: string | undefined, event: CalendarEvent) {
    // An all-day event on the Sunday: Chariot does not know each church's pickup time.
    const payload = { summary: event.summary, location: event.location, description: event.description, start: { date: event.date }, end: { date: DateTime.fromISO(event.date).plus({ days: 1 }).toISODate() } };
    if (eventId) {
      const updated = await this.call(storedToken, 'PATCH', `${EVENTS}/${encodeURIComponent(eventId)}`, payload);
      if (updated.ok) return eventId;
      if (updated.status !== 404 && updated.status !== 410) throw new Error(`Calendar update failed (HTTP ${updated.status})`);
    }
    const created = await this.call(storedToken, 'POST', EVENTS, payload);
    const body = await created.json().catch(() => ({})) as { id?: string };
    if (!created.ok || !body.id) throw new Error(`Calendar create failed (HTTP ${created.status})`);
    return body.id;
  }
  async remove(storedToken: string, eventId: string) {
    const response = await this.call(storedToken, 'DELETE', `${EVENTS}/${encodeURIComponent(eventId)}`);
    if (!response.ok && response.status !== 404 && response.status !== 410) throw new Error(`Calendar delete failed (HTTP ${response.status})`);
  }
}

/**
 * Brings connected drivers' calendars in line with this week's cars: an event for a driver with
 * riders, none for a driver without. Never throws: a calendar problem must not hold up publishing
 * or notifications (BE-035), and the next sync tries again. A withdrawn grant disconnects that driver.
 */
export async function syncCalendars(service: Service, churchId: string, calendar: GoogleCalendar) {
  const result = { saved: 0, removed: 0, failed: 0, disconnected: 0 };
  try {
    const church = await service.resolveChurch(churchId);
    if (!church) return result;
    const week = weekDate(church, service.now());
    const published = church.assignmentCompletedWeek === week;
    const members = new Map((await service.rows('Members', church)).map(member => [member.memberId, member]));
    const assignments = (await service.rows('Assignments', church)).filter(row => row.weekDate === week && (row.assignmentStatus || (row.driverId ? 'ASSIGNED' : '')) === 'ASSIGNED');
    for (const driver of (await service.rows('Drivers', church)).filter(row => row.calendarRefreshToken)) {
      const riders = published ? assignments.filter(row => row.driverId === driver.driverId).sort((a, b) => Number(a.seatPosition) - Number(b.seatPosition)) : [];
      const current = driver.calendarEventWeek === week ? driver.calendarEventId : '';
      const patch = (values: Row) => service.runChurch(churchId, live => service.patch('Drivers', live, { driverId: driver.driverId }, values));
      try {
        if (riders.length) {
          const lines = riders.map(row => { const member = members.get(row.memberId); return `${row.seatPosition}. ${member?.name || 'Rider'}${member?.phone ? ` — ${member.phone}` : ''} — ${member?.zone || 'pickup not set'}`; });
          const id = await calendar.save(driver.calendarRefreshToken, current || undefined, { summary: `Chariot: Sunday ride pickups (${church.churchName})`, location: driver.homeZone, description: lines.join('\n'), date: week });
          if (id !== current) await patch({ calendarEventId: id, calendarEventWeek: week });
          result.saved++;
        } else if (current) {
          await calendar.remove(driver.calendarRefreshToken, current);
          await patch({ calendarEventId: '', calendarEventWeek: '' });
          result.removed++;
        }
      } catch (error) {
        if (error instanceof CalendarRevoked) { await patch({ calendarRefreshToken: '', calendarEventId: '', calendarEventWeek: '' }).catch(() => undefined); result.disconnected++; }
        else result.failed++;
      }
    }
  } catch { result.failed++; }
  if (result.failed) console.error(`Calendar sync (${churchId}): ${result.failed} update${result.failed === 1 ? '' : 's'} failed and will be retried on the next sync.`);
  return result;
}
export const calendarConnected = (drivers: Row[]) => drivers.some(driver => !!driver.calendarRefreshToken && truth(driver.isActive || 'true'));
