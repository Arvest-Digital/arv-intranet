/**
 * `pnpm worktree:setup` / `pnpm worktree:drop`, run inside a git worktree (docs/worktrees.md).
 *
 * setup: picks free ports and database names for this worktree, writes them to `.worktree.env`
 * (gitignored; read by apps/web/vite.config.ts, e2e/db.ts, apps/api/vitest.integration.config.ts
 * and drizzle-kit), creates the databases in the shared docker Postgres, installs dependencies and
 * migrates the dev database. Running it again reuses the values already written.
 * drop: drops this worktree's databases and deletes `.worktree.env`.
 *
 * The main checkout has no `.worktree.env` and keeps the defaults: web 5173, e2e 5175, databases
 * `arv` and `arv_test`. The Workers inspector port needs nothing: the vite plugin takes 9229 or
 * the next free one.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { basename, join } from 'node:path';
import { parseEnv } from 'node:util';
import { compose, mainCheckout } from './compose.mts';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const envFile = join(root, '.worktree.env');
const command = process.argv[2] ?? 'setup';

if (root === mainCheckout()) {
  console.error(
    'Run this inside a git worktree; the main checkout keeps the default ports and DBs.',
  );
  process.exit(1);
}
if (command !== 'setup' && command !== 'drop') {
  console.error('Usage: node scripts/worktree-env.mts [setup|drop]');
  process.exit(1);
}

const PG = 'postgres://arv:arv@localhost:5432';
// Folder name for readability plus a hash of the absolute path, so two worktrees whose names
// reduce to the same string (`…-t31` / `…-t32` cut at 30, `fix-login` / `fix_login`, non-latin
// names) never share databases (review 2026-12-24 #1). Longest name: 12 + 30 + 1 + 8 = 51 < 63.
const slug = `${basename(root)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '_')
  .slice(0, 30)}_${createHash('sha256').update(root).digest('hex').slice(0, 8)}`;
// Only names this script can produce; `drop` refuses anything else (never `arv` / `arv_test`).
const ownDb = /^arv(_test)?_wt_[a-z0-9_]+$/;
const dbName = (url: string | undefined) => url?.slice(url.lastIndexOf('/') + 1);

const psql = (sql: string) => {
  const r = compose(
    ['exec', '-T', 'postgres', 'psql', '-U', 'arv', '-d', 'postgres', '-tAc', sql],
    'pipe',
  );
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
};
const dbExists = (name: string) =>
  psql(`SELECT 1 FROM pg_database WHERE datname = '${name}'`).out === '1';

const readEnv = (file: string) =>
  existsSync(file) ? (parseEnv(readFileSync(file, 'utf8')) as Record<string, string>) : {};
const current = readEnv(envFile);

if (command === 'drop') {
  // The names setup wrote down, not recomputed: a recomputed name could be another worktree's.
  if (!existsSync(envFile)) {
    console.log('no .worktree.env: nothing to drop');
    process.exit(0);
  }
  for (const db of [dbName(current.DATABASE_URL), dbName(current.TEST_DATABASE_URL)]) {
    if (!db || !ownDb.test(db)) {
      console.log(`skipped ${db ?? '(missing)'}: not a worktree database`);
      continue;
    }
    const r = psql(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
    console.log(r.ok ? `dropped ${db}` : `could not drop ${db}: ${r.err}`);
  }
  rmSync(envFile, { force: true });
  console.log('removed .worktree.env');
  process.exit(0);
}

// --- setup ---

// Running setup again keeps the names already written (a file from before the path hash too).
const writtenDev = dbName(current.DATABASE_URL);
const writtenTest = dbName(current.TEST_DATABASE_URL);
const devDb = writtenDev && ownDb.test(writtenDev) ? writtenDev : `arv_wt_${slug}`;
const testDb = writtenTest && ownDb.test(writtenTest) ? writtenTest : `arv_test_wt_${slug}`;

const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => server.close(() => resolve(true)))
      .listen(port);
  });

// Ports other worktrees have written down, listening or not.
const claimed = new Set(
  spawnSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' })
    .stdout.split('\n')
    .filter((line) => line.startsWith('worktree ') && line.slice(9) !== root)
    .flatMap((line) => {
      const env = readEnv(join(line.slice(9), '.worktree.env'));
      return [env.ARV_DEV_PORT, env.ARV_E2E_PORT].map(Number);
    }),
);

// Slot 10..99 from the folder name, then the next one whose ports are free and unclaimed:
// web 52xx, e2e 53xx, away from the defaults 5173 and 5175.
const pickPorts = async () => {
  let hash = 0;
  for (const c of slug) hash = (hash * 31 + c.charCodeAt(0)) % 90;
  for (let i = 0; i < 90; i++) {
    const slot = 10 + ((hash + i) % 90);
    const ports = { dev: 5200 + slot, e2e: 5300 + slot };
    const all = Object.values(ports);
    if (all.some((p) => claimed.has(p))) continue;
    if ((await Promise.all(all.map(portFree))).every(Boolean)) return ports;
  }
  throw new Error('no free port slot in 5210-5299');
};

const ports = current.ARV_DEV_PORT
  ? { dev: Number(current.ARV_DEV_PORT), e2e: Number(current.ARV_E2E_PORT) }
  : await pickPorts();

writeFileSync(
  envFile,
  `# Written by \`pnpm worktree:setup\` for this worktree (docs/worktrees.md). Not committed.
# Process env wins over these values; delete the file to get the main checkout's defaults.
ARV_DEV_PORT=${ports.dev}
ARV_E2E_PORT=${ports.e2e}
DATABASE_URL=${PG}/${devDb}
TEST_DATABASE_URL=${PG}/${testDb}
`,
);
console.log(`.worktree.env: web :${ports.dev}, e2e :${ports.e2e}, ${devDb}, ${testDb}`);

if (compose(['up', '-d', '--wait'], 'ignore').status !== 0) {
  console.error('Postgres (docker) is not available: start Docker and run this again.');
  process.exit(1);
}

if (dbExists(devDb)) console.log(`${devDb}: exists`);
else if (psql(`CREATE DATABASE "${devDb}" TEMPLATE arv`).ok)
  console.log(`${devDb}: copied from arv`);
// A template copy needs nobody connected to `arv` (e.g. no dev server in the main checkout).
else if (psql(`CREATE DATABASE "${devDb}"`).ok)
  console.log(`${devDb}: created empty (arv is in use, so it was not copied)`);
else throw new Error(`could not create ${devDb}`);

if (dbExists(testDb)) console.log(`${testDb}: exists`);
else if (psql(`CREATE DATABASE "${testDb}"`).ok)
  console.log(`${testDb}: created (integration and e2e runs migrate it)`);
else throw new Error(`could not create ${testDb}`);

const run = (cmd: string, args: string[], env: Record<string, string> = {}) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};
run('pnpm', ['install', '--frozen-lockfile']);
// Explicit, so a DATABASE_URL exported in the shell (e.g. Neon) is never migrated from here.
run('pnpm', ['db:migrate'], { DATABASE_URL: `${PG}/${devDb}` });
console.log(`\nready: pnpm dev -> http://localhost:${ports.dev}`);
