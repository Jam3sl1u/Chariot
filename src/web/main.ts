import { Service } from '../service.js';
import { openStore } from '../store.js';
import { storeConfig } from '../config.js';
import { createDemo } from './demo.js';
import { createWebServer, type ServerOptions } from './server.js';
import type { WebOptions } from './api.js';
import { Notifier, type Channels } from '../services/notify.js';
import { Telnyx, smsConfig } from '../services/sms.js';
import { DistanceMatrix, Geocoder } from '../services/geo.js';
import { GoogleCalendar, calendarConfig } from '../services/calendar.js';

/** Builds message delivery from the environment: Telnyx when configured, plus Discord DMs when the bot is attached. */
export function messaging(service: Service, dm?: Channels['dm'], env = process.env) {
  const config = smsConfig(env);
  const telnyx = config ? new Telnyx(config) : undefined;
  const calendar = calendarConfig(env);
  return { telnyx, calendar: calendar ? new GoogleCalendar(calendar) : undefined, geocoder: Geocoder.fromEnv(env), distances: DistanceMatrix.fromEnv(env), notifier: new Notifier(service, { dm, sms: telnyx ? (to, text) => telnyx.send(to, text) : undefined }) };
}

/** Reads the web settings from the environment. Shared by the standalone server and the bot. */
export function webSettings(env = process.env) {
  const minutes = Number(env.WEB_SESSION_MINUTES || 30);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) throw new Error('WEB_SESSION_MINUTES must be a number from 1 to 720.');
  return { port: Number(env.WEB_PORT || env.PORT || 8787), sessionMinutes: minutes, secureCookies: env.WEB_SECURE_COOKIES === 'true', trustProxy: env.WEB_TRUST_PROXY === 'true', adminPhone: env.WEB_ADMIN_PHONE?.trim(), adminPassword: env.WEB_ADMIN_PASSWORD };
}
export async function startWeb(options: WebOptions, env = process.env) {
  const settings = webSettings(env);
  const serverOptions: ServerOptions = { ...options, sessionMinutes: options.sessionMinutes ?? settings.sessionMinutes, secureCookies: settings.secureCookies, trustProxy: settings.trustProxy };
  const { app, server } = createWebServer(serverOptions);
  if (!options.demo && settings.adminPhone && settings.adminPassword) await app.accounts.bootstrap(settings.adminPhone, settings.adminPassword);
  await new Promise<void>(resolve => server.listen(settings.port, resolve));
  console.log(`Chariot web app listening on port ${settings.port}${options.demo ? ' (demo data: nothing is saved, and Discord is simulated)' : `${options.bridge ? '' : ' (Discord not attached: posting and DMs are unavailable)'}${options.notifier?.sms ? '' : ' (SMS not configured)'}`}.`);
  return server;
}

async function main() {
  if (process.argv.includes('--demo')) { await startWeb(await createDemo()); return; }
  const service = new Service(openStore());
  await startWeb({ service, store: storeConfig().kind, ...messaging(service) });
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch(error => { console.error(`Web startup failed: ${error instanceof Error && !('status' in error) && !('code' in error) ? error.message : 'check environment variables, credentials and Sheet headers (npm run setup:sheets).'}`); process.exitCode = 1; });
