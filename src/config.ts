export function sheetConfig(env = process.env) {
  for (const key of ['GOOGLE_SHEET_ID', 'GOOGLE_SERVICE_ACCOUNT_KEY_PATH']) {
    if (!env[key]?.trim()) throw new Error(`Missing environment variable: ${key}`);
  }
  return { sheetId: env.GOOGLE_SHEET_ID!, keyPath: env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH! };
}

/** Where the data lives. The Sheet stays the default until `DATA_STORE=postgres` is set on purpose. */
export function storeConfig(env = process.env): { kind: 'sheets'; sheetId: string; keyPath: string } | { kind: 'postgres'; url: string } {
  const kind = (env.DATA_STORE ?? 'sheets').trim().toLowerCase();
  if (kind === 'postgres') {
    if (!env.DATABASE_URL?.trim()) throw new Error('Missing environment variable: DATABASE_URL');
    return { kind, url: env.DATABASE_URL };
  }
  if (kind !== 'sheets') throw new Error('DATA_STORE must be "sheets" or "postgres".');
  return { kind, ...sheetConfig(env) };
}

export function config(env = process.env) {
  if (!env.DISCORD_BOT_TOKEN?.trim()) throw new Error('Missing environment variable: DISCORD_BOT_TOKEN');
  return { ...sheetConfig(env), token: env.DISCORD_BOT_TOKEN };
}
