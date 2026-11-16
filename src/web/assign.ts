import { assignByZone, type AssignmentRider } from '../assignment.js';
import { InputError, truth, type Service } from '../service.js';
import type { Row, Tab } from '../sheets.js';
import { weekDate } from '../time.js';
import { recipientOf, type Notifier } from '../services/notify.js';

export const statusOf = (row: Row) => row.assignmentStatus || (row.driverId ? 'ASSIGNED' : 'UNASSIGNED');
type Indexed = { row: Row; i: number };

async function indexed(service: Service, tab: Tab, churchId: string) {
  return (await service.db.read(tab)).rows.map((row, i) => ({ row, i })).filter(({ row }) => row.churchId === churchId);
}
/** Coordinates and cached distances for the planner. Both are optional: without them only same-housing and zone priority apply. */
async function routing(service: Service) {
  const zones = (await service.db.read('Zones')).rows.filter(zone => zone.zoneName);
  const coordinates: Record<string, { latitude: number; longitude: number }> = {};
  for (const zone of zones) if (zone.latitude && zone.longitude && Number.isFinite(Number(zone.latitude)) && Number.isFinite(Number(zone.longitude))) coordinates[zone.zoneName] = { latitude: Number(zone.latitude), longitude: Number(zone.longitude) };
  const feet = new Map<string, number>();
  try {
    for (const pair of (await service.db.read('ZoneDistances')).rows) {
      if (!pair.locationA || !pair.locationB || !Number.isFinite(Number(pair.distanceFeet))) continue;
      feet.set(`${pair.locationA}\u0000${pair.locationB}`, Number(pair.distanceFeet)); feet.set(`${pair.locationB}\u0000${pair.locationA}`, Number(pair.distanceFeet));
    }
  } catch { /* ZoneDistances is optional: seed:routing-data creates it */ }
  return { zones, coordinates, distanceFeet: (from: string, to: string) => feet.get(`${from}\u0000${to}`) };
}

/**
 * The weekly assignment pass for one church: the same rules as `assignChurch_` in apps-script/Code.gs.
 * Seated riders keep their seat, a cancelled rider frees theirs, and only new or still-unseated
 * riders are planned. Rows are updated in place and never deleted. Call inside `service.runChurch`.
 */
export async function runAssignments(service: Service, church: Row) {
  const churchId = church.churchId;
  const week = weekDate(church, service.now());
  const members = new Map((await service.rows('Members', church)).map(member => [member.memberId, member]));
  const riders: AssignmentRider[] = (await service.rows('RideRequests', church)).filter(request => request.weekDate === week).map(request => {
    const member = members.get(request.memberId);
    if (!member) throw new InputError(`Ride request ${request.requestId} has no member in this church. Fix the RideRequests row first.`);
    return { requestId: request.requestId, memberId: request.memberId, churchId, zone: member.zone, status: request.status as 'PENDING' | 'CANCELLED', hasPlusOne: truth(request.hasPlusOne) };
  });
  const byMember = new Map(riders.map(rider => [rider.memberId, rider]));
  const existing = (await indexed(service, 'Assignments', churchId)).filter(({ row }) => row.weekDate === week);
  const updates: { i: number; values: Row }[] = [];
  const active: Row[] = [];
  const reusable = new Map<string, Indexed>();
  for (const entry of existing) {
    const { row } = entry;
    const rider = byMember.get(row.memberId);
    if (rider?.status === 'CANCELLED') { if (statusOf(row) !== 'CANCELLED') updates.push({ i: entry.i, values: { assignmentStatus: 'CANCELLED' } }); }
    else if (statusOf(row) === 'ASSIGNED') { active.push(row); if (!row.assignmentStatus) updates.push({ i: entry.i, values: { assignmentStatus: 'ASSIGNED' } }); }
    else if (!reusable.has(row.memberId)) reusable.set(row.memberId, entry);
  }
  const seatsUsed = new Map<string, number>(); const lastSeat = new Map<string, number>();
  for (const row of active) {
    seatsUsed.set(row.driverId, (seatsUsed.get(row.driverId) ?? 0) + (byMember.get(row.memberId)?.hasPlusOne ? 2 : 1));
    lastSeat.set(row.driverId, Math.max(lastSeat.get(row.driverId) ?? 0, Number(row.seatPosition) || 0));
  }
  const seated = new Set(active.map(row => row.memberId));
  const { zones, coordinates, distanceFeet } = await routing(service);
  const planned = assignByZone({
    churchId, coordinates, distanceFeet,
    riders: riders.filter(rider => rider.status === 'PENDING' && !seated.has(rider.memberId)),
    drivers: (await service.rows('Drivers', church)).filter(driver => driver.isActive?.toLowerCase() !== 'false').map(driver => ({
      driverId: driver.driverId, churchId, homeZone: driver.homeZone, signupStatus: driver.signupStatus,
      // Availability only counts for the week it was given.
      isAvailableThisWeek: truth(driver.isAvailableThisWeek) && (!driver.availabilityWeek || driver.availabilityWeek === week),
      seatsAvailable: Math.max(0, (Number(driver.seatsAvailable) || 0) - (seatsUsed.get(driver.driverId) ?? 0)),
    })),
    zones: zones.map(zone => ({ zoneId: zone.zoneId, zoneName: zone.zoneName, zonePriorityOrder: Number(zone.zonePriorityOrder) })),
  });
  let added = 0;
  for (const plan of planned) {
    const values: Row = {
      driverId: plan.driverId, memberId: plan.memberId, seatPosition: plan.driverId ? String(plan.seatPosition + (lastSeat.get(plan.driverId) ?? 0)) : '',
      notified: 'false', unassignedReason: plan.unassignedReason ?? '', assignmentStatus: plan.driverId ? 'ASSIGNED' : 'UNASSIGNED',
    };
    const prior = reusable.get(plan.memberId);
    if (prior) updates.push({ i: prior.i, values });
    else { await service.db.save('Assignments', { weekDate: week, churchId, ...values }); added++; }
  }
  for (const update of updates) await service.db.save('Assignments', { churchId, ...update.values }, update.i);
  return { week, added, updated: updates.length, seated: active.length + planned.filter(plan => plan.driverId).length, unseated: planned.filter(plan => !plan.driverId).length };
}

/** Clears this week's plan so the next run starts fresh. Rows stay as CANCELLED history and are reused. */
export async function resetAssignments(service: Service, church: Row) {
  const week = weekDate(church, service.now());
  const rows = (await indexed(service, 'Assignments', church.churchId)).filter(({ row }) => row.weekDate === week && statusOf(row) !== 'CANCELLED');
  for (const { i } of rows) await service.db.save('Assignments', { churchId: church.churchId, driverId: '', seatPosition: '', notified: 'false', unassignedReason: '', assignmentStatus: 'CANCELLED' }, i);
  return rows.length;
}

/** An admin seats one rider with a driver, or takes them out of a car (`driverId` blank). Capacity is the admin's call. */
export async function moveRider(service: Service, church: Row, memberId: string, driverId: string) {
  const week = weekDate(church, service.now());
  const request = (await service.rows('RideRequests', church)).find(row => row.memberId === memberId && row.weekDate === week && row.status === 'PENDING');
  if (!request) throw new InputError('That member has no open ride request this week.');
  if (driverId && !(await service.rows('Drivers', church)).some(driver => driver.driverId === driverId)) throw new InputError('That driver is not in this church.');
  const rows = (await indexed(service, 'Assignments', church.churchId)).filter(({ row }) => row.weekDate === week);
  const mine = rows.filter(({ row }) => row.memberId === memberId);
  const current = mine.find(({ row }) => statusOf(row) !== 'CANCELLED') ?? mine[0];
  if (current && statusOf(current.row) === 'ASSIGNED' && current.row.driverId === driverId) return;
  const lastSeat = Math.max(0, ...rows.filter(({ row }) => statusOf(row) === 'ASSIGNED' && row.driverId === driverId && row.memberId !== memberId).map(({ row }) => Number(row.seatPosition) || 0));
  const values: Row = driverId
    ? { driverId, seatPosition: String(lastSeat + 1), notified: 'false', unassignedReason: '', assignmentStatus: 'ASSIGNED' }
    : { driverId: '', seatPosition: '', notified: 'false', unassignedReason: 'Taken out of a car by an admin.', assignmentStatus: 'UNASSIGNED' };
  if (current) await service.db.save('Assignments', { churchId: church.churchId, ...values }, current.i);
  else await service.db.save('Assignments', { weekDate: week, churchId: church.churchId, memberId, ...values });
  // Close the gap the rider left in their previous car.
  const previous = current && statusOf(current.row) === 'ASSIGNED' ? current.row.driverId : '';
  if (previous) {
    const left = rows.filter(({ row }) => statusOf(row) === 'ASSIGNED' && row.driverId === previous && row.memberId !== memberId).sort((a, b) => Number(a.row.seatPosition) - Number(b.row.seatPosition));
    for (const [position, entry] of left.entries()) if (entry.row.seatPosition !== String(position + 1)) await service.db.save('Assignments', { churchId: church.churchId, seatPosition: String(position + 1) }, entry.i);
  }
}

const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;
/**
 * Tells drivers and riders their result for the week and marks those rows notified (PRD MVP-007),
 * over each person's channel: SMS or Discord DM, with the other as fallback. Someone with no way to
 * be reached still sees the result in the portal, so their row is marked too. A failed delivery
 * leaves the row unmarked and is retried on the next send.
 */
export async function notifyAssignments(service: Service, church: Row, notifier: Notifier) {
  const week = weekDate(church, service.now());
  const rows = (await indexed(service, 'Assignments', church.churchId)).filter(({ row }) => row.weekDate === week && statusOf(row) !== 'CANCELLED');
  const memberRows = await service.rows('Members', church);
  const members = new Map(memberRows.map(member => [member.memberId, member]));
  const drivers = new Map((await service.rows('Drivers', church)).map(driver => [driver.driverId, driver]));
  const pending = rows.filter(({ row }) => !truth(row.notified));
  const failedDrivers = new Set<string>();
  let sent = 0; let failed = 0;
  for (const driverId of new Set(pending.map(({ row }) => row.driverId).filter(Boolean))) {
    const driver = drivers.get(driverId);
    if (!driver) continue;
    const to = recipientOf('DRIVER', driverId, church.churchId, memberRows.find(member => member.discordId && member.discordId === driver.discordId), driver.discordId);
    if (!notifier.plan(to).length) continue;
    const car = rows.filter(({ row }) => row.driverId === driverId && statusOf(row) === 'ASSIGNED').sort((a, b) => Number(a.row.seatPosition) - Number(b.row.seatPosition));
    const lines = car.map(({ row }) => { const member = members.get(row.memberId); return `${row.seatPosition}. ${member?.name || 'Rider'} — ${member?.zone || 'pickup not set'}${member?.phone ? ` — ${member.phone}` : ''}`; });
    if ((await notifier.send(to, 'DRIVER_ASSIGNMENT', `[${church.churchName}] Your riders for Sunday ${week}:\n${lines.join('\n')}`)).ok) sent++;
    else { failed++; failedDrivers.add(driverId); }
  }
  for (const { row, i } of pending) {
    const member = members.get(row.memberId);
    let delivered = !failedDrivers.has(row.driverId);
    const to = recipientOf('MEMBER', row.memberId, church.churchId, member);
    if (member && notifier.plan(to).length) {
      const seated = statusOf(row) === 'ASSIGNED';
      const text = seated
        ? `[${church.churchName}] You have a ride for Sunday ${week} with ${drivers.get(row.driverId)?.name || 'your driver'}. You are the ${ordinal(Number(row.seatPosition) || 1)} pickup, at ${member.zone || 'your pickup location'}.`
        : `[${church.churchName}] We could not seat you for Sunday ${week} yet: ${row.unassignedReason || 'no seat was available.'} An admin will follow up.`;
      if ((await notifier.send(to, seated ? 'MEMBER_ASSIGNMENT' : 'MEMBER_UNASSIGNED', text)).ok) sent++; else { failed++; delivered = false; }
    }
    if (delivered) await service.db.save('Assignments', { churchId: church.churchId, notified: 'true' }, i);
  }
  return { sent, failed };
}

/**
 * The Saturday send (PRD §7.2, WEB-046): publishes the week and tells everyone their result. If
 * anyone is still unseated nothing is sent to anybody, so an admin can place them first.
 */
export async function publishAndNotify(service: Service, church: Row, notifier: Notifier) {
  const week = weekDate(church, service.now());
  const rows = (await service.rows('Assignments', church)).filter(row => row.weekDate === week && statusOf(row) !== 'CANCELLED');
  const open = (await service.rows('RideRequests', church)).filter(row => row.weekDate === week && row.status === 'PENDING');
  const planned = new Set(rows.map(row => row.memberId));
  if (open.some(request => !planned.has(request.memberId))) throw new InputError('Some ride requests have not been matched yet, so results were not sent. Run matching first.');
  const unseated = rows.filter(row => statusOf(row) === 'UNASSIGNED').length;
  if (unseated) throw new InputError(`${unseated} rider${unseated === 1 ? ' is' : 's are'} not seated, so results were not sent to anyone. Seat them in the dashboard, then send.`);
  if (church.assignmentCompletedWeek !== week) await service.patch('Churches', church, {}, { assignmentCompletedWeek: week });
  return notifyAssignments(service, church, notifier);
}
