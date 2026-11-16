import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { InputError, type Service } from '../service.js';
import type { Row } from '../sheets.js';

export type Role = 'MEMBER' | 'ADMIN' | 'SUPER_ADMIN';
export const MIN_PASSWORD = 8;
const MAX_CODE_ATTEMPTS = 5;

/** Digits only, without a leading US country code, so "(949) 555-0100" and "+1 949 555 0100" match. */
export function normalizePhone(text: string | undefined) {
  const digits = (text ?? '').replace(/\D/g, '');
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
}
export const validPhone = (text: string | undefined) => { const n = normalizePhone(text).length; return n >= 7 && n <= 15; };
/** A person who signed up on the web has no Discord ID; this stands in for it in Members and Drivers. */
export const webIdentity = (accountId: string) => `web:${accountId}`;
export const isDiscordId = (id: string | undefined) => !!id && /^\d{5,25}$/.test(id);
export const identityOf = (account: Row) => account.discordId?.trim() || webIdentity(account.accountId);
export const adminChurches = (account: Row) => (account.adminChurches ?? '').split(',').map(part => part.trim()).filter(Boolean);

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 32, (error, key) => error ? reject(error) : resolve(key)));
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`;
}
export async function verifyPassword(password: string, stored: string | undefined) {
  const [scheme, salt, hash] = (stored ?? '').split('$');
  // Always derive, so an unknown phone takes as long as a wrong password.
  const expected = Buffer.from(scheme === 'scrypt' && hash ? hash : '', 'base64');
  const actual = await derive(password, Buffer.from(scheme === 'scrypt' && salt ? salt : 'missing', 'base64'));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
const hashCode = (accountId: string, code: string) => createHash('sha256').update(`${accountId}:${code.trim().toUpperCase()}`).digest('hex');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Sign-in records, kept in the Accounts tab. Every write goes through the Service's single-writer queue. */
export class Accounts {
  constructor(private service: Service) {}

  async all() { return (await this.service.db.read('Accounts')).rows.filter(row => row.accountId?.trim()); }
  async byId(accountId: string) { return (await this.all()).find(row => row.accountId === accountId); }
  async byPhone(phone: string) {
    const wanted = normalizePhone(phone);
    return wanted ? (await this.all()).find(row => row.status !== 'DELETED' && row.phone === wanted) : undefined;
  }
  async byDiscordId(discordId: string) { return (await this.all()).find(row => row.status !== 'DELETED' && row.discordId === discordId); }

  patch(accountId: string, values: Row) {
    return this.service.exclusive(async () => {
      const matches = (await this.service.db.read('Accounts')).rows.map((row, i) => ({ row, i })).filter(({ row }) => row.accountId === accountId);
      if (matches.length !== 1) throw new InputError('That account changed or was removed. Please try again.');
      await this.service.db.save('Accounts', values, matches[0].i);
      return { ...matches[0].row, ...values };
    });
  }
  /** Creates an account. Without a password it stays inactive until a code is redeemed. */
  create(input: { phone: string; name: string; password?: string; role?: Role; discordId?: string; adminChurches?: string }) {
    return this.service.exclusive(async () => {
      const phone = normalizePhone(input.phone);
      if (!validPhone(phone)) throw new InputError('Enter a valid phone number.');
      const rows = (await this.service.db.read('Accounts')).rows;
      if (rows.some(row => row.status !== 'DELETED' && row.phone === phone)) throw new InputError('An account with this phone number already exists. Sign in, or reset your password.');
      const account: Row = {
        accountId: randomUUID(), phone, name: input.name.trim(), passwordHash: input.password ? await hashPassword(input.password) : '',
        role: input.role ?? 'MEMBER', adminChurches: input.adminChurches ?? '', discordId: input.discordId ?? '', status: 'ACTIVE',
        createdAt: this.service.now().toISO()!, lastLoginAt: '', resetCodeHash: '', resetExpiry: '', resetAttempts: '',
      };
      await this.service.db.save('Accounts', account);
      return account;
    });
  }
  /** Issues a one-time code. `short` is the 6-digit, 10-minute kind sent to the person; otherwise an admin hands over an 8-character, 72-hour one. */
  async issueCode(account: Row, short: boolean) {
    const code = short ? String(randomInt(0, 1_000_000)).padStart(6, '0') : Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    const expires = this.service.now().plus(short ? { minutes: 10 } : { hours: 72 });
    await this.patch(account.accountId, { resetCodeHash: hashCode(account.accountId, code), resetExpiry: expires.toISO()!, resetAttempts: '0' });
    return code;
  }
  /** Redeems a code and sets the password. Wrong guesses are counted; the code dies after five. */
  async redeemCode(phone: string, code: string, password: string) {
    const failure = new InputError('That code is wrong or has expired. Request a new one.');
    const account = await this.byPhone(phone);
    if (!account?.resetCodeHash || !account.resetExpiry) { await verifyPassword(password, ''); throw failure; }
    if (this.service.now().toISO()! > account.resetExpiry || Number(account.resetAttempts) >= MAX_CODE_ATTEMPTS) {
      await this.patch(account.accountId, { resetCodeHash: '', resetExpiry: '', resetAttempts: '' });
      throw failure;
    }
    const expected = Buffer.from(account.resetCodeHash, 'hex'); const actual = Buffer.from(hashCode(account.accountId, code), 'hex');
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      await this.patch(account.accountId, { resetAttempts: String((Number(account.resetAttempts) || 0) + 1) });
      throw failure;
    }
    return this.patch(account.accountId, { passwordHash: await hashPassword(password), resetCodeHash: '', resetExpiry: '', resetAttempts: '' });
  }
  /** Makes sure the configured owner can sign in. An existing account keeps its password and is only promoted. */
  async bootstrap(phone: string, password: string) {
    if (!validPhone(phone) || password.length < MIN_PASSWORD) throw new Error(`WEB_ADMIN_PHONE must be a phone number and WEB_ADMIN_PASSWORD at least ${MIN_PASSWORD} characters.`);
    const existing = await this.byPhone(phone);
    if (!existing) await this.create({ phone, name: 'Chariot Admin', password, role: 'SUPER_ADMIN' });
    else if (existing.role !== 'SUPER_ADMIN') await this.patch(existing.accountId, { role: 'SUPER_ADMIN' });
  }
}

export interface Session { token: string; accountId: string; csrf: string; expires: number }
/** Sign-in sessions live in this process only: a restart signs everyone out. */
export class Sessions {
  private byToken = new Map<string, Session>();
  constructor(readonly idleMs: number, private clock: () => number = Date.now) {}
  create(accountId: string): Session {
    const session = { token: randomBytes(32).toString('base64url'), accountId, csrf: randomBytes(18).toString('base64url'), expires: this.clock() + this.idleMs };
    this.byToken.set(session.token, session);
    return session;
  }
  /** Returns a live session; `touch` slides its idle deadline. */
  get(token: string | undefined, touch: boolean) {
    const session = token ? this.byToken.get(token) : undefined;
    if (!session) return undefined;
    if (session.expires <= this.clock()) { this.byToken.delete(session.token); return undefined; }
    if (touch) session.expires = this.clock() + this.idleMs;
    return session;
  }
  end(token: string | undefined) { if (token) this.byToken.delete(token); }
  endAll(accountId: string, except?: string) { for (const [token, session] of this.byToken) if (session.accountId === accountId && token !== except) this.byToken.delete(token); }
}

/** Counts attempts per key in a fixed window; `hit` is false once the limit is passed. */
export class RateLimit {
  private seen = new Map<string, { count: number; resets: number }>();
  constructor(private limit: number, private windowMs: number, private clock: () => number = Date.now) {}
  hit(key: string) {
    const now = this.clock();
    if (this.seen.size > 5000) for (const [k, v] of this.seen) if (v.resets <= now) this.seen.delete(k);
    const entry = this.seen.get(key);
    if (!entry || entry.resets <= now) { this.seen.set(key, { count: 1, resets: now + this.windowMs }); return true; }
    return ++entry.count <= this.limit;
  }
  clear(key: string) { this.seen.delete(key); }
}
