import { storeConfig } from './config.js';
import { Postgres } from './postgres.js';
import { Sheets, type Storage } from './sheets.js';

/** Opens the configured data store. Everything else talks to the `Storage` interface and cannot tell which it got. */
export function openStore(env = process.env): Storage {
  const config = storeConfig(env);
  return config.kind === 'postgres' ? Postgres.connect(config.url) : Sheets.connect(config.sheetId, config.keyPath);
}
