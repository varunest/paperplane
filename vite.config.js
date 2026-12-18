import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  server: { port: 5173, open: false },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    // two pages: the game, and the private stats page (served at /stats)
    rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), stats: resolve(import.meta.dirname, 'stats.html') } },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // the world-streaming tests build many city tiles; slower CI runners need more than the 5 s default
    testTimeout: 30000,
  },
});
