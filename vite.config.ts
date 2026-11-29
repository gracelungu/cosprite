/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const PORT = Number((process.env.COSPRITE_PORT ?? process.env.STUDIO_PORT) || 4777);

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': `http://localhost:${PORT}`,
      '/ws': { target: `ws://localhost:${PORT}`, ws: true },
      '/pty': { target: `ws://localhost:${PORT}`, ws: true },
    },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 2000 },
  test: { include: ['tests/**/*.test.{js,ts}'], testTimeout: 15000 },
});
