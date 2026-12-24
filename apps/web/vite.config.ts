import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { cloudflare } from '@cloudflare/vite-plugin';
import { reactRouter } from '@react-router/dev/vite';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// A git worktree's own port and dev database, written by `pnpm worktree:setup`
// (docs/worktrees.md). Absent in the main checkout: 5173 and the `arv` DB of wrangler.jsonc.
const worktreeEnvFile = fileURLToPath(new URL('../../.worktree.env', import.meta.url));
const worktree = existsSync(worktreeEnvFile) ? parseEnv(readFileSync(worktreeEnvFile, 'utf8')) : {};
// The Workers inspector port is left to the plugin: 9229, or the next free one when taken, so a
// worktree's dev server and its e2e server can run side by side.
const port = Number(process.env.ARV_DEV_PORT ?? worktree.ARV_DEV_PORT) || undefined;
// Only the worktree's own DB, never a DATABASE_URL from the shell. An explicit value (e2e) wins.
if (worktree.DATABASE_URL)
  process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??= worktree.DATABASE_URL;

export default defineConfig({
  // A set port is strict: two checkouts never drift onto each other's port.
  server: port ? { port, strictPort: true } : {},
  resolve: {
    alias: { '~': fileURLToPath(new URL('./app', import.meta.url)) },
  },
  // Scan every app module for dependencies at dev-server start. Otherwise a dependency first met
  // on a later page (e.g. a `@base-ui/react/*` subpath) is optimized mid-session and Vite reloads
  // the page, which drops an open dialog or a navigation (seen in e2e on a cold cache in CI).
  optimizeDeps: { entries: ['app/**/*.tsx', '!app/**/*.test.tsx'] },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      // Runs apps/api alongside web in dev so the API service binding works locally.
      auxiliaryWorkers: [{ configPath: '../api/wrangler.jsonc' }],
    }),
    tailwindcss(),
    reactRouter(),
  ],
});
