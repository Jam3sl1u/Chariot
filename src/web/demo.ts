import { readFileSync } from 'node:fs';
import { DateTime } from 'luxon';
import { Memory } from '../memory.js';
import { Service } from '../service.js';
import type { Row } from '../sheets.js';
import { weekDate } from '../time.js';
import { zonePriorityOrder } from '../zones.js';
import { Accounts, identityOf } from './accounts.js';
import type { DiscordBridge, WebOptions } from './api.js';
import { runAssignments } from './assign.js';
import { Notifier } from '../services/notify.js';

const PASSWORD = 'chariot-demo';
const csv = (file: string) => readFileSync(new URL(`../../documentation/seed-data/${file}`, import.meta.url), 'utf8').trim().split('\n').slice(1).map(line => line.split(','));
const FIRST = ['Maya', 'Ethan', 'Grace', 'Noah', 'Hannah', 'Caleb', 'Abigail', 'Josiah', 'Naomi', 'Micah', 'Lydia', 'Elijah', 'Esther', 'Isaac', 'Ruth', 'Daniel', 'Priscilla', 'Samuel', 'Chloe', 'Levi', 'Phoebe', 'Silas', 'Miriam', 'Jonah', 'Tabitha', 'Asher'];
const LAST = ['Kim', 'Nguyen', 'Park', 'Garcia', 'Chen', 'Okafor', 'Patel', 'Lee', 'Tran', 'Morales', 'Wu', 'Bennett', 'Singh'];

/**
 * A self-contained practice copy: two made-up churches on in-memory data, with a stand-in for
 * Discord that keeps "sent" messages in an inbox the page can show. Nothing leaves this process.
 */
export async function createDemo(): Promise<WebOptions & { service: Service }> {
  const db = new Memory();
  const service = new Service(db);
  const now = DateTime.utc().toISO()!;
  const church = (churchId: string, churchName: string): Row => ({
    churchId, churchName, discordGuildId: '100000000000000001', weeklyPostChannelId: '100000000000000002', driverAskChannelId: '100000000000000003', driverRoleId: '', timezone: 'America/Los_Angeles',
    weeklySendDay: '', weeklySendTime: '', weeklyMessageTemplate: `🚗 Need a ride to ${churchName} this Sunday? React to this post by Saturday 10am.`, driverAskMessageTemplate: '[{churchName}] Drivers: react if you can drive on {weekDate}.',
    registrationDmTemplate: '', activeMessageId: '', activeWeekDate: '', driverAskMessageId: '', driverAskWeek: '', availabilityResetWeek: '', assignmentCompletedWeek: '',
  });
  db.data.Churches.push(church('CH01', 'Harvest Campus Church'), church('CH02', 'Cornerstone Irvine'));
  const points = csv('pickup_points.csv');
  points.forEach(([zoneName, latitude, longitude], i) => db.data.Zones.push({ zoneId: `uci-housing-${String(i + 1).padStart(2, '0')}`, zoneName, zonePriorityOrder: String(zonePriorityOrder(zoneName)), latitude, longitude }));
  for (const [locationA, locationB, distanceFeet, distanceMiles] of csv('pickup_point_pairs.csv')) db.data.ZoneDistances.push({ locationA, locationB, distanceFeet, distanceMiles });

  const accounts = new Accounts(service);
  let serial = 0;
  const person = async (churchId: string, name: string, zone: string, options: { seats?: number; available?: boolean; role?: 'ADMIN' | 'SUPER_ADMIN'; request?: boolean; discord?: boolean; preferences?: string } = {}) => {
    const phone = `949555${String(100 + serial++).padStart(4, '0')}`;
    const account = await accounts.create({ phone, name, password: PASSWORD, role: options.role, adminChurches: options.role === 'ADMIN' ? churchId : '' });
    const identity = options.discord ? `2000000000000000${String(serial).padStart(2, '0')}` : identityOf(account);
    if (options.discord) await accounts.patch(account.accountId, { discordId: identity });
    await service.runChurch(churchId, async row => {
      await service.register(row, identity, { name, phone: `(949) 555-${phone.slice(-4)}`, zone, preferences: options.preferences ?? '', isDriver: String(!!options.seats), seatsAvailable: String(options.seats ?? ''), ...(options.discord ? { discordUsername: name.toLowerCase().replace(/\W+/g, '.') } : {}) });
      if (options.seats && options.available !== false) await service.setAvailability(row, identity, true);
      if (options.request) await service.setRequest(row, identity, true, undefined, options.discord ? undefined : 'WEB');
    });
    return { phone, account };
  };
  const owner = await person('CH01', 'Jordan Rivera', 'Verano', { role: 'SUPER_ADMIN', seats: 4 });
  const admin = await person('CH02', 'Sam Okafor', 'Mesa Court', { role: 'ADMIN', seats: 3 });
  const rider = await person('CH01', 'Maya Kim', 'Middle Earth', { request: true, preferences: 'Happy to sit anywhere. Usually ready 15 minutes early.' });
  const driver = await person('CH01', 'Ethan Park', 'Camino del Sol', { seats: 4, discord: true });
  const zones = points.map(([name]) => name);
  for (let i = 0; i < 26; i++) {
    const churchId = i % 5 < 3 ? 'CH01' : 'CH02';
    const name = `${FIRST[(i + 4) % FIRST.length]} ${LAST[(i * 5 + 2) % LAST.length]}`;
    const drives = i % 6 === 1;
    await person(churchId, name, zones[(i * 7 + 3) % zones.length], { seats: drives ? 3 + (i % 2) : undefined, available: i % 12 !== 7, request: !drives && i % 9 !== 8, discord: i % 3 === 0, preferences: i % 8 === 2 ? 'Needs room for a guitar case.' : '' });
  }
  // One rider whose pickup needs a person to place them, and a few past weeks so history and stats have something to show.
  await person('CH01', 'Theo Marsh', 'Other / Not Listed', { request: true, preferences: 'Lives off campus near the Spectrum.' });
  for (const row of await service.churches()) {
    const week = DateTime.fromISO(weekDate(row, service.now()));
    const members = db.data.Members.filter(member => member.churchId === row.churchId && member.canDrive !== 'true');
    const drivers = db.data.Drivers.filter(entry => entry.churchId === row.churchId);
    for (let back = 1; back <= 8; back++) {
      const past = week.minus({ weeks: back }).toISODate()!;
      members.filter((_, i) => (i + back) % 3 !== 0).forEach((member, i) => {
        const cancelled = (i + back) % 11 === 0; const seated = !cancelled && (i + back) % 9 !== 0;
        db.data.RideRequests.push({ requestId: `demo-${row.churchId}-${past}-${i}`, churchId: row.churchId, weekDate: past, memberId: member.memberId, status: cancelled ? 'CANCELLED' : 'PENDING', hasPlusOne: 'false', plusOneName: '', plusOnePhone: '', plusOnePromptId: '', source: '' });
        if (!cancelled) db.data.Assignments.push({ weekDate: past, churchId: row.churchId, driverId: seated ? drivers[i % drivers.length].driverId : '', memberId: member.memberId, seatPosition: seated ? String(1 + (i % 3)) : '', notified: 'true', unassignedReason: seated ? '' : 'No available driver seats in this church.', assignmentStatus: seated ? 'ASSIGNED' : 'UNASSIGNED' });
      });
    }
  }
  await service.runChurch('CH02', row => runAssignments(service, row));
  db.data.Schedules.push(
    { jobId: 'weekly-post', enabled: 'TRUE', churchId: 'CH01', day: 'Wednesday', time: '09:00', command: '/rides broadcast name:sunday-rides', message: '', channel: '', lastRunWeek: '', lastStatus: 'OK', lastError: '', lastRunAt: now, attempts: '', attemptWeek: '', messageSentWeek: '' },
    { jobId: 'driver-ask', enabled: 'TRUE', churchId: 'CH01', day: 'Thursday', time: '12:00', command: '/rides ask-drivers church:CH01', message: 'Drivers, we need you this week!', channel: 'drivers', lastRunWeek: '', lastStatus: '', lastError: '', lastRunAt: '', attempts: '', attemptWeek: '', messageSentWeek: '' },
    { jobId: 'friday-reminder', enabled: 'FALSE', churchId: 'CH02', day: 'Friday', time: '17:00', command: '', message: 'Last call for rides to {churchName} on {weekDate}.', channel: 'rides', lastRunWeek: '', lastStatus: 'FAILED', lastError: 'unexpected failure (Discord/Node code 50013). Check that the bot can view, send and read history in that channel', lastRunAt: now, attempts: '', attemptWeek: '', messageSentWeek: '' },
  );
  db.data.Broadcasts.push({ broadcastId: 'sunday-rides', type: 'post', churches: 'CH01, CH02', greeting: 'Good morning! Rides for Sunday {weekDate} are open. React under your church below.', greetingMessageId: '', greetingWeek: '' });

  const outbox: { to: string; content: string; at: string }[] = [];
  let posted = 0;
  // Both channels are simulated: whatever would be texted or DMed lands in the demo inbox instead.
  const notifier = new Notifier(service, {
    sms: async (to, content) => { outbox.push({ to: `SMS to ${to}`, content, at: DateTime.utc().toISO()! }); },
    dm: async (discordId, content) => { outbox.push({ to: `Discord DM to ${(await accounts.all()).find(row => row.discordId === discordId)?.name ?? 'a member'}`, content, at: DateTime.utc().toISO()! }); },
  });
  const bridge: DiscordBridge = {
    async command(command) {
      if (command.kind === 'broadcast') return ['Greeting posted.', 'CH01: posted.', 'CH02: posted.'];
      await service.runChurch(command.churchId, async row => {
        const week = weekDate(row, service.now());
        if (command.kind === 'post') await service.patch('Churches', row, {}, { activeMessageId: `demo-post-${++posted}`, activeWeekDate: week });
        if (command.kind === 'ask-drivers') await service.patch('Churches', row, {}, { driverAskMessageId: `demo-ask-${++posted}`, driverAskWeek: week });
      });
      return ['Completed (demo: nothing was posted to Discord).'];
    },
  };
  return {
    service, bridge, notifier, store: 'demo', sessionMinutes: 30,
    demo: { outbox, accounts: [
      { label: 'Super-admin', phone: owner.phone, password: PASSWORD }, { label: 'Church admin', phone: admin.phone, password: PASSWORD },
      { label: 'Rider', phone: rider.phone, password: PASSWORD }, { label: 'Driver', phone: driver.phone, password: PASSWORD },
    ] },
  };
}
