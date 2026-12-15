import { openStore } from './store.js';
import { storeConfig } from './config.js';
import { Service } from './service.js';
import { Bot, createClient } from './bot.js';

async function main() {
  const token = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!token) throw new Error('Missing environment variable: DISCORD_BOT_TOKEN');
  const service = new Service(openStore());
  const bot = new Bot(createClient(), service);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => bot.stop());
  await bot.start(token);
  // Message delivery works with or without the web app: scheduled jobs use it too.
  const { startWeb, messaging } = await import('./web/main.js');
  const channels = messaging(service, (id, content) => bot.notify(id, content));
  bot.notifier = channels.notifier;
  if (channels.calendar) { const { syncCalendars } = await import('./services/calendar.js'); const calendar = channels.calendar; bot.afterPublish = churchId => syncCalendars(service, churchId, calendar); }
  // The web app is opt-in. Sharing this process means it shares the bot's single-writer queue and can post through the bot.
  if (process.env.WEB_PORT?.trim()) await startWeb({ service, store: storeConfig().kind, bridge: { command: command => bot.runCommand(command) }, ...channels });
}
main().catch(() => { console.error('Bot startup failed. Check environment variables, credentials, Sheet headers (or the database) and Discord permissions.'); process.exitCode = 1; });
