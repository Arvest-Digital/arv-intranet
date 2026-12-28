/**
 * `docker compose <args>` against the main checkout's docker-compose.yml, from the main checkout
 * or any git worktree. Compose names the project after the compose file's folder and hashes the
 * absolute path of its bind mounts, so a worktree running its own copy would start a second
 * Postgres on 5432 and fail. Every checkout shares one container; each worktree gets its own
 * databases in it (`pnpm worktree:setup`, docs/worktrees.md).
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const mainCheckout = () =>
  dirname(
    spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      encoding: 'utf8',
    }).stdout.trim(),
  );

export const compose = (args: string[], stdio: 'inherit' | 'ignore' | 'pipe' = 'inherit') =>
  spawnSync('docker', ['compose', '-f', join(mainCheckout(), 'docker-compose.yml'), ...args], {
    stdio,
    encoding: 'utf8',
  });

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exit(compose(process.argv.slice(2)).status ?? 1);
