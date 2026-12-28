// Tests for check-boundaries.mjs: feeds it hook payloads as Claude Code would and checks the exit
// code and stderr. Runs with `pnpm test:hooks` (node:test, no dependencies); needs `pnpm install`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const hook = join(here, 'check-boundaries.mjs');

const run = (payload) => {
  const input = typeof payload === 'string' ? payload : JSON.stringify({ cwd: root, ...payload });
  const { status, stderr } = spawnSync(process.execPath, [hook], { input, encoding: 'utf8' });
  return { status, stderr };
};

const write = (rel, content) => ({
  tool_name: 'Write',
  tool_input: { file_path: join(root, rel), content },
});

test('Write of a web file importing @arv/db is blocked', () => {
  const { status, stderr } = run(
    write(
      'apps/web/app/features/x.ts',
      "import { Database } from '@arv/db';\nexport const db = Database;\n",
    ),
  );
  assert.equal(status, 2);
  assert.match(stderr, /apps\/web\/app\/features\/x\.ts/);
  assert.match(stderr, /'@arv\/db'/);
  assert.match(stderr, /Web uses @arv\/contracts/);
  assert.match(stderr, /Instead: web uses `@arv\/contracts\/\*`/);
});

test('Edit adding an @arv/db import to a real web file is blocked', () => {
  const rel = 'apps/web/app/features/identity/gate.ts';
  const first = readFileSync(join(root, rel), 'utf8').split('\n')[0];
  const { status, stderr } = run({
    tool_name: 'Edit',
    tool_input: {
      file_path: join(root, rel),
      old_string: first,
      new_string: `import { Database } from '@arv/db';\n${first}`,
    },
  });
  assert.equal(status, 2);
  assert.match(stderr, /'@arv\/db'/);
});

test('MultiEdit applies its edits in order', () => {
  const rel = 'apps/web/app/features/identity/gate.ts';
  const first = readFileSync(join(root, rel), 'utf8').split('\n')[0];
  const { status } = run({
    tool_name: 'MultiEdit',
    tool_input: {
      file_path: join(root, rel),
      edits: [
        { old_string: first, new_string: `// marker\n${first}` },
        { old_string: '// marker', new_string: "import { Database } from '@arv/db';" },
      ],
    },
  });
  assert.equal(status, 2);
});

test('a domain file importing drizzle-orm is blocked', () => {
  const { status, stderr } = run(
    write(
      'modules/scheduling/src/domain/x.ts',
      "import { eq } from 'drizzle-orm';\nexport const f = eq;\n",
    ),
  );
  assert.equal(status, 2);
  assert.match(stderr, /'drizzle-orm'/);
  assert.match(stderr, /domain imports only effect and @arv\/kernel/);
});

test('a normal edit passes silently', () => {
  const rel = 'apps/web/app/features/identity/gate.ts';
  const first = readFileSync(join(root, rel), 'utf8').split('\n')[0];
  const { status, stderr } = run({
    tool_name: 'Edit',
    tool_input: { file_path: join(root, rel), old_string: first, new_string: `${first}\n` },
  });
  assert.equal(status, 0);
  assert.equal(stderr, '');
});

test('an allowed import passes', () => {
  const { status } = run(
    write(
      'modules/scheduling/src/domain/x.ts',
      "import { Effect } from 'effect';\nexport const f = Effect.void;\n",
    ),
  );
  assert.equal(status, 0);
});

test('a markdown file passes', () => {
  const { status } = run(write('docs/x.md', "import { Database } from '@arv/db';\n"));
  assert.equal(status, 0);
});

test('an Edit whose old_string is missing passes (the tool fails on its own)', () => {
  const { status } = run({
    tool_name: 'Edit',
    tool_input: {
      file_path: join(root, 'apps/web/app/features/identity/gate.ts'),
      old_string: 'no such text in the file',
      new_string: "import { Database } from '@arv/db';",
    },
  });
  assert.equal(status, 0);
});

test('malformed stdin passes', () => {
  assert.equal(run('not json').status, 0);
  assert.equal(run('').status, 0);
});
