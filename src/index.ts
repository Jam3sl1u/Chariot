import { config } from './config.js';
import { Sheets } from './sheets.js';
import { Service } from './service.js';
import { Bot, createClient } from './bot.js';

async function main() {
  const env = config();
  const sheets = Sheets.connect(env.sheetId, env.keyPath);
  const service = new Service(sheets);
  const bot = new Bot(createClient(), service);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => bot.stop());
  await bot.start(env.token);
  // The web app is opt-in. Sharing this process means it shares the bot's single-writer queue and can post through the bot.
  if (process.env.WEB_PORT?.trim()) {
    const { startWeb } = await import('./web/main.js');
    await startWeb({ service, bridge: { dm: (id, content) => bot.notify(id, content), command: command => bot.runCommand(command) } });
  }
}
main().catch(() => { console.error('Bot startup failed. Check environment variables, credentials, Sheet headers and Discord permissions.'); process.exitCode = 1; });
