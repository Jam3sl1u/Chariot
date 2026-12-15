import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run web:dev` serves the pages with hot reload and forwards API calls to the server on 8787.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } },
});
