import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// A git worktree's own test database, written by `pnpm worktree:setup` (docs/worktrees.md), so
// two checkouts never truncate each other's data. Absent in the main checkout: `arv_test`.
const worktreeEnvFile = join(dirname(fileURLToPath(import.meta.url)), '../../.worktree.env');
const worktree = existsSync(worktreeEnvFile) ? parseEnv(readFileSync(worktreeEnvFile, 'utf8')) : {};

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  worktree.TEST_DATABASE_URL ??
  'postgres://arv:arv@localhost:5432/arv_test';
// test/global-setup.ts migrates the database it reads from here, in this same process.
process.env.TEST_DATABASE_URL = TEST_DATABASE_URL;

// Integration tests run inside workerd against the real Worker and a real Postgres (arv_test).
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        hyperdrives: { HYPERDRIVE: TEST_DATABASE_URL },
        // Identity config as the host reads it (secrets would come from .dev.vars otherwise).
        bindings: {
          GOOGLE_CLIENT_ID: 'host-test-client.apps.example.test',
          GOOGLE_CLIENT_SECRET: 'host-test-secret',
          COMPANY_EMAIL_DOMAIN: 'example.test',
          FIRST_ADMIN_EMAIL: 'first-admin@example.test',
          SIGN_IN_RETURN_URL: 'https://intranet.example.test/sign-in/return',
          // wrangler.jsonc turns it on for the demo; tests keep the strict `hd` check (AC-02).
          ALLOW_UNMANAGED_GOOGLE_ACCOUNTS: 'false',
        },
      },
    }),
  ],
  test: {
    include: ['test/integration/**/*.test.ts'],
    globalSetup: ['./test/global-setup.ts'],
    // Files share one database; run them one at a time.
    fileParallelism: false,
  },
});
