// `npm run web:designs`: the redesigns on in-memory demo data. Nothing here reads .env, the Sheet or Discord.
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createDemo } from '../../src/web/demo.js';
import { createWebServer } from '../../src/web/server.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const { server } = createWebServer(await createDemo());
await new Promise<void>(resolve => server.listen(Number(process.env.DESIGNS_API_PORT || 8791), '127.0.0.1', resolve));
const vite = await createServer({ root: here, configFile: `${here}vite.config.ts` });
await vite.listen();
console.log(`Redesigns: http://localhost:${vite.config.server.port} (demo data, nothing is saved)`);
