import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Kept separate from vite.config.ts: tests run in jsdom, not in the Workers runtime.
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) },
  },
  test: {
    environment: 'jsdom',
    include: ['app/**/*.test.{ts,tsx}'],
    // UI tests type character by character; in the parallel `pnpm test` on a CI runner one took
    // 5084 ms against the 5 s default (about 1 s locally). The timeout only catches hangs.
    testTimeout: 15_000,
  },
});
