import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { WebApp, type WebOptions } from './api.js';

const COOKIE = 'chariot_session';
const MAX_BODY = 100_000;
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
/** The route map's background tiles (web/src/map.tsx). The one outside host pages may load anything from. */
const MAP_TILES = 'https://tile.openstreetmap.org';
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${MAP_TILES}; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
};
export interface ServerOptions extends WebOptions {
  /** Folder holding the built frontend (`npm run web:build`). */
  staticDir?: string;
  /** Mark the session cookie Secure. Turn on whenever the site is served over HTTPS. */
  secureCookies?: boolean;
  /** Read the caller's address from X-Forwarded-For (only behind a proxy you control). */
  trustProxy?: boolean;
}

const header = (req: IncomingMessage, name: string) => { const value = req.headers[name]; return Array.isArray(value) ? value[0] : value; };
function readRaw(req: IncomingMessage) {
  return new Promise<string>((resolveBody, reject) => {
    let size = 0; const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => { size += chunk.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else chunks.push(chunk); });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function readBody(req: IncomingMessage): Promise<unknown> {
  const raw = await readRaw(req);
  return raw ? JSON.parse(raw) : undefined;
}

/** The web app as a plain Node HTTP server: JSON under /api, the built frontend for everything else. */
export function createWebServer(options: ServerOptions) {
  const app = new WebApp(options);
  const root = resolve(options.staticDir ?? 'web/dist');
  const json = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      if (url.pathname === '/health') return json(res, 200, { ok: true });
      if (url.pathname === '/api/webhooks/telnyx' && method === 'POST') {
        // The signature covers the exact bytes, so this route reads the body unparsed.
        let raw: string;
        try { raw = await readRaw(req); } catch { return json(res, 400, { error: 'That request could not be read.' }); }
        const result = await app.telnyxWebhook(raw, header(req, 'telnyx-signature-ed25519'), header(req, 'telnyx-timestamp'));
        return json(res, result.status, result.body);
      }
      if (url.pathname.startsWith('/api/')) {
        let body: unknown;
        if (method !== 'GET') {
          if (!(req.headers['content-type'] ?? '').startsWith('application/json')) return json(res, 415, { error: 'Send JSON.' });
          try { body = await readBody(req); } catch { return json(res, 400, { error: 'That request could not be read.' }); }
        }
        const token = (req.headers.cookie ?? '').split(';').map(part => part.trim().split('=')).find(([name]) => name === COOKIE)?.[1];
        const forwarded = options.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() : '';
        const result = await app.handle({ method, path: url.pathname, query: url.searchParams, body, token, ip: forwarded || req.socket.remoteAddress || 'unknown', headers: { 'x-chariot': String(req.headers['x-chariot'] ?? ''), 'x-chariot-csrf': String(req.headers['x-chariot-csrf'] ?? '') } });
        const flags = `Path=/; HttpOnly; SameSite=Lax${options.secureCookies ? '; Secure' : ''}`;
        const cookie = result.session === null ? `${COOKIE}=; Max-Age=0; ${flags}` : result.session ? `${COOKIE}=${result.session.token}; ${flags}` : '';
        if (result.redirect) { res.writeHead(302, { ...HEADERS, Location: result.redirect, 'Cache-Control': 'no-store' }); return res.end(); }
        return json(res, result.status, result.body, cookie ? { 'Set-Cookie': cookie } : {});
      }
      if (method !== 'GET' && method !== 'HEAD') return json(res, 405, { error: 'Method not allowed.' });
      // Hashed build assets are served as files; every other path is a page of the single-page app.
      const wanted = normalize(join(root, decodeURIComponent(url.pathname)));
      const isAsset = wanted.startsWith(root) && !!extname(wanted);
      try {
        const file = await readFile(isAsset ? wanted : join(root, 'index.html'));
        res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[isAsset ? extname(wanted) : '.html'] ?? 'application/octet-stream', 'Cache-Control': isAsset && url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
        res.end(method === 'HEAD' ? undefined : file);
      } catch {
        res.writeHead(isAsset ? 404 : 503, { ...HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(isAsset ? 'Not found' : 'The Chariot web app has not been built yet. Run: npm run web:build');
      }
    } catch { if (!res.headersSent) json(res, 400, { error: 'Bad request.' }); else res.end(); }
  });
  return { app, server };
}
