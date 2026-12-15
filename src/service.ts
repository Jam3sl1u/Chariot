import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import type { Row, Storage, Tab } from './sheets.js';
import { weekDate, late } from './time.js';

/** Phones are free text: only a non-empty answer is required. */
export const hasPhone = (phone?: string) => !!phone?.trim();
export const yesNo = (text: string) => text.toUpperCase() === 'YES' ? true : text.toUpperCase() === 'NO' ? false : undefined;
export const truth = (text?: string) => text?.toLowerCase() === 'true';
export class InputError extends Error {}
/** Seats on a placeholder Drivers row until the person's own sign-up form replaces it. */
export const DEFAULT_SEATS = 4;
export type DriverReaction =
  | { status: 'ignored' | 'register' | 'seats' }
  | { status: 'applied'; unconfirmed?: boolean }
  | { status: 'copy'; source: Row };

/** One process owns bot writes. Serializes read-modify-write operations across all guilds. */
export class Service {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(readonly db: Storage, readonly now: () => DateTime = () => DateTime.utc()) {}

  async churches() { return (await this.db.read('Churches')).rows.filter(r => r.churchId); }
  private unique(matches: Row[], route: string, churches: Row[]) {
    if (matches.length !== 1 || churches.filter(r => r.churchId === matches[0]?.churchId).length !== 1) {
      console.warn(`Dropped unmapped/ambiguous ${route}`);
      return undefined;
    }
    return matches[0];
  }
  async resolve(guildId: string) {
    const churches = await this.churches();
    return this.unique(churches.filter(r => r.discordGuildId === guildId), `guild: ${guildId}`, churches);
  }
  async resolveChannel(guildId: string, channelId: string) {
    const churches = await this.churches();
    return this.unique(churches.filter(r => r.discordGuildId === guildId && r.weeklyPostChannelId === channelId), `channel: ${guildId}/${channelId}`, churches);
  }
  async resolveMessage(guildId: string, messageId: string) {
    const churches = await this.churches();
    return this.unique(churches.filter(r => r.discordGuildId === guildId && r.activeMessageId === messageId), `weekly message: ${guildId}/${messageId}`, churches);
  }
  async resolveDriverAskMessage(guildId: string, messageId: string) {
    const churches = await this.churches();
    return this.unique(churches.filter(r => r.discordGuildId === guildId && r.driverAskMessageId === messageId), `driver ask: ${guildId}/${messageId}`, churches);
  }
  async resolveChurch(churchId: string) {
    const churches = await this.churches();
    return this.unique(churches.filter(r => r.churchId === churchId), `church: ${churchId}`, churches);
  }
  private queue<T>(resolve: () => Promise<Row | undefined>, work: (church: Row) => Promise<T>): Promise<T | undefined> {
    const task = this.tail.then(async () => {
      const church = await resolve();
      if (church) return work(church);
    });
    this.tail = task.catch(() => undefined);
    return task;
  }
  run<T>(guildId: string, work: (church: Row) => Promise<T>): Promise<T | undefined> {
    return this.queue(() => this.resolve(guildId), work);
  }
  runChannel<T>(guildId: string, channelId: string, work: (church: Row) => Promise<T>): Promise<T | undefined> {
    return this.queue(() => this.resolveChannel(guildId, channelId), work);
  }
  runMessage<T>(guildId: string, messageId: string, work: (church: Row) => Promise<T>): Promise<T | undefined> {
    return this.queue(() => this.resolveMessage(guildId, messageId), work);
  }
  runDriverAskMessage<T>(guildId: string, messageId: string, work: (church: Row) => Promise<T>): Promise<T | undefined> {
    return this.queue(() => this.resolveDriverAskMessage(guildId, messageId), work);
  }
  runChurch<T>(churchId: string, work: (church: Row) => Promise<T>): Promise<T | undefined> {
    return this.queue(() => this.resolveChurch(churchId), work);
  }
  /** Runs one unit of work in the same single-writer queue as every other bot write. */
  exclusive<T>(work: () => Promise<T>): Promise<T> {
    const task = this.tail.then(work);
    this.tail = task.catch(() => undefined);
    return task;
  }
  async broadcasts() { return (await this.db.read('Broadcasts')).rows.filter(r => r.broadcastId?.trim()); }
  patchBroadcast(broadcastId: string, values: Row) {
    return this.exclusive(async () => {
      const matches = (await this.db.read('Broadcasts')).rows.map((row, i) => ({ row, i })).filter(({ row }) => row.broadcastId?.trim() === broadcastId);
      if (matches.length !== 1) throw new InputError('That broadcast changed or was removed. Please try again.');
      await this.db.save('Broadcasts', values, matches[0].i);
    });
  }
  async schedules() { return (await this.db.read('Schedules')).rows.filter(r => r.jobId?.trim()); }
  patchSchedule(jobId: string, values: Row) {
    return this.exclusive(async () => {
      const matches = (await this.db.read('Schedules')).rows.map((row, i) => ({ row, i })).filter(({ row }) => row.jobId?.trim() === jobId);
      if (matches.length !== 1) throw new InputError('That scheduled job changed or was removed. Please try again.');
      await this.db.save('Schedules', values, matches[0].i);
    });
  }
  /** Cancels (never deletes) the week's pending requests; a fresh reaction restores one to PENDING. */
  async cancelWeekRequests(church: Row, week: string) {
    const pending = (await this.rows('RideRequests', church)).filter(r => r.weekDate === week && r.status === 'PENDING');
    for (const ride of pending) await this.patch('RideRequests', church, { requestId: ride.requestId }, { status: 'CANCELLED' });
    return pending.length;
  }
  /** Sets every driver unavailable for the week; returns how many had said yes. */
  async resetWeekDrivers(church: Row, week: string) {
    let cleared = 0;
    for (const driver of await this.rows('Drivers', church)) {
      if (driver.isAvailableThisWeek?.toLowerCase() === 'true' && driver.availabilityWeek === week) cleared++;
      await this.patch('Drivers', church, { driverId: driver.driverId }, { isAvailableThisWeek: 'false', availabilityWeek: week, respondedWeek: '', askedWeek: '', askMessageId: '' });
    }
    await this.patch('Churches', church, {}, { availabilityResetWeek: week });
    return cleared;
  }
  async rows(tab: Tab, church: Row) {
    const rows = (await this.db.read(tab)).rows;
    return tab === 'Zones' ? rows : rows.filter(r => r.churchId === church.churchId);
  }
  async patch(tab: Tab, church: Row, key: Row, values: Row) {
    // Resolve again immediately before any write; never trust client-supplied church IDs.
    const current = await this.resolveChurch(church.churchId);
    if (!current || current.churchId !== church.churchId || current.discordGuildId !== church.discordGuildId || current.weeklyPostChannelId !== church.weeklyPostChannelId) throw new InputError('Church configuration changed. Please try again.');
    const rows = (await this.db.read(tab)).rows;
    const matches = rows.map((row, i) => ({ row, i })).filter(({ row }) => row.churchId === church.churchId && Object.entries(key).every(([k, v]) => row[k] === v));
    if (matches.length > 1) throw new InputError(`Duplicate ${tab} rows; ask an admin to repair the Sheet.`);
    if (!matches.length && (tab === 'Churches' || tab === 'Drivers' || (tab === 'RideRequests' && key.requestId))) throw new InputError('That record was removed. Refresh and try again.');
    await this.db.save(tab, { ...key, ...values, churchId: church.churchId }, matches[0]?.i);
  }
  private async localMember(church: Row, discordId: string) {
    const matches = (await this.rows('Members', church)).filter(r => r.discordId === discordId);
    if (matches.length > 1) throw new InputError('Duplicate member rows; contact an admin.');
    return matches[0];
  }
  private complete(member: Row | undefined) {
    // Legacy rows predate profileStatus. A pending row may also be completed by an
    // admin directly in Sheets, without requiring them to know an internal label.
    return !!member && (member.profileStatus !== 'PENDING' || (!!member.name?.trim() && hasPhone(member.phone) && !!member.zone?.trim()));
  }
  async member(church: Row, discordId: string) {
    const local = await this.localMember(church, discordId);
    if (this.complete(local)) return local;
    return (await this.db.read('Members')).rows.find(row => row.discordId === discordId && this.complete(row));
  }
  /** Records an unregistered reactor without making them eligible for a ride. */
  async beginRegistration(church: Row, discordId: string, username?: string) {
    const existing = (await this.db.read('Members')).rows.find(row => row.discordId === discordId);
    if (existing) return existing;
    await this.patch('Members', church, { discordId }, {
      memberId: randomUUID(), createdAt: this.now().toISO()!, profileStatus: 'PENDING',
      name: '', phone: '', preferences: '', zone: '', notificationPreference: '', discordUsername: username ?? '',
    });
    return this.localMember(church, discordId);
  }
  async register(church: Row, discordId: string, data: Row) {
    if (!data.name?.trim() || !hasPhone(data.phone)) throw new InputError('Enter your name and a phone number.');
    const seats = Number(data.seatsAvailable);
    if (data.isDriver === 'true' && (!Number.isInteger(seats) || seats < 1 || seats > 20)) throw new InputError('Volunteer drivers must enter a whole number of seats from 1 to 20.');
    const zones = await this.rows('Zones', church);
    if (data.zone !== 'Other / Not Listed' && !zones.some(z => z.zoneName === data.zone)) throw new InputError('That pickup location is no longer available. Pick another one.');
    const allMembers = (await this.db.read('Members')).rows;
    const completed = allMembers.find(member => member.discordId === discordId && this.complete(member));
    if (completed) return completed;
    const pending = allMembers.find(member => member.discordId === discordId && member.profileStatus === 'PENDING');
    const profileChurch = pending ? await this.resolveChurch(pending.churchId) : church;
    if (!profileChurch) throw new InputError('The temporary profile was removed. React to the weekly post again to start over.');
    await this.patch('Members', profileChurch, { discordId }, {
      memberId: pending?.memberId || randomUUID(), createdAt: pending?.createdAt || this.now().toISO()!,
      ...(data.discordUsername ? { discordUsername: data.discordUsername } : {}),
      name: data.name.trim(), phone: data.phone.trim(), preferences: data.preferences ?? '', zone: data.zone, notificationPreference: 'DISCORD_DM',
      canDrive: String(data.isDriver === 'true'),
      profileStatus: 'COMPLETE',
    });
    const member = await this.localMember(profileChurch, discordId);
    if (data.isDriver === 'true') {
      const drivers = (await this.rows('Drivers', profileChurch)).filter(driver => driver.discordId === discordId);
      if (drivers.length > 1) throw new InputError('Duplicate driver rows; contact an admin.');
      const values = {
        memberId: member!.memberId, name: member!.name, discordId, seatsAvailable: String(seats), homeZone: member!.zone,
        isActive: 'true', signupStatus: 'COMPLETE', ...(data.discordUsername ? { discordUsername: data.discordUsername } : {}),
      };
      // An existing row keeps its availability: registering must not undo a reaction already given.
      if (drivers[0]) await this.patch('Drivers', profileChurch, { driverId: drivers[0].driverId }, values);
      else {
        if (!await this.resolveChurch(profileChurch.churchId)) throw new InputError('Church configuration changed. Please try again.');
        await this.db.save('Drivers', { ...values, driverId: randomUUID(), churchId: profileChurch.churchId, isAvailableThisWeek: 'false', availabilityWeek: '', askedWeek: '', askMessageId: '', respondedWeek: '' });
      }
    }
    return member;
  }
  /** This church's own Members row, created from the shared profile when the person is registered elsewhere. */
  private async ensureLocalMember(church: Row, discordId: string, username?: string) {
    let member = await this.localMember(church, discordId);
    // Rows that predate the discordUsername column fill in the next time the person interacts.
    if (member && username && !member.discordUsername) {
      await this.patch('Members', church, { discordId }, { discordUsername: username });
      member = await this.localMember(church, discordId);
    }
    const profile = member || await this.member(church, discordId);
    if (!member && profile) {
      await this.patch('Members', church, { discordId }, {
        memberId: randomUUID(), createdAt: profile.createdAt || this.now().toISO()!, name: profile.name,
        phone: profile.phone, preferences: profile.preferences ?? '', zone: profile.zone,
        notificationPreference: profile.notificationPreference || 'DISCORD_DM', canDrive: profile.canDrive ?? '',
        discordUsername: username ?? profile.discordUsername ?? '',
      });
      member = await this.localMember(church, discordId);
    }
    return member;
  }
  async request(church: Row, discordId: string, week: string, username?: string) {
    const member = await this.ensureLocalMember(church, discordId, username);
    if (!member) throw new InputError('Please run /register in the church’s weekly rides channel first.');
    const requests = (await this.rows('RideRequests', church)).filter(r => r.memberId === member.memberId && r.weekDate === week);
    if (requests.length > 1) throw new InputError('Duplicate ride requests; contact an admin.');
    return { member, ride: requests[0] };
  }
  async reaction(church: Row, discordId: string, messageId: string, added: boolean, username?: string) {
    const week = weekDate(church, this.now());
    if (messageId !== church.activeMessageId || church.activeWeekDate !== week) return;
    await this.setRequest(church, discordId, added, username);
  }
  /**
   * Creates, restores or cancels this week's ride request. `source` marks where a request came from:
   * `WEB` requests have no Discord reaction behind them, so `/rides sync` leaves them alone.
   */
  async setRequest(church: Row, discordId: string, wanted: boolean, username?: string, source?: string) {
    const week = weekDate(church, this.now());
    const { member, ride } = await this.request(church, discordId, week, wanted ? username : undefined);
    const key = { memberId: member.memberId, weekDate: week };
    if (wanted && church.assignmentCompletedWeek === week && ride?.status !== 'PENDING') throw new InputError('Assignments have run for this week. Please contact an admin.');
    if (!wanted && !ride) return;
    await this.patch('RideRequests', church, key, {
      requestId: ride?.requestId || randomUUID(), status: wanted ? 'PENDING' : 'CANCELLED',
      ...(!ride ? { hasPlusOne: 'false', plusOneName: '', plusOnePhone: '', plusOnePromptId: '' } : {}),
      ...(source !== undefined && wanted ? { source } : {}),
    });
  }
  /**
   * Sets a driver's availability without a Discord reaction (web portal or admin override). It is
   * recorded like a hand edit in the Sheet (`respondedWeek` blank), so `/rides sync` does not undo it.
   */
  async setAvailability(church: Row, discordId: string, available: boolean) {
    const week = weekDate(church, this.now());
    const rows = (await this.rows('Drivers', church)).filter(d => d.discordId === discordId);
    if (rows.length > 1) throw new InputError('Duplicate driver rows for you in this church; contact an admin.');
    const row = rows[0];
    if (!row) throw new InputError('Sign up as a driver first.');
    if (row.isActive?.toLowerCase() === 'false') throw new InputError('Your driver access for this church is turned off. Ask an admin.');
    const alreadyIn = truth(row.isAvailableThisWeek) && row.availabilityWeek === week;
    if (available && church.assignmentCompletedWeek === week && !alreadyIn) throw new InputError('Assignments have run for this week. Please contact an admin.');
    await this.patch('Drivers', church, { driverId: row.driverId }, { isAvailableThisWeek: String(available), availabilityWeek: week, respondedWeek: '' });
  }
  async driverReply(church: Row, discordId: string, promptId: string, text: string) {
    const answer = yesNo(text);
    if (answer === undefined) throw new InputError("Sorry, I didn't understand that. Please reply YES or NO only.");
    const week = weekDate(church, this.now());
    const drivers = (await this.rows('Drivers', church)).filter(d => d.discordId === discordId && d.askMessageId === promptId && d.askedWeek === week && d.isActive?.toLowerCase() !== 'false');
    if (drivers.length !== 1) throw new InputError('This availability prompt is expired or ambiguous. Ask an admin to resend it.');
    await this.patch('Drivers', church, { driverId: drivers[0].driverId }, { isAvailableThisWeek: String(answer), availabilityWeek: week, respondedWeek: week });
    return answer ? (late(church, this.now()) ? 'Availability saved. The assignment time has passed; an admin must arrange any late placement.' : "Got it — you're confirmed as a driver this Sunday. Thanks!") : 'Got it — marked you as unavailable this Sunday. React ✅ in Discord if you need a ride!';
  }
  /** Sets the informational "can drive" flag on this church's Members row, when there is one. */
  async setCanDrive(church: Row, discordId: string, value: boolean) {
    const local = await this.localMember(church, discordId);
    if (local && local.canDrive?.toLowerCase() !== String(value)) await this.patch('Members', church, { discordId }, { canDrive: String(value) });
  }
  /**
   * Handles a reaction on a church's current driver ask. A reaction makes the person available
   * straight away, registered or not. Someone with no Drivers row gets a placeholder row (PENDING,
   * default seats) that their sign-up form later completes; `register` and `seats` tell the caller
   * which prompt to send. `unconfirmed` marks an available placeholder whose seats are still a guess.
   * `copy` means they already drive for another church; the caller creates this church's row from
   * `source` (same seats and home zone) and marks them available.
   */
  async driverReaction(church: Row, discordId: string, messageId: string, added: boolean, username?: string): Promise<DriverReaction> {
    const week = weekDate(church, this.now());
    if (church.driverAskMessageId !== messageId || church.driverAskWeek !== week) return { status: 'ignored' };
    const rows = (await this.rows('Drivers', church)).filter(d => d.discordId === discordId);
    if (rows.length > 1) throw new InputError('Duplicate driver rows for you in this church; contact an admin.');
    const row = rows[0];
    const alreadyIn = !!row && truth(row.isAvailableThisWeek) && row.availabilityWeek === week;
    if (added && church.assignmentCompletedWeek === week && !alreadyIn) throw new InputError('Assignments have run for this week. Please contact an admin.');
    if (row) {
      if (row.isActive?.toLowerCase() === 'false') {
        if (!added) return { status: 'ignored' };
        throw new InputError('Your driver access for this church is turned off. Ask an admin.');
      }
      await this.patch('Drivers', church, { driverId: row.driverId }, {
        isAvailableThisWeek: String(added), availabilityWeek: week, respondedWeek: added ? week : '',
        ...(added && username ? { discordUsername: username } : {}),
      });
      return added && row.signupStatus === 'PENDING' ? { status: 'applied', unconfirmed: true } : { status: 'applied' };
    }
    if (!added) return { status: 'ignored' };
    const profile = await this.member(church, discordId);
    const source = profile ? (await this.db.read('Drivers')).rows.find(d => d.discordId === discordId && d.churchId !== church.churchId && d.isActive?.toLowerCase() !== 'false' && Number(d.seatsAvailable) >= 1) : undefined;
    if (source) return { status: 'copy', source };
    await this.addPlaceholderDriver(church, discordId, profile, week, username);
    return { status: profile ? 'seats' : 'register' };
  }
  /** A Drivers row created from a reaction before sign-up: default seats, available this week, visibly PENDING. */
  private async addPlaceholderDriver(church: Row, discordId: string, profile: Row | undefined, week: string, username?: string) {
    const member = profile ? await this.ensureLocalMember(church, discordId, username) : await this.localMember(church, discordId);
    if (!await this.resolveChurch(church.churchId)) throw new InputError('Church configuration changed. Please try again.');
    await this.db.save('Drivers', {
      driverId: randomUUID(), churchId: church.churchId, memberId: member?.memberId ?? '', name: profile?.name ?? '', discordId,
      discordUsername: username ?? profile?.discordUsername ?? '',
      seatsAvailable: String(DEFAULT_SEATS), homeZone: profile?.zone ?? '', isActive: 'true', isAvailableThisWeek: 'true',
      availabilityWeek: week, askedWeek: '', askMessageId: '', respondedWeek: week, signupStatus: 'PENDING',
    });
    await this.setCanDrive(church, discordId, true);
  }
  /**
   * Completes this church's Drivers row for a registered member: fills in a placeholder or creates the
   * row. They are not available until they react, unless `available` is set because the reaction itself
   * is what triggered this.
   */
  async addDriver(church: Row, discordId: string, options: { seats: number; homeZone?: string; available?: boolean; username?: string }) {
    if (!Number.isInteger(options.seats) || options.seats < 1 || options.seats > 20) throw new InputError('Enter a whole number of seats from 1 to 20.');
    const profile = await this.member(church, discordId);
    if (!profile) throw new InputError('Finish registration first, then react to the driver post again.');
    const existing = (await this.rows('Drivers', church)).filter(d => d.discordId === discordId);
    if (existing.length > 1) throw new InputError('Duplicate driver rows for you in this church; contact an admin.');
    if (existing[0]?.isActive?.toLowerCase() === 'false') throw new InputError('Your driver access for this church is turned off. Ask an admin.');
    const member = await this.ensureLocalMember(church, discordId, options.username);
    if (!member) throw new InputError('Finish registration first, then react to the driver post again.');
    const homeZone = options.homeZone || existing[0]?.homeZone || profile.zone;
    if (existing[0]) {
      const values = { memberId: member.memberId, name: profile.name, seatsAvailable: String(options.seats), homeZone, signupStatus: 'COMPLETE', ...(options.username ? { discordUsername: options.username } : {}) };
      await this.patch('Drivers', church, { driverId: existing[0].driverId }, values);
      await this.setCanDrive(church, discordId, true);
      return { ...existing[0], ...values };
    }
    if (!await this.resolveChurch(church.churchId)) throw new InputError('Church configuration changed. Please try again.');
    const week = weekDate(church, this.now());
    const row = {
      driverId: randomUUID(), churchId: church.churchId, memberId: member.memberId, name: profile.name, discordId,
      discordUsername: options.username ?? profile.discordUsername ?? '', seatsAvailable: String(options.seats), homeZone, isActive: 'true', signupStatus: 'COMPLETE',
      isAvailableThisWeek: String(!!options.available), availabilityWeek: options.available ? week : '',
      askedWeek: '', askMessageId: '', respondedWeek: options.available ? week : '',
    };
    await this.db.save('Drivers', row);
    await this.setCanDrive(church, discordId, true);
    return row;
  }
}
