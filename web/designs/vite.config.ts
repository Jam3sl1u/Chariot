import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The redesign explorations. Separate from ../vite.config.ts so none of this reaches the real build.
export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  resolve: { dedupe: ['react', 'react-dom', 'three'] },
  // Found up front: discovering one mid-session would reload the page.
  optimizeDeps: { include: ['three', '@react-three/fiber', '@react-three/drei', '@react-three/postprocessing', 'motion/react', 'gsap', '@gsap/react', 'matter-js'] },
  server: { port: Number(process.env.DESIGNS_PORT || 5180), strictPort: true, proxy: { '/api': `http://127.0.0.1:${process.env.DESIGNS_API_PORT || 8791}` } },
});
