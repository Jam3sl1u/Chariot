/** The browser's side of the JSON API. Keeps the CSRF token and tells the app when a session ends. */
export interface User { accountId: string; name: string; phone: string; role: 'MEMBER' | 'ADMIN' | 'SUPER_ADMIN'; adminChurches: string[]; discordLinked: boolean }
export interface SessionInfo {
  user: User | null; csrf: string | null; expires: number | null;
  config: { demo: boolean; demoAccounts: { label: string; phone: string; password: string }[]; discord: boolean; sms: boolean; calendar: boolean; canNotify: boolean; geocoding: boolean; distanceMatrix: boolean; sessionMinutes: number; minPassword: number };
  churches: { churchId: string; churchName: string }[]; zones: string[];
}
export interface ZonePoint { zoneName: string; latitude: number | null; longitude: number | null; zoneId?: string; priority?: number }
export interface PortalChurch {
  churchId: string; churchName: string; week: string; published: boolean; joined: boolean; pickup: string;
  ride: null | { status: 'PENDING' | 'ASSIGNED' | 'UNASSIGNED' | 'CANCELLED'; driverName?: string; stop?: number; stops?: number; route?: string[]; reason?: string };
  driver: null | { seats: number; homeZone: string; active: boolean; pending: boolean; available: boolean; route: string[]; passengers: null | { stop: number; name: string; zone: string; phone: string; preferences: string }[] };
}
export interface Portal {
  profile: null | { name: string; zone: string; preferences: string; phone: string; notificationPreference: 'SMS' | 'DISCORD_DM'; smsOptedOut: boolean };
  churches: PortalChurch[]; zones: ZonePoint[]; calendarConnected: boolean;
  history: { churchName: string; week: string; status: string; driverName: string }[];
}
export interface WeekMember { memberId: string; name: string; phone: string; zone: string; preferences: string; canDrive: boolean; pending: boolean; discordUsername: string; via: 'web' | 'discord' | 'sheet'; hasLogin: boolean }
export interface WeekDriver { driverId: string; memberId: string; name: string; seats: number; homeZone: string; active: boolean; available: boolean; pending: boolean; discordUsername: string; phone: string }
export interface Week {
  church: Record<string, string>; week: string; timezoneValid: boolean; published: boolean;
  discord: { connected: boolean; postLive: boolean; askLive: boolean };
  zones: ZonePoint[]; members: WeekMember[]; drivers: WeekDriver[];
  requests: { requestId: string; memberId: string; status: string; source: 'web' | 'discord' }[];
  assignments: { memberId: string; driverId: string; stop: number; status: string; reason: string; notified: boolean }[];
}
export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message); } }

let csrf = '';
let onSignedOut: () => void = () => {};
let onActivity: () => void = () => {};
export const hooks = { set(signedOut: () => void, activity: () => void) { onSignedOut = signedOut; onActivity = activity; }, csrf(value: string | null) { csrf = value ?? ''; } };

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, body === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Chariot': '1', 'X-Chariot-Csrf': csrf }, body: JSON.stringify(body) });
  } catch { throw new ApiError(0, 'Could not reach Chariot. Check your connection and try again.'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/')) onSignedOut();
    throw new ApiError(response.status, data.error ?? 'Something went wrong. Please try again.');
  }
  if (path !== '/session') onActivity();
  return data as T;
}
