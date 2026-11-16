// Load only Sheets, rather than all Google APIs on every bot/test startup.
import { sheets, auth, type sheets_v4 } from 'googleapis/build/src/apis/sheets/index.js';

export type Row = Record<string, string>;
export const columns = {
  Churches: ['churchId', 'churchName', 'discordGuildId', 'weeklyPostChannelId', 'driverAskChannelId', 'driverRoleId', 'timezone', 'weeklySendDay', 'weeklySendTime', 'weeklyMessageTemplate', 'driverAskMessageTemplate', 'registrationDmTemplate', 'activeMessageId', 'activeWeekDate', 'driverAskMessageId', 'driverAskWeek', 'availabilityResetWeek', 'assignmentCompletedWeek'],
  Members: ['memberId', 'churchId', 'name', 'discordId', 'zone', 'createdAt', 'phone', 'preferences', 'notificationPreference', 'profileStatus', 'canDrive', 'discordUsername', 'smsOptedOut'],
  Drivers: ['driverId', 'churchId', 'memberId', 'name', 'discordId', 'seatsAvailable', 'homeZone', 'isAvailableThisWeek', 'isActive', 'availabilityWeek', 'askedWeek', 'askMessageId', 'respondedWeek', 'signupStatus', 'discordUsername', 'calendarRefreshToken', 'calendarEventId', 'calendarEventWeek'],
  Zones: ['zoneId', 'zoneName', 'zonePriorityOrder', 'latitude', 'longitude'],
  RideRequests: ['requestId', 'churchId', 'weekDate', 'memberId', 'status', 'hasPlusOne', 'plusOneName', 'plusOnePhone', 'plusOnePromptId', 'source'],
  Assignments: ['weekDate', 'churchId', 'driverId', 'memberId', 'seatPosition', 'notified', 'unassignedReason', 'assignmentStatus'],
  Broadcasts: ['broadcastId', 'type', 'churches', 'greeting', 'greetingMessageId', 'greetingWeek'],
  Schedules: ['jobId', 'enabled', 'churchId', 'day', 'time', 'command', 'message', 'channel', 'lastRunWeek', 'lastStatus', 'lastError', 'lastRunAt', 'attempts', 'attemptWeek', 'messageSentWeek'],
  /** Cached pickup-point distances, seeded by `npm run seed:routing-data`. Read by the assignment run. */
  ZoneDistances: ['locationA', 'locationB', 'distanceFeet', 'distanceMiles'],
  /** Web sign-ins (src/web). `passwordHash` and `resetCodeHash` are one-way hashes, never the secret itself. */
  Accounts: ['accountId', 'phone', 'name', 'passwordHash', 'role', 'adminChurches', 'discordId', 'status', 'createdAt', 'lastLoginAt', 'resetCodeHash', 'resetExpiry', 'resetAttempts'],
  /** One row per delivery attempt (PRD §8). Never holds message text or phone numbers. */
  NotificationLog: ['logId', 'churchId', 'recipientType', 'recipientId', 'type', 'channel', 'status', 'failureReason', 'createdAt'],
  /** Inbound webhook events already handled, so a provider's retry is not applied twice. */
  WebhookEvents: ['eventId', 'source', 'receivedAt'],
} as const;
export type Tab = keyof typeof columns;
/**
 * Informational columns: if the header has not been added yet (setup:sheets not run), the value is
 * skipped rather than failing the write, so a deploy can't break registration.
 */
export const softColumns = new Set(['canDrive', 'discordUsername', 'source', 'latitude', 'longitude', 'smsOptedOut', 'calendarRefreshToken', 'calendarEventId', 'calendarEventWeek']);
/** Tabs that are not scoped to one church, keyed by their own identifier column. */
export const sharedKey: Partial<Record<Tab, string>> = { Zones: 'zoneId', Broadcasts: 'broadcastId', Schedules: 'jobId', ZoneDistances: 'locationA', Accounts: 'accountId', NotificationLog: 'logId', WebhookEvents: 'eventId' };
export interface Table { headers: string[]; rows: Row[] }
export interface Storage {
  read(tab: Tab): Promise<Table>;
  save(tab: Tab, row: Row, index?: number): Promise<void>;
}

function col(index: number): string {
  let value = '';
  for (index++; index > 0; index = Math.floor((index - 1) / 26)) value = String.fromCharCode(65 + (index - 1) % 26) + value;
  return value;
}
function cell(name: string, value: string): string | boolean {
  if (['isAvailableThisWeek', 'isActive', 'hasPlusOne', 'notified', 'canDrive'].includes(name) && /^(true|false)$/i.test(value)) return value.toLowerCase() === 'true';
  return value;
}

/** Google quotas (about 60 reads and 60 writes per minute) are bursty for this bot: back off and retry. */
const RETRYABLE = new Set([429, 500, 502, 503, 504]);
const statusOf = (error: unknown) => {
  const details = error && typeof error === 'object' ? error as { status?: unknown; code?: unknown } : {};
  return Number(typeof details.status === 'number' ? details.status : details.code);
};

export class Sheets implements Storage {
  /** `retryBaseMs` is the first backoff delay; tests pass 0. */
  constructor(private api: sheets_v4.Sheets, private sheetId: string, private retryBaseMs = 2000) {}

  private async retry<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try { return await work(); }
      catch (error) {
        if (attempt >= 5 || !RETRYABLE.has(statusOf(error))) throw error;
        await new Promise(resolve => setTimeout(resolve, Math.min(this.retryBaseMs * 2 ** attempt, 20_000) + Math.random() * this.retryBaseMs / 2));
      }
    }
  }

  static connect(sheetId: string, keyFile: string) {
    const credentials = new auth.GoogleAuth({ keyFile, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
    return new Sheets(sheets({ version: 'v4', auth: credentials }), sheetId);
  }

  async read(tab: Tab): Promise<Table> {
    const result = await this.retry(() => this.api.spreadsheets.values.get({ spreadsheetId: this.sheetId, range: `'${tab}'!A:AZ`, valueRenderOption: 'UNFORMATTED_VALUE' }));
    const [first = [], ...values] = result.data.values ?? [];
    const headers = first.map(String);
    if (new Set(headers).size !== headers.length || !headers.includes(sharedKey[tab] ?? 'churchId')) throw new Error(`Invalid ${tab} headers`);
    return { headers, rows: values.map(cells => Object.fromEntries(headers.map((name, i) => [name, String(cells[i] ?? '')]))) };
  }

  // Explicit setup command only: append missing headers without moving existing columns/data.
  async initialize() {
    await this.ensureTab('Broadcasts');
    await this.ensureTab('Schedules');
    await this.ensureTab('ZoneDistances');
    await this.ensureTab('Accounts');
    await this.ensureTab('NotificationLog');
    await this.ensureTab('WebhookEvents');
    for (const tab of Object.keys(columns) as Tab[]) {
      const { headers } = await this.read(tab);
      const missing = columns[tab].filter(name => !headers.includes(name));
      if (missing.length) await this.retry(() => this.api.spreadsheets.values.update({ spreadsheetId: this.sheetId, range: `'${tab}'!${col(headers.length)}1`, valueInputOption: 'RAW', requestBody: { values: [missing] } }));
    }
  }

  // Tabs setup creates itself: they have no pre-existing data to preserve.
  private async ensureTab(tab: Tab) {
    const { data } = await this.retry(() => this.api.spreadsheets.get({ spreadsheetId: this.sheetId, fields: 'sheets.properties.title' }));
    if (!data.sheets?.some(sheet => sheet.properties?.title === tab)) {
      await this.retry(() => this.api.spreadsheets.batchUpdate({ spreadsheetId: this.sheetId, requestBody: { requests: [{ addSheet: { properties: { title: tab } } }] } }));
    }
    const first = await this.retry(() => this.api.spreadsheets.values.get({ spreadsheetId: this.sheetId, range: `'${tab}'!1:1` }));
    if (!first.data.values?.[0]?.length) await this.retry(() => this.api.spreadsheets.values.update({ spreadsheetId: this.sheetId, range: `'${tab}'!A1`, valueInputOption: 'RAW', requestBody: { values: [[...columns[tab]]] } }));
  }

  async save(tab: Tab, row: Row, index?: number) {
    if (!sharedKey[tab] && !row.churchId) throw new Error('Every write requires churchId');
    const { headers } = await this.read(tab);
    row = Object.fromEntries(Object.entries(row).filter(([name]) => headers.includes(name) || !softColumns.has(name)));
    for (const name of Object.keys(row)) if (!headers.includes(name)) throw new Error(`Missing ${tab}.${name}; run setup:sheets`);
    if (index === undefined) {
      await this.retry(() => this.api.spreadsheets.values.append({ spreadsheetId: this.sheetId, range: `'${tab}'!A:${col(headers.length - 1)}`, valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS', requestBody: { values: [headers.map(name => cell(name, row[name] ?? ''))] } }));
    } else {
      // Only patch named cells: retain admin-managed values, formulas and unknown columns.
      await this.retry(() => this.api.spreadsheets.values.batchUpdate({ spreadsheetId: this.sheetId, requestBody: { valueInputOption: 'RAW', data: Object.entries(row).map(([name, value]) => ({ range: `'${tab}'!${col(headers.indexOf(name))}${index + 2}`, values: [[cell(name, value)]] })) } }));
    }
  }
}
