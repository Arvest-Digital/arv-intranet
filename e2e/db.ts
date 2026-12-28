import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { connectDb } from '@arv/db/testing';

// A git worktree's own e2e port and test database, written by `pnpm worktree:setup`
// (docs/worktrees.md). Absent in the main checkout: port 5175 and `arv_test`.
const worktreeEnvFile = fileURLToPath(new URL('../.worktree.env', import.meta.url));
const worktree = existsSync(worktreeEnvFile) ? parseEnv(readFileSync(worktreeEnvFile, 'utf8')) : {};

export const E2E_PORT = Number(process.env.ARV_E2E_PORT ?? worktree.ARV_E2E_PORT ?? 5175);

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  worktree.TEST_DATABASE_URL ??
  'postgres://arv:arv@localhost:5432/arv_test';

export type TestDb = Awaited<ReturnType<typeof connectDb>>['db'];

/** Runs `fn` on a fresh connection to the e2e database and closes it afterwards. */
export async function withDb<T>(fn: (db: TestDb) => Promise<T>): Promise<T> {
  const { db, close } = await connectDb(TEST_DATABASE_URL);
  try {
    return await fn(db);
  } finally {
    await close();
  }
}
