// What every design draws, worked out once from the API's answers. No React and no DOM, so tests can import it.
import type { Portal, PortalChurch, Week, ZonePoint } from '../../../src/api.js';

export interface Person { id: string; name: string; first: string; zone: string; note: string; reason: string; stop: number }
export interface Car { id: string; name: string; first: string; home: string; seats: number; pending: boolean; index: number; riders: Person[]; free: number }
export interface Board {
  churchId: string; church: string; week: string; published: boolean; planned: boolean; timezoneValid: boolean;
  cars: Car[]; waiting: Person[]; riders: number; seated: number; seats: number; unsent: number;
  /** 0 to 1: how much of the week is settled. Several designs turn this into light. */
  settled: number;
  /** One sentence on where the week stands and what to do next. */
  status: string;
  drivers: { id: string; name: string; seats: number; home: string; available: boolean; pending: boolean }[];
  /** Members with no request yet, for adding one by hand. */
  idle: { id: string; name: string; zone: string }[];
  zones: ZonePoint[]; discord: Week['discord'];
}

const first = (name: string) => name.trim().split(/\s+/)[0] || 'Someone';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const count = plural;
export const ordinal = (n: number) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : Math.min(n % 10, 4) % 4]}`;
/** "Ann", "Ann and Ben", "Ann, Ben and Cy". */
export const list = (items: string[]) => items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

export function buildBoard(week: Week): Board {
  const members = new Map(week.members.map(member => [member.memberId, member]));
  const open = week.requests.filter(request => request.status === 'PENDING');
  const rowOf = new Map(week.assignments.map(row => [row.memberId, row]));
  const person = (memberId: string, stop = 0): Person => {
    const member = members.get(memberId); const name = member?.name || 'Unfinished sign-up';
    return { id: memberId, name, first: first(name), zone: member?.zone || 'No pickup location', note: member?.preferences ?? '', reason: rowOf.get(memberId)?.reason ?? '', stop };
  };
  const seatedIn = (driverId: string) => week.assignments.filter(row => row.status === 'ASSIGNED' && row.driverId === driverId).sort((a, b) => a.stop - b.stop);
  const cars = week.drivers
    .filter(driver => driver.active && (driver.available || seatedIn(driver.driverId).length))
    .map((driver, index): Car => {
      const riders = seatedIn(driver.driverId).map(row => person(row.memberId, row.stop));
      return { id: driver.driverId, name: driver.name || 'Driver', first: first(driver.name || 'Driver'), home: driver.homeZone, seats: driver.seats, pending: driver.pending, index, riders, free: Math.max(0, driver.seats - riders.length) };
    });
  const waiting = open.filter(request => rowOf.get(request.memberId)?.status !== 'ASSIGNED').map(request => person(request.memberId));
  const seated = open.length - waiting.length; const planned = week.assignments.length > 0;
  const status = !week.timezoneValid ? 'This church has no valid timezone, so Chariot can’t tell which Sunday is next.'
    : week.published ? 'Published. Riders and drivers can see their cars.'
    : planned && waiting.length ? `${plural(waiting.length, 'rider')} still need${waiting.length === 1 ? 's' : ''} a seat.`
    : planned ? 'Everyone has a seat.'
    : open.length ? `${plural(open.length, 'rider')} to seat.` : 'No ride requests yet.';
  return {
    churchId: week.church.churchId, church: week.church.churchName, week: week.week, published: week.published, planned, timezoneValid: week.timezoneValid,
    cars, waiting, riders: open.length, seated, seats: cars.filter(car => !car.pending).reduce((sum, car) => sum + car.seats, 0),
    unsent: week.assignments.filter(row => !row.notified).length, settled: open.length ? seated / open.length : 0, status,
    drivers: week.drivers.filter(driver => driver.active).map(driver => ({ id: driver.driverId, name: driver.name || 'Unfinished sign-up', seats: driver.seats, home: driver.homeZone, available: driver.available, pending: driver.pending })),
    idle: week.members.filter(member => !member.pending && !open.some(request => request.memberId === member.memberId)).map(member => ({ id: member.memberId, name: member.name, zone: member.zone })),
    zones: week.zones, discord: week.discord,
  };
}

export interface Stop { zone: string; name: string; mine: boolean; phone: string }
export interface Trip {
  churchId: string; church: string; week: string; pickup: string;
  state: 'seated' | 'driving' | 'asked' | 'unseated' | 'cancelled' | 'none';
  headline: string; detail: string; driver: string;
  /** Where the car starts, then each pickup in order. Empty until the week is published. */
  start: string; stops: Stop[]; seats: number;
  canAsk: boolean; canCancel: boolean;
  drive: null | { available: boolean; active: boolean; seats: number; home: string; pending: boolean };
}
export function buildTrip(church: PortalChurch): Trip {
  const { ride, driver } = church;
  const pickup = church.pickup || 'your pickup spot';
  const active = !!ride && ride.status !== 'CANCELLED';
  const base = { churchId: church.churchId, church: church.churchName, week: church.week, pickup: church.pickup, driver: '', start: '', stops: [] as Stop[], seats: 0, canAsk: !active && !(church.published && !ride), canCancel: active, drive: driver && { available: driver.available, active: driver.active, seats: driver.seats, home: driver.homeZone, pending: driver.pending } };
  if (ride?.status === 'ASSIGNED') {
    const [start = '', ...zones] = ride.route ?? []; const mine = (ride.stop ?? 1) - 1; const name = ride.driverName || 'Your driver';
    return { ...base, state: 'seated', driver: name, start, stops: zones.map((zone, i) => ({ zone, name: i === mine ? 'You' : '', mine: i === mine, phone: '' })), seats: zones.length, headline: `${first(name)} is picking you up`, detail: `You’re the ${ordinal(mine + 1)} of ${plural(zones.length, 'stop')}. Wait at ${pickup}.` };
  }
  if (driver?.available && !active) {
    const riders = driver.passengers ?? [];
    return { ...base, state: 'driving', driver: 'You', start: driver.homeZone, stops: riders.map(rider => ({ zone: rider.zone, name: rider.name, mine: false, phone: rider.phone })), seats: Math.max(driver.seats, riders.length),
      headline: riders.length ? `You’re driving ${plural(riders.length, 'person', 'people')}` : 'You’re driving on Sunday',
      detail: riders.length ? `Start with ${riders[0].name} at ${riders[0].zone}.` : driver.passengers ? 'Nobody needed your seats this week. Thank you for offering them.' : `You have ${plural(driver.seats, 'seat')} to share. Your riders appear here once the week is matched.` };
  }
  if (ride?.status === 'UNASSIGNED') return { ...base, state: 'unseated', headline: 'No seat for you yet', detail: `${ride.reason ? `${ride.reason} ` : ''}Your church admin can see this and will follow up.` };
  if (ride?.status === 'PENDING') return { ...base, state: 'asked', headline: 'You’re on the list', detail: church.published ? 'This week is already matched, so an admin will place you by hand.' : `Cars are matched on Saturday. Your pickup is ${pickup}.` };
  if (ride?.status === 'CANCELLED') return { ...base, state: 'cancelled', headline: 'Your ride is cancelled', detail: 'Changed your mind? You can ask again.' };
  return { ...base, state: 'none', headline: 'Need a ride on Sunday?', detail: church.published ? 'This Sunday is already matched. Ask your church admin if you still need a seat.' : `We’ll look for a car that passes ${pickup}.` };
}
export const buildTrips = (portal: Portal) => portal.churches.filter(church => church.joined || church.driver).map(buildTrip);

/** Miles between two points on the ground. */
export function miles(a: ZonePoint, b: ZonePoint) {
  if (a.latitude === null || a.longitude === null || b.latitude === null || b.longitude === null) return 0;
  const rad = Math.PI / 180; const x = (b.longitude - a.longitude) * rad * Math.cos((a.latitude + b.latitude) / 2 * rad); const y = (b.latitude - a.latitude) * rad;
  return Math.hypot(x, y) * 3958.8;
}

/** Places stops along a line by real distance, but never so close that their signs overlap. */
export function space(distances: number[], longest: number, span: number, least: number) {
  const step = Math.min(least, span / Math.max(1, distances.length - 1)); const out = distances.map(distance => longest ? distance / longest * span : 0);
  out.forEach((_, i) => { if (i) out[i] = Math.max(out[i], out[i - 1] + step); });
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i], span - (out.length - 1 - i) * step);
  return out;
}
/** How far along the drive each pickup is, in straight-line miles from the driver's start. */
export function along(home: string, zones: string[], points: ZonePoint[]) {
  const at = new Map(points.map(point => [point.zoneName, point])); let from = at.get(home); let total = 0;
  return zones.map(zone => { const next = at.get(zone); if (from && next) total += miles(from, next); from = next ?? from; return total; });
}
