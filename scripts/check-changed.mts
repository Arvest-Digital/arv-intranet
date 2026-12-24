/**
 * Runs only the checks the current changes can break, instead of the whole suite.
 *
 *   pnpm check:changed                  uncommitted changes (staged, unstaged, untracked) vs HEAD
 *   pnpm check:changed --branch         everything on this branch since it left main, plus uncommitted
 *   pnpm check:changed --base <ref>     changes since <ref>
 *
 *   --full            run every unit test of the affected packages, not only the related ones
 *   --integration     run the integration suites of every touched module, adapter change or not
 *   --no-integration  skip integration tests
 *   --e2e             also run the Playwright suite
 *
 * What runs:
 *   lint         always (`pnpm lint`: Biome over the repo + module graph; under a second)
 *   typecheck    the changed packages and every package that depends on them (turbo `...[base]`)
 *   unit tests   in those packages, only test files that import a changed file (vitest `--changed`)
 *   integration  when a repository adapter, http route, table, migration or the api host changed:
 *                the suites under apps/api/test/integration/<module>/ of the touched modules, or
 *                all of them when shared code changed (packages/db, packages/migrations, apps/api/src)
 *   e2e          only with --e2e; a hint is printed when the web app changed
 */
import { spawnSync } from 'node:child_process';
import { compose } from './compose.mts';

const root = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);

const git = (...a: string[]) =>
  spawnSync('git', ['-c', 'core.quotepath=off', ...a], {
    cwd: root,
    encoding: 'utf8',
  }).stdout.trim();

let base = 'HEAD';
const baseAt = args.indexOf('--base');
if (baseAt !== -1 && args[baseAt + 1]) base = args[baseAt + 1] as string;
else if (flag('--branch')) base = git('merge-base', 'main', 'HEAD');
if (!base) {
  console.error('check:changed: could not resolve the base commit');
  process.exit(2);
}

const changed = [
  ...new Set(
    [git('diff', '--name-only', base), git('ls-files', '--others', '--exclude-standard')]
      .join('\n')
      .split('\n')
      .filter(Boolean),
  ),
];
if (changed.length === 0) {
  console.log(
    `check:changed: nothing changed since ${base === 'HEAD' ? 'HEAD' : base.slice(0, 10)}.`,
  );
  process.exit(0);
}

type Result = { step: string; status: 'pass' | 'fail' | 'skip'; note?: string };
const results: Result[] = [];

function run(step: string, cmd: string, cmdArgs: string[], note?: string) {
  console.log(`\n━━ ${step}: ${cmd} ${cmdArgs.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { cwd: root, stdio: 'inherit' });
  results.push({ step, status: r.status === 0 ? 'pass' : 'fail', note });
  return r.status === 0;
}

const turboFilter = `--filter=...[${base}]`;
const codeChanged = changed.some(
  (f) => /^(apps|modules|packages|e2e)\//.test(f) || f === 'package.json',
);

// lint
run('lint', 'pnpm', ['lint']);

// typecheck + unit tests
if (codeChanged) {
  run('typecheck', 'pnpm', [
    'exec',
    'turbo',
    'run',
    'typecheck',
    turboFilter,
    '--output-logs=errors-only',
  ]);
  const testArgs = flag('--full')
    ? ['--passWithNoTests']
    : ['--changed', base, '--passWithNoTests'];
  run(
    'unit tests',
    'pnpm',
    ['exec', 'turbo', 'run', 'test', turboFilter, '--output-logs=new-only', '--', ...testArgs],
    flag('--full') ? 'whole packages' : 'related test files',
  );
} else {
  results.push({ step: 'typecheck', status: 'skip', note: 'no code changed' });
  results.push({ step: 'unit tests', status: 'skip', note: 'no code changed' });
}

// integration
const shared = changed.some((f) =>
  /^(packages\/(db|migrations)|apps\/api\/(src|wrangler))/.test(f),
);
const integrationModules = new Set<string>();
for (const f of changed) {
  const inModule = /^modules\/([^/]+)\/src\/(.+)$/.exec(f);
  if (
    inModule?.[1] &&
    (flag('--integration') || /^(infrastructure|http)\//.test(inModule[2] ?? ''))
  )
    integrationModules.add(inModule[1]);
  const inSuite = /^apps\/api\/test\/integration\/([^/]+)\//.exec(f);
  if (inSuite?.[1]) integrationModules.add(inSuite[1]);
}
if (flag('--no-integration')) {
  results.push({ step: 'integration', status: 'skip', note: '--no-integration' });
} else if (!shared && integrationModules.size === 0) {
  results.push({
    step: 'integration',
    status: 'skip',
    note: 'no adapter, route, table, migration or host change',
  });
} else {
  // The main checkout's compose file: from a worktree, its own copy would start a second Postgres.
  const db = compose(['up', '-d', '--wait'], 'ignore');
  if (db.status !== 0) {
    results.push({
      step: 'integration',
      status: 'skip',
      note: 'Postgres (docker) is not available — NOT run',
    });
  } else {
    const filters = shared ? [] : [...integrationModules].map((m) => `test/integration/${m}/`);
    run(
      'integration',
      'pnpm',
      [
        '--filter',
        '@arv/api',
        'exec',
        'vitest',
        'run',
        '--config',
        'vitest.integration.config.ts',
        ...filters,
      ],
      shared ? 'all suites (shared code changed)' : [...integrationModules].join(', '),
    );
  }
}

// e2e
const webChanged = changed.some((f) => f.startsWith('apps/web/app/') || f.startsWith('e2e/'));
if (flag('--e2e')) run('e2e', 'pnpm', ['test:e2e']);
else
  results.push({
    step: 'e2e',
    status: 'skip',
    note: webChanged ? 'web changed — run with --e2e before a PR' : 'not requested',
  });

// summary
const mark = { pass: '✓', fail: '✗', skip: '–' } as const;
console.log(
  `\n━━ check:changed — ${changed.length} changed file(s) since ${base === 'HEAD' ? 'HEAD' : base.slice(0, 10)}`,
);
for (const r of results) console.log(`  ${mark[r.status]} ${r.step.padEnd(12)} ${r.note ?? ''}`);
process.exit(results.some((r) => r.status === 'fail') ? 1 : 0);
