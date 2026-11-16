import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { parseBroadcast } from '../broadcast.js';
import { parseCommand, parseJob, type Command } from '../schedule.js';
import { InputError, truth, type Service } from '../service.js';
import { columns, type Row, type Tab, type Table } from '../sheets.js';
import { weekDate } from '../time.js';
import {
  Accounts, MIN_PASSWORD, RateLimit, Sessions, adminChurches, hashPassword, identityOf, isDiscordId, normalizePhone, validPhone, verifyPassword, webIdentity,
  type Role, type Session,
} from './accounts.js';
import { Notifier, optedOut } from '../services/notify.js';
import { Telnyx } from '../services/sms.js';
import { DistanceMatrix, GeoError, Geocoder } from '../services/geo.js';
import { GoogleCalendar, syncCalendars } from '../services/calendar.js';
import { askDriversByMessage, handleInboundSms } from '../services/sms-flows.js';
import { moveRider, notifyAssignments, resetAssignments, runAssignments, statusOf } from './assign.js';

/** Running the bot's admin commands from the web. The bot provides it when both run in one process. */
export interface DiscordBridge { command(command: Command): Promise<string[]> }
export interface WebOptions {
  service: Service;
  bridge?: DiscordBridge;
  /** SMS and Discord DM delivery. Without it nothing is sent and codes come from an admin. */
  notifier?: Notifier;
  /** Address lookup and driving distances for the pickup-location list. Each is optional. */
  geocoder?: Geocoder;
  distances?: DistanceMatrix;
  /** Which data store is behind the Service, for the status page. */
  store?: 'sheets' | 'postgres' | 'demo';
  /** Google Calendar sync for drivers. Optional. */
  calendar?: GoogleCalendar;
  /** Verifies and reads Telnyx webhooks. Inbound texts are refused without it. */
  telnyx?: Telnyx;
  demo?: { outbox: { to: string; content: string; at: string }[]; accounts: { label: string; phone: string; password: string }[] };
  sessionMinutes?: number;
  clock?: () => number;
}
export interface WebRequest { method: string; path: string; query?: URLSearchParams; body?: unknown; token?: string; headers: Record<string, string | undefined>; ip: string }
export interface WebResponse { status: number; body: unknown; session?: Session | null; redirect?: string }
export class HttpError extends Error { constructor(readonly status: number, message: string) { super(message); } }

type Access = 'public' | 'user' | 'admin' | 'super';
interface Ctx { req: WebRequest; params: Record<string, string>; body: Record<string, unknown>; session?: Session; account?: Row; church?: Row; out: { session?: Session | null; redirect?: string } }
type Handler = (c: Ctx) => Promise<unknown>;
const OTHER_ZONE = 'Other / Not Listed';
/** Never sent to a browser, even a super-admin's: encrypted calendar tokens. */
const SECRET_COLUMNS = new Set(['calendarRefreshToken']);
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const complete = (member: Row | undefined) => !!member && (member.profileStatus !== 'PENDING' || (!!member.name?.trim() && !!member.phone?.trim() && !!member.zone?.trim()));
const text = (body: Record<string, unknown>, key: string, max = 200) => {
  const value = body[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') throw new HttpError(400, `${key} must be text.`);
  const trimmed = String(value).trim();
  if (trimmed.length > max) throw new HttpError(400, `${key} is too long (max ${max} characters).`);
  return trimmed;
};
const snowflake = (value: string, label: string) => { if (value && !/^\d{17,20}$/.test(value)) throw new InputError(`${label} must be a Discord ID (17 to 20 digits).`); return value; };

/** Short-lived read cache: page loads share reads so the Sheets quota is not spent per click. Writes always read fresh. */
class Snapshot {
  private store = new Map<Tab, { at: number; table: Promise<Table> }>();
  constructor(private service: Service, private ttlMs: number, private clock: () => number) {}
  read(tab: Tab) {
    const hit = this.store.get(tab);
    if (hit && this.clock() - hit.at < this.ttlMs) return hit.table;
    const table = this.service.db.read(tab);
    table.catch(() => this.store.delete(tab));
    this.store.set(tab, { at: this.clock(), table });
    return table;
  }
  async rows(tab: Tab) { return (await this.read(tab)).rows; }
  clear() { this.store.clear(); }
}

export class WebApp {
  readonly accounts: Accounts;
  readonly sessions: Sessions;
  private service: Service;
  private snapshot: Snapshot;
  private routes: { method: string; parts: string[]; access: Access; handler: Handler }[] = [];
  /** One-time values that tie Google's answer to the session that asked. */
  private calendarStates = new Map<string, { accountId: string; expires: number }>();
  private loginLimit: RateLimit; private codeLimit: RateLimit; private ipLimit: RateLimit;

  constructor(private options: WebOptions) {
    const clock = options.clock ?? Date.now;
    this.service = options.service;
    this.accounts = new Accounts(this.service);
    this.sessions = new Sessions((options.sessionMinutes ?? 30) * 60_000, clock);
    this.snapshot = new Snapshot(this.service, options.demo ? 0 : 4000, clock);
    this.loginLimit = new RateLimit(8, 10 * 60_000, clock); this.codeLimit = new RateLimit(5, 10 * 60_000, clock); this.ipLimit = new RateLimit(60, 10 * 60_000, clock);
    this.register();
  }

  private on(method: string, pattern: string, access: Access, handler: Handler) { this.routes.push({ method, parts: pattern.split('/'), access, handler }); }

  /** One request in, one response out. Never throws: unexpected failures become a generic 500 without details. */
  async handle(req: WebRequest): Promise<WebResponse> {
    const out: Ctx['out'] = {};
    try {
      const parts = req.path.replace(/\/+$/, '').split('/');
      let known = false;
      for (const route of this.routes) {
        if (route.parts.length !== parts.length) continue;
        const params: Record<string, string> = {};
        if (!route.parts.every((part, i) => part.startsWith(':') ? !!(params[part.slice(1)] = decodeURIComponent(parts[i])) : part === parts[i])) continue;
        known = true;
        if (route.method !== req.method) continue;
        const c: Ctx = { req, params, body: req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {}, out };
        await this.authorize(c, route.access);
        const body = await route.handler(c);
        if (req.method !== 'GET') this.snapshot.clear();
        return out.redirect ? { status: 302, body: {}, session: out.session, redirect: out.redirect } : { status: 200, body: body ?? { ok: true }, session: out.session };
      }
      throw new HttpError(known ? 405 : 404, known ? 'Method not allowed.' : 'Not found.');
    } catch (error) {
      if (req.method !== 'GET') this.snapshot.clear();
      if (error instanceof HttpError) return { status: error.status, body: { error: error.message }, session: out.session };
      if (error instanceof GeoError) return { status: 502, body: { error: error.message }, session: out.session };
      if (error instanceof InputError) return { status: 400, body: { error: error.message }, session: out.session };
      // Sheets and Discord errors can carry credentials or personal data: log the shape only.
      const details = error && typeof error === 'object' ? error as { code?: unknown; status?: unknown } : {};
      console.error(`Web ${req.method} ${req.path.replace(/[0-9a-f-]{20,}|\d{6,}/gi, ':id')}: failed${typeof details.status === 'number' ? `; HTTP ${details.status}` : ''}${typeof details.code === 'number' || typeof details.code === 'string' ? `; code ${details.code}` : ''}${error instanceof Error && !('status' in error) && !('code' in error) ? `; ${error.name}` : ''}`);
      return { status: 500, body: { error: 'Something went wrong on our side. Please try again in a moment.' } };
    }
  }

  private async authorize(c: Ctx, access: Access) {
    const { req } = c;
    // A custom header cannot be sent cross-site without a CORS preflight, which this server never grants.
    if (req.method !== 'GET' && req.headers['x-chariot'] !== '1') throw new HttpError(403, 'Request blocked.');
    const passive = req.method === 'GET' && req.path === '/api/session';
    c.session = this.sessions.get(req.token, !passive);
    if (c.session) {
      c.account = await this.accounts.byId(c.session.accountId);
      if (!c.account || c.account.status === 'DELETED') { this.sessions.end(c.session.token); c.session = undefined; c.account = undefined; c.out.session = null; }
    }
    if (access === 'public') return;
    if (!c.session || !c.account) throw new HttpError(401, 'Your session has ended. Please sign in again.');
    if (req.method !== 'GET' && req.headers['x-chariot-csrf'] !== c.session.csrf) throw new HttpError(403, 'Request blocked. Reload the page and try again.');
    const role = c.account.role as Role;
    if (access === 'super' && role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only a super-admin can do that.');
    if (access === 'admin') {
      if (role !== 'ADMIN' && role !== 'SUPER_ADMIN') throw new HttpError(403, 'Admin access is required.');
      if (c.params.churchId && !this.manages(c.account, c.params.churchId)) throw new HttpError(403, 'You do not manage that church.');
    }
    if (c.params.churchId) {
      c.church = (await this.snapshot.rows('Churches')).find(church => church.churchId === c.params.churchId);
      if (!c.church) throw new HttpError(404, 'That church is not configured.');
    }
  }
  private manages(account: Row, churchId: string) { return account.role === 'SUPER_ADMIN' || (account.role === 'ADMIN' && adminChurches(account).includes(churchId)); }
  /** Runs a write for one church inside the bot's single-writer queue, with the church re-resolved. */
  private async inChurch<T>(c: Ctx, work: (church: Row) => Promise<T>): Promise<T> {
    let ran = false;
    const result = await this.service.runChurch(c.params.churchId, async church => { ran = true; return work(church); });
    if (!ran) throw new HttpError(409, 'That church is missing or listed twice in the Churches tab.');
    return result as T;
  }
  private week(church: Row) { try { return weekDate(church, this.service.now()); } catch { return ''; } }
  private start(c: Ctx, account: Row) {
    this.sessions.end(c.req.token);
    c.session = this.sessions.create(account.accountId); c.account = account; c.out.session = c.session;
  }
  /** Sign-in codes go to the account's own phone by SMS, or to its Discord. */
  private async deliver(account: Row, content: string) {
    const notifier = this.options.notifier;
    if (!notifier) return false;
    return (await notifier.send({ kind: 'ACCOUNT', id: account.accountId, churchId: '', phone: account.phone, discordId: account.discordId, preference: 'SMS' }, 'SIGN_IN_CODE', content)).ok;
  }
  /**
   * A Telnyx webhook: the exact bytes received plus the two signature headers. Anything unsigned is
   * refused. Always answers quickly; a reply text goes out over SMS only.
   */
  async telnyxWebhook(rawBody: string, signature: string | undefined, timestamp: string | undefined): Promise<WebResponse> {
    const telnyx = this.options.telnyx;
    if (!telnyx?.verifyWebhook(rawBody, signature, timestamp)) return { status: 401, body: { error: 'Invalid signature.' } };
    const sms = Telnyx.inbound(rawBody);
    try {
      const reply = sms ? await handleInboundSms(this.service, sms) : undefined;
      if (sms && reply) await this.options.notifier?.send({ kind: 'ACCOUNT', id: '', churchId: '', phone: sms.from, preference: 'SMS' }, 'SMS_REPLY', reply);
      this.snapshot.clear();
    } catch { console.error('Telnyx webhook: could not apply an inbound message.'); return { status: 500, body: { error: 'Try again.' } }; }
    return { status: 200, body: { received: true } };
  }
  private async zoneNames() { return [...new Set((await this.snapshot.rows('Zones')).sort((a, b) => Number(a.zonePriorityOrder) - Number(b.zonePriorityOrder)).map(zone => zone.zoneName).filter(name => name && name !== OTHER_ZONE)), OTHER_ZONE]; }
  private async byIdentity(identity: string | undefined) {
    if (identity?.startsWith('web:')) { const account = await this.accounts.byId(identity.slice(4)); return account?.status === 'DELETED' ? undefined : account; }
    return isDiscordId(identity) ? this.accounts.byDiscordId(identity!) : undefined;
  }
  private seats(value: string) { if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 20) throw new InputError('Enter a whole number of seats from 1 to 20.'); return Number(value); }
  private password(value: unknown) { if (typeof value !== 'string' || value.length < MIN_PASSWORD || value.length > 200) throw new InputError(`Choose a password of at least ${MIN_PASSWORD} characters.`); return value; }

  private async sessionView(c: Ctx) {
    const a = c.account;
    return {
      user: a ? { accountId: a.accountId, name: a.name, phone: a.phone, role: a.role, adminChurches: adminChurches(a), discordLinked: !!a.discordId } : null,
      csrf: c.session?.csrf ?? null, expires: c.session?.expires ?? null,
      config: { demo: !!this.options.demo, demoAccounts: this.options.demo?.accounts ?? [], discord: !!this.options.bridge, sms: !!this.options.notifier?.sms, calendar: !!this.options.calendar, geocoding: !!this.options.geocoder, distanceMatrix: !!this.options.distances, canNotify: !!this.options.notifier && (this.options.notifier.sms || this.options.notifier.dm), sessionMinutes: this.sessions.idleMs / 60_000, minPassword: MIN_PASSWORD },
      churches: (await this.snapshot.rows('Churches')).filter(church => church.churchId).map(church => ({ churchId: church.churchId, churchName: church.churchName })),
      zones: await this.zoneNames(),
    };
  }

  /** Everything the signed-in person sees in the portal, for every church at once. */
  private async portalView(account: Row) {
    const identity = identityOf(account);
    const [churches, members, drivers, requests, assignments, zones] = await Promise.all((['Churches', 'Members', 'Drivers', 'RideRequests', 'Assignments', 'Zones'] as Tab[]).map(tab => this.snapshot.rows(tab)));
    const mine = members.filter(member => member.discordId === identity);
    const profile = mine.find(complete);
    const name = (rows: Row[], key: string, id: string) => rows.find(row => row[key] === id)?.name || '';
    const churchViews = churches.filter(church => church.churchId).map(church => {
      const week = this.week(church);
      const published = !!week && church.assignmentCompletedWeek === week;
      const member = mine.find(row => row.churchId === church.churchId);
      const request = member && requests.find(row => row.churchId === church.churchId && row.memberId === member.memberId && row.weekDate === week);
      const weekRows = assignments.filter(row => row.churchId === church.churchId && row.weekDate === week && statusOf(row) !== 'CANCELLED');
      const car = (driverId: string) => weekRows.filter(row => row.driverId === driverId && statusOf(row) === 'ASSIGNED').sort((a, b) => Number(a.seatPosition) - Number(b.seatPosition));
      const route = (driverId: string) => [drivers.find(driver => driver.driverId === driverId)?.homeZone ?? '', ...car(driverId).map(row => members.find(m => m.memberId === row.memberId)?.zone ?? '')].filter(Boolean);
      const row = member && weekRows.find(entry => entry.memberId === member.memberId);
      const driver = drivers.find(entry => entry.churchId === church.churchId && entry.discordId === identity);
      let ride: Record<string, unknown> | null = null;
      if (request) {
        const status = request.status === 'CANCELLED' ? 'CANCELLED' : published && row ? statusOf(row) : 'PENDING';
        ride = { status, ...(status === 'ASSIGNED' && row ? { driverName: name(drivers, 'driverId', row.driverId), stop: Number(row.seatPosition) || 1, stops: car(row.driverId).length, route: route(row.driverId) } : {}), ...(status === 'UNASSIGNED' ? { reason: row?.unassignedReason ?? '' } : {}) };
      }
      return {
        churchId: church.churchId, churchName: church.churchName, week, published, joined: !!member, pickup: member?.zone ?? profile?.zone ?? '', ride,
        driver: driver ? {
          seats: Number(driver.seatsAvailable) || 0, homeZone: driver.homeZone, active: driver.isActive?.toLowerCase() !== 'false', pending: driver.signupStatus === 'PENDING',
          available: truth(driver.isAvailableThisWeek) && driver.availabilityWeek === week,
          passengers: published ? car(driver.driverId).map(entry => { const m = members.find(candidate => candidate.memberId === entry.memberId); return { stop: Number(entry.seatPosition) || 0, name: m?.name ?? 'Rider', zone: m?.zone ?? '', phone: m?.phone ?? '', preferences: m?.preferences ?? '' }; }) : null,
          route: published ? route(driver.driverId) : [],
        } : null,
      };
    });
    const history = mine.flatMap(member => requests.filter(row => row.churchId === member.churchId && row.memberId === member.memberId).map(row => {
      const church = churches.find(entry => entry.churchId === row.churchId);
      const result = assignments.find(entry => entry.churchId === row.churchId && entry.weekDate === row.weekDate && entry.memberId === row.memberId && statusOf(entry) !== 'CANCELLED');
      const past = !!church && row.weekDate < this.week(church);
      return { churchName: church?.churchName ?? row.churchId, week: row.weekDate, past, status: row.status === 'CANCELLED' ? 'CANCELLED' : result && past ? statusOf(result) : 'PENDING', driverName: result && past ? name(drivers, 'driverId', result.driverId) : '' };
    })).filter(entry => entry.past).sort((a, b) => b.week.localeCompare(a.week)).slice(0, 40);
    return {
      profile: profile ? { name: profile.name, zone: profile.zone, preferences: profile.preferences ?? '', phone: profile.phone, notificationPreference: profile.notificationPreference === 'SMS' ? 'SMS' : 'DISCORD_DM', smsOptedOut: mine.some(optedOut) } : null,
      churches: churchViews, history, calendarConnected: drivers.some(driver => driver.discordId === identity && !!driver.calendarRefreshToken),
      zones: zones.filter(zone => zone.zoneName).map(zone => ({ zoneName: zone.zoneName, latitude: Number(zone.latitude) || null, longitude: Number(zone.longitude) || null })),
    };
  }

  private memberView = async (member: Row) => ({
    memberId: member.memberId, name: member.name, phone: member.phone, zone: member.zone, preferences: member.preferences ?? '', canDrive: truth(member.canDrive),
    pending: !complete(member), discordUsername: member.discordUsername ?? '', createdAt: member.createdAt,
    via: member.discordId?.startsWith('web:') ? 'web' : isDiscordId(member.discordId) ? 'discord' : 'sheet',
  });
  private async weekView(church: Row) {
    const week = this.week(church);
    const [members, drivers, requests, assignments, zones, accounts] = await Promise.all((['Members', 'Drivers', 'RideRequests', 'Assignments', 'Zones', 'Accounts'] as Tab[]).map(tab => this.snapshot.rows(tab)));
    const here = (row: Row) => row.churchId === church.churchId;
    const signedUp = new Set(accounts.filter(account => account.status !== 'DELETED' && account.passwordHash).map(identityOf));
    const churchMembers = members.filter(here);
    return {
      church: {
        churchId: church.churchId, churchName: church.churchName, timezone: church.timezone, weeklyMessageTemplate: church.weeklyMessageTemplate ?? '', driverAskMessageTemplate: church.driverAskMessageTemplate ?? '',
        registrationDmTemplate: church.registrationDmTemplate ?? '', discordGuildId: church.discordGuildId, weeklyPostChannelId: church.weeklyPostChannelId, driverAskChannelId: church.driverAskChannelId,
      },
      week, timezoneValid: !!week, published: !!week && church.assignmentCompletedWeek === week,
      discord: { connected: !!this.options.bridge, postLive: !!church.activeMessageId && church.activeWeekDate === week, askLive: !!church.driverAskMessageId && church.driverAskWeek === week },
      zones: zones.filter(zone => zone.zoneName).map(zone => ({ zoneId: zone.zoneId, zoneName: zone.zoneName, priority: Number(zone.zonePriorityOrder) || 9, latitude: Number(zone.latitude) || null, longitude: Number(zone.longitude) || null })),
      members: await Promise.all(churchMembers.map(async member => ({ ...await this.memberView(member), hasLogin: signedUp.has(member.discordId) }))),
      drivers: drivers.filter(here).map(driver => ({
        driverId: driver.driverId, memberId: driver.memberId, name: driver.name, seats: Number(driver.seatsAvailable) || 0, homeZone: driver.homeZone, active: driver.isActive?.toLowerCase() !== 'false',
        available: truth(driver.isAvailableThisWeek) && (!driver.availabilityWeek || driver.availabilityWeek === week), pending: driver.signupStatus === 'PENDING', discordUsername: driver.discordUsername ?? '',
        phone: churchMembers.find(member => member.discordId && member.discordId === driver.discordId)?.phone ?? '',
      })),
      requests: requests.filter(row => here(row) && row.weekDate === week).map(row => ({ requestId: row.requestId, memberId: row.memberId, status: row.status, source: row.source === 'WEB' ? 'web' : 'discord' })),
      assignments: assignments.filter(row => here(row) && row.weekDate === week && statusOf(row) !== 'CANCELLED').map(row => ({ memberId: row.memberId, driverId: row.driverId, stop: Number(row.seatPosition) || 0, status: statusOf(row), reason: row.unassignedReason ?? '', notified: truth(row.notified) })),
    };
  }
  /** One church's member row by ID, or a 404. */
  private async memberRow(church: Row, memberId: string) {
    const member = (await this.service.rows('Members', church)).find(row => row.memberId === memberId);
    if (!member) throw new HttpError(404, 'That member is not in this church.');
    return member;
  }
  private async checkZone(zone: string) { if (!(await this.zoneNames()).includes(zone)) throw new InputError('Choose a pickup location from the list.'); return zone; }
  /** Shared-tab row update by its ID column, inside the single-writer queue. */
  private patchShared(tab: Tab, key: string, id: string, values: Row) {
    return this.service.exclusive(async () => {
      const matches = (await this.service.db.read(tab)).rows.map((row, i) => ({ row, i })).filter(({ row }) => row[key]?.trim() === id);
      if (matches.length > 1) throw new InputError(`"${id}" appears more than once in the ${tab} tab. Fix that in the Data view first.`);
      if (matches.length) await this.service.db.save(tab, values, matches[0].i);
      else await this.service.db.save(tab, { ...Object.fromEntries(columns[tab].map(name => [name, ''])), ...values, [key]: id });
      return !matches.length;
    });
  }

  private register() {
    // ---- Sign-in ----
    this.on('GET', '/api/session', 'public', c => this.sessionView(c));
    this.on('POST', '/api/session/touch', 'user', c => this.sessionView(c));
    this.on('POST', '/api/auth/login', 'public', async c => {
      const phone = normalizePhone(text(c.body, 'phone', 40));
      if (!this.ipLimit.hit(`login:${c.req.ip}`) || !this.loginLimit.hit(phone)) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
      const account = await this.accounts.byPhone(phone);
      const ok = await verifyPassword(typeof c.body.password === 'string' ? c.body.password : '', account?.passwordHash);
      if (!account || !ok) throw new HttpError(401, 'That phone number and password do not match.');
      this.loginLimit.clear(phone);
      this.start(c, await this.accounts.patch(account.accountId, { lastLoginAt: this.service.now().toISO()! }));
      return this.sessionView(c);
    });
    this.on('POST', '/api/auth/logout', 'public', async c => { this.sessions.end(c.req.token); c.out.session = null; });
    this.on('POST', '/api/auth/signup', 'public', async c => {
      if (!this.ipLimit.hit(`signup:${c.req.ip}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
      const name = text(c.body, 'name', 100); const phone = normalizePhone(text(c.body, 'phone', 40)); const password = this.password(c.body.password);
      if (!name || !validPhone(phone)) throw new InputError('Enter your name and a valid phone number.');
      const zone = await this.checkZone(text(c.body, 'zone', 100));
      const driving = c.body.isDriver === true; const seats = driving ? this.seats(text(c.body, 'seats', 2)) : 0;
      c.params.churchId = text(c.body, 'churchId', 40);
      if (!await this.service.resolveChurch(c.params.churchId)) throw new InputError('Choose your church.');
      if (await this.accounts.byPhone(phone)) throw new HttpError(409, 'An account with this phone number already exists. Sign in, or reset your password.');
      // Someone who registered in Discord proves it is them with a code sent there, then keeps that profile.
      const known = (await this.service.db.read('Members')).rows.find(member => isDiscordId(member.discordId) && normalizePhone(member.phone) === phone && complete(member));
      if (known) {
        const account = await this.accounts.create({ phone, name: known.name, discordId: known.discordId });
        const sent = await this.deliver(account, `Your Chariot sign-in code is ${await this.accounts.issueCode(account, true)}. It works for 10 minutes. If you did not ask for it, ignore this message.`);
        return { needsCode: true, sent };
      }
      const account = await this.accounts.create({ phone, name, password });
      await this.inChurch(c, church => this.service.register(church, identityOf(account), { name, phone: text(c.body, 'phone', 40), zone, preferences: text(c.body, 'preferences', 1000), isDriver: String(driving), seatsAvailable: String(seats) }));
      this.start(c, account);
      return this.sessionView(c);
    });
    this.on('POST', '/api/auth/forgot', 'public', async c => {
      const phone = normalizePhone(text(c.body, 'phone', 40));
      if (!this.ipLimit.hit(`forgot:${c.req.ip}`) || !this.codeLimit.hit(`forgot:${phone}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
      const account = await this.accounts.byPhone(phone);
      if (account) await this.deliver(account, `Your Chariot sign-in code is ${await this.accounts.issueCode(account, true)}. It works for 10 minutes. If you did not ask for it, ignore this message.`);
      // Same answer whether or not the phone has an account.
      return { ok: true };
    });
    this.on('POST', '/api/auth/reset', 'public', async c => {
      const phone = normalizePhone(text(c.body, 'phone', 40));
      if (!this.ipLimit.hit(`reset:${c.req.ip}`) || !this.codeLimit.hit(`reset:${phone}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes and try again.');
      const account = await this.accounts.redeemCode(phone, text(c.body, 'code', 20), this.password(c.body.password));
      this.sessions.endAll(account.accountId);
      this.start(c, account);
      return this.sessionView(c);
    });
    this.on('POST', '/api/auth/password', 'user', async c => {
      if (!await verifyPassword(typeof c.body.current === 'string' ? c.body.current : '', c.account!.passwordHash)) throw new InputError('Your current password is not right.');
      const next = this.password(c.body.next);
      await this.accounts.patch(c.account!.accountId, { passwordHash: await hashPassword(next), resetCodeHash: '', resetExpiry: '', resetAttempts: '' });
      this.sessions.endAll(c.account!.accountId, c.session!.token);
    });
    this.on('POST', '/api/auth/delete', 'user', async c => {
      const account = c.account!;
      if (!await verifyPassword(typeof c.body.password === 'string' ? c.body.password : '', account.passwordHash)) throw new InputError('Your password is not right.');
      if (account.role === 'SUPER_ADMIN' && (await this.accounts.all()).filter(row => row.role === 'SUPER_ADMIN' && row.status !== 'DELETED').length < 2) throw new InputError('You are the only super-admin. Make someone else a super-admin first.');
      const identity = identityOf(account); const gone = `deleted:${account.accountId}`;
      for (const church of await this.service.churches()) {
        c.params.churchId = church.churchId;
        await this.inChurch(c, async current => {
          const member = (await this.service.rows('Members', current)).find(row => row.discordId === identity);
          if (member) {
            const week = this.week(current);
            for (const ride of (await this.service.rows('RideRequests', current)).filter(row => row.memberId === member.memberId && row.weekDate >= week && row.status === 'PENDING')) await this.service.patch('RideRequests', current, { requestId: ride.requestId }, { status: 'CANCELLED' });
            await this.service.patch('Members', current, { memberId: member.memberId }, { name: 'Deleted User', phone: '', preferences: '', discordUsername: '', discordId: gone });
          }
          for (const driver of (await this.service.rows('Drivers', current)).filter(row => row.discordId === identity)) await this.service.patch('Drivers', current, { driverId: driver.driverId }, { name: 'Deleted User', discordUsername: '', discordId: gone, isActive: 'false', isAvailableThisWeek: 'false' });
        });
      }
      await this.accounts.patch(account.accountId, { status: 'DELETED', phone: '', name: 'Deleted User', passwordHash: '', discordId: '', role: 'MEMBER', adminChurches: '', resetCodeHash: '', resetExpiry: '' });
      this.sessions.endAll(account.accountId); c.out.session = null;
    });
    this.on('GET', '/api/demo/outbox', 'public', async () => { if (!this.options.demo) throw new HttpError(404, 'Not found.'); return { messages: this.options.demo.outbox.slice(-12).reverse() }; });

    // ---- Member portal ----
    this.on('GET', '/api/portal', 'user', c => this.portalView(c.account!));
    this.on('POST', '/api/portal/profile', 'user', async c => {
      const identity = identityOf(c.account!);
      const name = text(c.body, 'name', 100); const zone = await this.checkZone(text(c.body, 'zone', 100)); const preferences = text(c.body, 'preferences', 1000);
      if (!name) throw new InputError('Enter your name.');
      const contact: Row = {};
      if (c.body.notificationPreference !== undefined) { contact.notificationPreference = text(c.body, 'notificationPreference', 12); if (contact.notificationPreference !== 'SMS' && contact.notificationPreference !== 'DISCORD_DM') throw new HttpError(400, 'Unknown notification preference.'); }
      if (typeof c.body.smsOptedOut === 'boolean') contact.smsOptedOut = String(c.body.smsOptedOut);
      const rows = (await this.service.db.read('Members')).rows.filter(member => member.discordId === identity);
      if (!rows.length) {
        c.params.churchId = text(c.body, 'churchId', 40);
        await this.inChurch(c, church => this.service.register(church, identity, { name, phone: c.account!.phone, zone, preferences, isDriver: 'false' }));
      }
      for (const row of rows) { c.params.churchId = row.churchId; await this.inChurch(c, church => this.service.patch('Members', church, { memberId: row.memberId }, { name, zone, preferences, ...contact, ...(complete({ ...row, name, zone }) ? { profileStatus: 'COMPLETE' } : {}) })); }
      if (name !== c.account!.name) await this.accounts.patch(c.account!.accountId, { name });
    });
    this.on('POST', '/api/portal/church/:churchId/ride', 'user', async c => {
      const wanted = c.body.wanted === true; const identity = identityOf(c.account!);
      await this.inChurch(c, async church => {
        if (!await this.service.member(church, identity)) throw new InputError('Finish your profile first: we need your name and pickup location.');
        await this.service.setRequest(church, identity, wanted, undefined, 'WEB');
      });
    });
    this.on('POST', '/api/portal/church/:churchId/join', 'user', async c => {
      const identity = identityOf(c.account!);
      await this.inChurch(c, async church => {
        if (!await this.service.member(church, identity)) throw new InputError('Finish your profile first: we need your name and pickup location.');
        await this.service.request(church, identity, weekDate(church, this.service.now()));
      });
    });
    this.on('POST', '/api/portal/church/:churchId/driver', 'user', async c => {
      const identity = identityOf(c.account!);
      await this.inChurch(c, async church => {
        if (c.body.seats !== undefined) await this.service.addDriver(church, identity, { seats: this.seats(text(c.body, 'seats', 2)), ...(c.body.homeZone ? { homeZone: await this.checkZone(text(c.body, 'homeZone', 100)) } : {}) });
        if (typeof c.body.available === 'boolean') await this.service.setAvailability(church, identity, c.body.available);
      });
    });

    this.on('POST', '/api/portal/calendar/connect', 'user', async c => {
      if (!this.options.calendar) throw new InputError('Google Calendar is not set up for this site.');
      const identity = identityOf(c.account!);
      if (!(await this.service.db.read('Drivers')).rows.some(driver => driver.discordId === identity)) throw new InputError('Calendar sync is for drivers. Sign up to drive first.');
      const now = (this.options.clock ?? Date.now)();
      for (const [key, value] of this.calendarStates) if (value.expires <= now) this.calendarStates.delete(key);
      const state = randomUUID();
      this.calendarStates.set(state, { accountId: c.account!.accountId, expires: now + 10 * 60_000 });
      return { url: this.options.calendar.consentUrl(state) };
    });
    // Google sends the browser back here, so this one is a page load rather than an API call.
    this.on('GET', '/api/portal/calendar/callback', 'user', async c => {
      const state = c.req.query?.get('state') ?? ''; const code = c.req.query?.get('code') ?? '';
      const pending = this.calendarStates.get(state); this.calendarStates.delete(state);
      const now = (this.options.clock ?? Date.now)();
      if (!this.options.calendar || !pending || pending.expires <= now || pending.accountId !== c.account!.accountId || !code) { c.out.redirect = '/portal/profile?calendar=failed'; return; }
      try {
        const token = await this.options.calendar.connect(code);
        const identity = identityOf(c.account!);
        for (const driver of (await this.service.db.read('Drivers')).rows.filter(row => row.discordId === identity)) {
          c.params.churchId = driver.churchId;
          await this.inChurch(c, church => this.service.patch('Drivers', church, { driverId: driver.driverId }, { calendarRefreshToken: token }));
          await syncCalendars(this.service, driver.churchId, this.options.calendar);
        }
        c.out.redirect = '/portal/profile?calendar=connected';
      } catch { c.out.redirect = '/portal/profile?calendar=failed'; }
    });
    this.on('POST', '/api/portal/calendar/disconnect', 'user', async c => {
      const identity = identityOf(c.account!);
      for (const driver of (await this.service.db.read('Drivers')).rows.filter(row => row.discordId === identity && row.calendarRefreshToken)) {
        if (this.options.calendar && driver.calendarEventId) await this.options.calendar.remove(driver.calendarRefreshToken, driver.calendarEventId).catch(() => undefined);
        c.params.churchId = driver.churchId;
        await this.inChurch(c, church => this.service.patch('Drivers', church, { driverId: driver.driverId }, { calendarRefreshToken: '', calendarEventId: '', calendarEventWeek: '' }));
      }
    });

    // ---- Admin: one church ----
    this.on('GET', '/api/admin/overview', 'admin', async c => {
      const [churches, drivers, requests, assignments] = await Promise.all((['Churches', 'Drivers', 'RideRequests', 'Assignments'] as Tab[]).map(tab => this.snapshot.rows(tab)));
      return { churches: churches.filter(church => church.churchId && this.manages(c.account!, church.churchId)).map(church => {
        const week = this.week(church); const here = (row: Row) => row.churchId === church.churchId;
        const available = drivers.filter(driver => here(driver) && driver.isActive?.toLowerCase() !== 'false' && truth(driver.isAvailableThisWeek) && (!driver.availabilityWeek || driver.availabilityWeek === week) && driver.signupStatus !== 'PENDING');
        const rows = assignments.filter(row => here(row) && row.weekDate === week && statusOf(row) !== 'CANCELLED');
        return {
          churchId: church.churchId, churchName: church.churchName, week, timezone: church.timezone, published: !!week && church.assignmentCompletedWeek === week,
          riders: requests.filter(row => here(row) && row.weekDate === week && row.status === 'PENDING').length, drivers: available.length,
          seats: available.reduce((sum, driver) => sum + (Number(driver.seatsAvailable) || 0), 0), seated: rows.filter(row => statusOf(row) === 'ASSIGNED').length, unseated: rows.filter(row => statusOf(row) === 'UNASSIGNED').length, planned: rows.length > 0,
        };
      }) };
    });
    this.on('GET', '/api/admin/church/:churchId/week', 'admin', c => this.weekView(c.church!));
    this.on('GET', '/api/admin/church/:churchId/history', 'admin', async c => {
      const here = (row: Row) => row.churchId === c.params.churchId;
      const requests = (await this.snapshot.rows('RideRequests')).filter(here); const assignments = (await this.snapshot.rows('Assignments')).filter(here);
      const weeks = [...new Set(requests.map(row => row.weekDate).concat(assignments.map(row => row.weekDate)).filter(Boolean))].sort().slice(-26);
      return { weeks: weeks.map(week => {
        const rows = assignments.filter(row => row.weekDate === week && statusOf(row) !== 'CANCELLED');
        return { week, requested: requests.filter(row => row.weekDate === week && row.status === 'PENDING').length, cancelled: requests.filter(row => row.weekDate === week && row.status === 'CANCELLED').length,
          seated: rows.filter(row => statusOf(row) === 'ASSIGNED').length, unseated: rows.filter(row => statusOf(row) === 'UNASSIGNED').length, cars: new Set(rows.map(row => row.driverId).filter(Boolean)).size };
      }) };
    });
    this.on('POST', '/api/admin/church/:churchId/assign/run', 'admin', c => this.inChurch(c, church => runAssignments(this.service, church)));
    this.on('POST', '/api/admin/church/:churchId/assign/reset', 'admin', c => this.inChurch(c, async church => ({ cleared: await resetAssignments(this.service, church) })));
    this.on('POST', '/api/admin/church/:churchId/assign/move', 'admin', async c => {
      await this.inChurch(c, church => moveRider(this.service, church, text(c.body, 'memberId', 80), text(c.body, 'driverId', 80)));
      if (this.options.calendar && c.church!.assignmentCompletedWeek === this.week(c.church!)) await syncCalendars(this.service, c.params.churchId, this.options.calendar);
    });
    this.on('POST', '/api/admin/church/:churchId/publish', 'admin', async c => {
      await this.inChurch(c, church => this.service.patch('Churches', church, {}, { assignmentCompletedWeek: c.body.published === true ? weekDate(church, this.service.now()) : '' }));
      // Outside the write queue, and never allowed to fail the publish.
      if (this.options.calendar) await syncCalendars(this.service, c.params.churchId, this.options.calendar);
    });
    this.on('POST', '/api/admin/church/:churchId/notify', 'admin', c => {
      const notifier = this.options.notifier;
      if (!notifier || (!notifier.sms && !notifier.dm)) throw new InputError('Neither SMS nor Discord is connected, so no messages can be sent. Riders and drivers still see their result in the portal once the week is published.');
      return this.inChurch(c, church => notifyAssignments(this.service, church, notifier));
    });
    this.on('POST', '/api/admin/church/:churchId/ask-drivers', 'admin', c => {
      const notifier = this.options.notifier;
      if (!notifier || (!notifier.sms && !notifier.dm)) throw new InputError('Neither SMS nor Discord is connected, so drivers cannot be messaged.');
      return this.inChurch(c, church => askDriversByMessage(this.service, church, notifier));
    });
    this.on('POST', '/api/admin/church/:churchId/discord', 'admin', async c => {
      const bridge = this.options.bridge; const action = text(c.body, 'action', 20);
      if (!bridge) throw new InputError('Discord is not connected to this web app. Run it together with the bot to post from here.');
      if (action !== 'post' && action !== 'ask-drivers' && action !== 'sync') throw new HttpError(400, 'Unknown action.');
      return { lines: await bridge.command({ kind: action, churchId: c.params.churchId }) };
    });
    this.on('POST', '/api/admin/church/:churchId/request', 'admin', c => this.inChurch(c, async church => {
      const member = await this.memberRow(church, text(c.body, 'memberId', 80)); const week = weekDate(church, this.service.now()); const wanted = c.body.wanted === true;
      const ride = (await this.service.rows('RideRequests', church)).find(row => row.memberId === member.memberId && row.weekDate === week);
      if (!ride && !wanted) return;
      await this.service.patch('RideRequests', church, { memberId: member.memberId, weekDate: week }, { requestId: ride?.requestId || randomUUID(), status: wanted ? 'PENDING' : 'CANCELLED', ...(!ride ? { hasPlusOne: 'false', plusOneName: '', plusOnePhone: '', plusOnePromptId: '' } : {}), ...(wanted ? { source: 'WEB' } : {}) });
    }));
    this.on('POST', '/api/admin/church/:churchId/member/:memberId', 'admin', c => this.inChurch(c, async church => {
      const member = await this.memberRow(church, c.params.memberId);
      const values: Row = {};
      if (c.body.name !== undefined) { values.name = text(c.body, 'name', 100); if (!values.name) throw new InputError('Enter a name.'); }
      if (c.body.phone !== undefined) values.phone = text(c.body, 'phone', 40);
      if (c.body.zone !== undefined) values.zone = await this.checkZone(text(c.body, 'zone', 100));
      if (c.body.preferences !== undefined) values.preferences = text(c.body, 'preferences', 1000);
      if (typeof c.body.canDrive === 'boolean') values.canDrive = String(c.body.canDrive);
      if (complete({ ...member, ...values })) values.profileStatus = 'COMPLETE';
      await this.service.patch('Members', church, { memberId: member.memberId }, values);
    }));
    this.on('POST', '/api/admin/church/:churchId/members', 'admin', async c => {
      const name = text(c.body, 'name', 100); const rawPhone = text(c.body, 'phone', 40); const phone = normalizePhone(rawPhone);
      if (!name || !validPhone(phone)) throw new InputError('Enter a name and a valid phone number.');
      const zone = await this.checkZone(text(c.body, 'zone', 100));
      const known = (await this.service.db.read('Members')).rows.find(member => isDiscordId(member.discordId) && normalizePhone(member.phone) === phone && complete(member));
      let account = await this.accounts.byPhone(phone); const created = !account;
      account ??= await this.accounts.create({ phone, name: known?.name ?? name, discordId: known?.discordId });
      const identity = identityOf(account);
      await this.inChurch(c, async church => {
        if ((await this.service.rows('Members', church)).some(member => member.discordId === identity)) throw new InputError('That person is already a member of this church.');
        if (await this.service.member(church, identity)) await this.service.request(church, identity, weekDate(church, this.service.now()));
        else await this.service.register(church, identity, { name, phone: rawPhone, zone, preferences: text(c.body, 'preferences', 1000), isDriver: 'false' });
      });
      return { code: created || !account.passwordHash ? await this.accounts.issueCode(account, false) : null };
    });
    this.on('POST', '/api/admin/church/:churchId/member/:memberId/invite', 'admin', async c => {
      let member = await this.memberRow(c.church!, c.params.memberId);
      let account = await this.byIdentity(member.discordId);
      if (!account) {
        if (!validPhone(member.phone)) throw new InputError('Add a valid phone number for this member first: it is what they sign in with.');
        if (await this.accounts.byPhone(member.phone)) throw new InputError('That phone number already belongs to a different sign-in. Check the phone on this member.');
        account = await this.accounts.create({ phone: member.phone, name: member.name || 'Member', discordId: isDiscordId(member.discordId) ? member.discordId : '' });
        // A row added by hand in the Sheet has no identity yet: tie it to the new sign-in.
        if (!isDiscordId(member.discordId)) { const identity = webIdentity(account.accountId); member = await this.inChurch(c, async church => { await this.service.patch('Members', church, { memberId: member.memberId }, { discordId: identity }); return { ...member, discordId: identity }; }); }
      }
      const code = await this.accounts.issueCode(account, false);
      const sent = await this.deliver(account, `Your Chariot sign-in code is ${code}. Use it with your phone number on the "I have a code" screen. It works for 72 hours.`);
      return { code, sent, phone: account.phone };
    });
    this.on('POST', '/api/admin/church/:churchId/drivers', 'admin', c => this.inChurch(c, async church => {
      const member = await this.memberRow(church, text(c.body, 'memberId', 80));
      if (!member.discordId) throw new InputError('Invite this member first, so their driver record has someone to belong to.');
      await this.service.addDriver(church, member.discordId, { seats: this.seats(text(c.body, 'seats', 2)), ...(c.body.homeZone ? { homeZone: await this.checkZone(text(c.body, 'homeZone', 100)) } : {}) });
    }));
    this.on('POST', '/api/admin/church/:churchId/driver/:driverId', 'admin', c => this.inChurch(c, async church => {
      const driver = (await this.service.rows('Drivers', church)).find(row => row.driverId === c.params.driverId);
      if (!driver) throw new HttpError(404, 'That driver is not in this church.');
      const values: Row = {};
      if (c.body.name !== undefined) values.name = text(c.body, 'name', 100);
      if (c.body.seats !== undefined) { values.seatsAvailable = String(this.seats(text(c.body, 'seats', 2))); values.signupStatus = 'COMPLETE'; }
      if (c.body.homeZone !== undefined) values.homeZone = await this.checkZone(text(c.body, 'homeZone', 100));
      if (typeof c.body.active === 'boolean') values.isActive = String(c.body.active);
      if (typeof c.body.available === 'boolean') Object.assign(values, { isAvailableThisWeek: String(c.body.available), availabilityWeek: weekDate(church, this.service.now()), respondedWeek: '' });
      await this.service.patch('Drivers', church, { driverId: driver.driverId }, values);
    }));
    this.on('POST', '/api/admin/church/:churchId/settings', 'admin', c => this.inChurch(c, async church => {
      const values: Row = {};
      for (const key of ['churchName', 'timezone'] as const) if (c.body[key] !== undefined) { values[key] = text(c.body, key, 100); if (!values[key]) throw new InputError(`${key} cannot be blank.`); }
      if (values.timezone && !DateTime.utc().setZone(values.timezone).isValid) throw new InputError('Timezone must be an IANA name such as America/Los_Angeles.');
      for (const key of ['weeklyMessageTemplate', 'driverAskMessageTemplate', 'registrationDmTemplate'] as const) if (c.body[key] !== undefined) values[key] = text(c.body, key, 2000);
      if (c.account!.role === 'SUPER_ADMIN') for (const key of ['discordGuildId', 'weeklyPostChannelId', 'driverAskChannelId'] as const) if (c.body[key] !== undefined) values[key] = snowflake(text(c.body, key, 25), key);
      await this.service.patch('Churches', church, {}, values);
    }));

    // ---- Admin: schedules (per church) ----
    this.on('GET', '/api/admin/schedules', 'admin', async c => ({
      jobs: (await this.snapshot.rows('Schedules')).filter(row => row.jobId?.trim() && this.manages(c.account!, row.churchId?.trim())).map(row => {
        let problem = ''; try { parseJob(row); } catch (error) { problem = error instanceof Error ? error.message : 'invalid'; }
        return { jobId: row.jobId.trim(), enabled: row.enabled?.trim().toLowerCase() === 'true', churchId: row.churchId, day: row.day, time: row.time, command: row.command ?? '', message: row.message ?? '', channel: row.channel ?? '', lastStatus: row.lastStatus ?? '', lastError: row.lastError ?? '', lastRunAt: row.lastRunAt ?? '', lastRunWeek: row.lastRunWeek ?? '', problem };
      }),
      days: DAYS,
    }));
    this.on('POST', '/api/admin/schedules', 'admin', async c => {
      const jobId = text(c.body, 'jobId', 60);
      if (!/^[\w.-]+$/.test(jobId)) throw new InputError('Give the job a short name using letters, numbers, dashes or dots.');
      const values: Row = { enabled: c.body.enabled === true ? 'TRUE' : 'FALSE', churchId: text(c.body, 'churchId', 40), day: text(c.body, 'day', 12), time: text(c.body, 'time', 5), command: text(c.body, 'command', 200), message: text(c.body, 'message', 2000), channel: text(c.body, 'channel', 10).toLowerCase() };
      const job = parseJob(values);
      const touched = [job.churchId, ...(job.command && job.command.kind !== 'broadcast' ? [job.command.churchId] : [])];
      if (job.command?.kind === 'broadcast' && c.account!.role !== 'SUPER_ADMIN') throw new HttpError(403, 'Only a super-admin can schedule a broadcast.');
      const churches = await this.service.churches();
      for (const id of touched) { if (!churches.some(church => church.churchId === id)) throw new InputError(`Church "${id}" is not configured.`); if (!this.manages(c.account!, id)) throw new HttpError(403, 'You do not manage that church.'); }
      const existing = (await this.service.schedules()).find(row => row.jobId.trim() === jobId);
      if (existing && !this.manages(c.account!, existing.churchId?.trim())) throw new HttpError(403, 'That job name belongs to another church.');
      await this.patchShared('Schedules', 'jobId', jobId, values);
    });

    // ---- Super-admin: shared registries ----
    this.on('GET', '/api/admin/broadcasts', 'super', async () => ({ broadcasts: (await this.snapshot.rows('Broadcasts')).filter(row => row.broadcastId?.trim()).map(row => ({ broadcastId: row.broadcastId.trim(), type: row.type, churches: row.churches, greeting: row.greeting, greetingWeek: row.greetingWeek ?? '' })), discord: !!this.options.bridge }));
    this.on('POST', '/api/admin/broadcasts', 'super', async c => {
      const broadcastId = text(c.body, 'broadcastId', 60);
      if (!/^[\w.-]+$/.test(broadcastId)) throw new InputError('Give the broadcast a short name using letters, numbers, dashes or dots.');
      const values: Row = { type: text(c.body, 'type', 10).toLowerCase(), churches: text(c.body, 'churches', 400), greeting: text(c.body, 'greeting', 2000) };
      const spec = parseBroadcast({ broadcastId, ...values });
      const churches = await this.service.churches();
      for (const id of spec.churchIds) if (!churches.some(church => church.churchId === id)) throw new InputError(`Church "${id}" is not configured.`);
      await this.patchShared('Broadcasts', 'broadcastId', broadcastId, values);
    });
    this.on('POST', '/api/admin/broadcasts/run', 'super', async c => {
      if (!this.options.bridge) throw new InputError('Discord is not connected to this web app. Run it together with the bot to post from here.');
      return { lines: await this.options.bridge.command(parseCommand(`/rides broadcast name:${text(c.body, 'broadcastId', 60)}`)) };
    });
    this.on('POST', '/api/admin/zones', 'super', async c => {
      const zoneName = text(c.body, 'zoneName', 100); const priority = Number(text(c.body, 'priority', 3));
      if (!zoneName || zoneName === OTHER_ZONE) throw new InputError('Enter a location name.');
      if (!Number.isInteger(priority) || priority < 1 || priority > 99) throw new InputError('Priority must be a whole number from 1 to 99.');
      const coordinate = (key: string, limit: number) => { const value = text(c.body, key, 20); if (value && (!Number.isFinite(Number(value)) || Math.abs(Number(value)) > limit)) throw new InputError(`${key} is not a valid coordinate.`); return value; };
      const existing = (await this.service.db.read('Zones')).rows.find(zone => zone.zoneName === zoneName);
      await this.patchShared('Zones', 'zoneId', existing?.zoneId || `zone-${randomUUID().slice(0, 8)}`, { zoneName, zonePriorityOrder: String(priority), latitude: coordinate('latitude', 90), longitude: coordinate('longitude', 180) });
    });
    this.on('POST', '/api/admin/zones/lookup', 'super', async c => {
      if (!this.options.geocoder) throw new InputError('Address lookup is not set up (NOMINATIM_USER_AGENT). Enter the coordinates by hand.');
      const query = text(c.body, 'query', 200);
      if (query.length < 3) throw new InputError('Enter an address or place name to look up.');
      const place = await this.options.geocoder.lookup(query);
      if (!place) throw new InputError('No place matched that. Add the city, or enter the coordinates by hand.');
      return place;
    });
    this.on('POST', '/api/admin/zones/distances', 'super', async () => {
      if (!this.options.distances) throw new InputError('Driving distances are not set up (GOOGLE_MAPS_API_KEY).');
      const points = (await this.service.db.read('Zones')).rows.filter(zone => zone.zoneName && zone.latitude && zone.longitude && Number.isFinite(Number(zone.latitude)) && Number.isFinite(Number(zone.longitude))).map(zone => ({ name: zone.zoneName, latitude: Number(zone.latitude), longitude: Number(zone.longitude) }));
      if (points.length < 2) throw new InputError('At least two pickup locations need coordinates first.');
      // Ask Google for everything before writing anything, so a failure leaves the old distances whole.
      const pairs = await this.options.distances.pairs(points);
      const existing = (await this.service.db.read('ZoneDistances')).rows;
      let written = 0;
      for (const pair of pairs) {
        const index = existing.findIndex(row => (row.locationA === pair.locationA && row.locationB === pair.locationB) || (row.locationA === pair.locationB && row.locationB === pair.locationA));
        if (index >= 0 && Number(existing[index].distanceFeet) === pair.distanceFeet) continue;
        const values = { distanceFeet: String(pair.distanceFeet), distanceMiles: String(pair.distanceMiles) };
        if (index >= 0) await this.service.db.save('ZoneDistances', values, index);
        else await this.service.db.save('ZoneDistances', { locationA: pair.locationA, locationB: pair.locationB, ...values });
        written++;
      }
      return { pairs: pairs.length, written, expected: points.length * (points.length - 1) / 2 };
    });
    this.on('POST', '/api/admin/churches', 'super', async c => {
      const churchId = text(c.body, 'churchId', 20); const churchName = text(c.body, 'churchName', 100); const timezone = text(c.body, 'timezone', 60);
      if (!/^[A-Za-z0-9_-]{2,20}$/.test(churchId)) throw new InputError('Church ID must be 2 to 20 letters, numbers, dashes or underscores, for example CH03.');
      if (!churchName) throw new InputError('Enter the church name.');
      if (!DateTime.utc().setZone(timezone).isValid) throw new InputError('Timezone must be an IANA name such as America/Los_Angeles.');
      const row: Row = { ...Object.fromEntries(columns.Churches.map(name => [name, ''])), churchId, churchName, timezone, discordGuildId: snowflake(text(c.body, 'discordGuildId', 25), 'discordGuildId'), weeklyPostChannelId: snowflake(text(c.body, 'weeklyPostChannelId', 25), 'weeklyPostChannelId'), driverAskChannelId: snowflake(text(c.body, 'driverAskChannelId', 25), 'driverAskChannelId') };
      await this.service.exclusive(async () => {
        if ((await this.service.churches()).some(church => church.churchId.toLowerCase() === churchId.toLowerCase())) throw new InputError('That church ID is already in use.');
        await this.service.db.save('Churches', row);
      });
    });
    this.on('GET', '/api/admin/services', 'super', async () => {
      const o = this.options; const log = (await this.snapshot.rows('NotificationLog').catch(() => [])).slice(-200);
      const since = this.service.now().minus({ days: 7 }).toISO()!;
      const recent = log.filter(row => row.createdAt >= since);
      return { services: [
        { name: 'Data store', on: true, detail: o.store === 'postgres' ? 'Postgres (DATABASE_URL)' : o.store === 'demo' ? 'In-memory demo data' : 'Google Sheet', needs: 'DATA_STORE=postgres and DATABASE_URL to move to Postgres' },
        { name: 'Discord bot', on: !!o.bridge, detail: o.bridge ? 'Attached: posts and DMs work from here' : 'Not attached to this process', needs: 'Run with npm start and WEB_PORT set' },
        { name: 'Text messages (Telnyx)', on: !!o.notifier?.sms, detail: o.notifier?.sms ? o.telnyx ? 'Sending and replies are on' : 'Sending is on' : 'Off: codes and results go by Discord or the portal', needs: 'TELNYX_API_KEY, TELNYX_FROM_NUMBER; TELNYX_PUBLIC_KEY for replies' },
        { name: 'Google Calendar', on: !!o.calendar, detail: o.calendar ? 'Drivers can connect their calendar' : 'Off', needs: 'GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URI, CALENDAR_TOKEN_ENC_KEY' },
        { name: 'Address lookup (OpenStreetMap)', on: !!o.geocoder, detail: o.geocoder ? 'Available when adding a pickup location' : 'Off: coordinates are typed in by hand', needs: 'NOMINATIM_USER_AGENT' },
        { name: 'Driving distances (Google Maps)', on: !!o.distances, detail: o.distances ? 'Available on the pickup locations page' : 'Off: matching uses seeded or straight-line distances', needs: 'GOOGLE_MAPS_API_KEY' },
      ], messages: { sent: recent.filter(row => row.status === 'SENT').length, failed: recent.filter(row => row.status === 'FAILED').length, sms: recent.filter(row => row.channel === 'SMS' && row.status === 'SENT').length,
        failures: recent.filter(row => row.status === 'FAILED').slice(-8).reverse().map(row => ({ at: row.createdAt, type: row.type, channel: row.channel, reason: row.failureReason })) } };
    });
    this.on('GET', '/api/admin/accounts', 'super', async () => ({ accounts: (await this.accounts.all()).filter(row => row.status !== 'DELETED').map(row => ({ accountId: row.accountId, name: row.name, phone: row.phone, role: row.role || 'MEMBER', adminChurches: adminChurches(row), active: !!row.passwordHash, discordLinked: !!row.discordId, lastLoginAt: row.lastLoginAt ?? '' })) }));
    this.on('POST', '/api/admin/accounts/:accountId', 'super', async c => {
      const role = text(c.body, 'role', 12) as Role;
      if (!['MEMBER', 'ADMIN', 'SUPER_ADMIN'].includes(role)) throw new HttpError(400, 'Unknown role.');
      const target = await this.accounts.byId(c.params.accountId);
      if (!target || target.status === 'DELETED') throw new HttpError(404, 'That account no longer exists.');
      const all = (await this.service.churches()).map(church => church.churchId);
      const list = Array.isArray(c.body.adminChurches) ? c.body.adminChurches.map(String).filter(id => all.includes(id)) : [];
      if (role === 'ADMIN' && !list.length) throw new InputError('Choose at least one church for this admin.');
      if (target.role === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN' && (await this.accounts.all()).filter(row => row.role === 'SUPER_ADMIN' && row.status !== 'DELETED').length < 2) throw new InputError('There must always be at least one super-admin.');
      await this.accounts.patch(target.accountId, { role, adminChurches: role === 'ADMIN' ? list.join(', ') : '' });
      // A changed role takes effect at once rather than at their next sign-in.
      if (target.accountId !== c.account!.accountId) this.sessions.endAll(target.accountId);
    });

    // ---- Super-admin: the Sheet itself ----
    const dataTab = (name: string) => { if (!(name in columns) || name === 'Accounts') throw new HttpError(404, 'Unknown tab.'); return name as Tab; };
    this.on('GET', '/api/admin/data/:tab', 'super', async c => { const table = await this.service.db.read(dataTab(c.params.tab)); return { tab: c.params.tab, headers: table.headers.filter(name => !SECRET_COLUMNS.has(name)), rows: table.rows.map((row, index) => ({ index, row: Object.fromEntries(Object.entries(row).filter(([name]) => !SECRET_COLUMNS.has(name))) })).filter(({ row }) => Object.values(row).some(Boolean)) }; });
    this.on('POST', '/api/admin/data/:tab', 'super', c => this.service.exclusive(async () => {
      const tab = dataTab(c.params.tab);
      const { headers, rows } = await this.service.db.read(tab);
      const values: Row = {};
      for (const [name, value] of Object.entries(c.body.values && typeof c.body.values === 'object' ? c.body.values as Record<string, unknown> : {})) {
        if (!headers.includes(name) || SECRET_COLUMNS.has(name)) throw new InputError(`${tab} has no "${name}" column.`);
        values[name] = text({ [name]: value }, name, 2000);
      }
      if (c.body.index === undefined) { await this.service.db.save(tab, { ...Object.fromEntries(headers.map(name => [name, ''])), ...values }); return; }
      const index = Number(c.body.index); const before = c.body.original && typeof c.body.original === 'object' ? c.body.original as Row : {};
      const current = rows[index];
      // The row must still be what the admin was looking at: someone else, or the bot, may have written since.
      if (!current || headers.some(name => !SECRET_COLUMNS.has(name) && (current[name] ?? '') !== String(before[name] ?? ''))) throw new HttpError(409, 'That row changed while you were editing. The table was reloaded: check it and try again.');
      await this.service.db.save(tab, { ...(headers.includes('churchId') ? { churchId: current.churchId } : {}), ...values }, index);
    }));
  }
}
