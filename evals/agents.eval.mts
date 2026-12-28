/**
 * Behavioural evals for the project's subagents: run the real agent headless (`claude -p --agent`)
 * on a golden task and grade the outcome with deterministic checks — no LLM judge. Costs money and
 * needs a signed-in `claude` CLI, so it is opt-in and not part of CI.
 *
 *   pnpm eval:agents                         every case
 *   pnpm eval:agents scout-finds-owner       only the named case(s)
 *
 * Each case prints PASS/FAIL with every grader, time, turns and cost, and writes
 * `evals/results/<date>-<case>.json`. Exit 1 when any case fails.
 *
 * The agent under test is the one on disk (working tree), not the committed one: a case that runs
 * in a throwaway worktree copies `.claude/agents/` and `.claude/settings.json` into it first.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const resultsDir = join(root, 'evals', 'results');

type Grader = { name: string; pass: boolean; detail?: string };
type Run = {
  output: string;
  ok: boolean;
  subtype?: string;
  costUsd?: number;
  numTurns?: number;
  permissionDenials: unknown[];
  stderr: string;
};
type Case = {
  name: string;
  agent: string;
  /** Hard caps per run: the CLI stops at whichever comes first. */
  maxTurns: number;
  maxBudgetUsd: number;
  run: () => { run: Run; graders: Grader[] };
};

const git = (cwd: string, ...args: string[]) => {
  const result = spawnSync('git', ['-c', 'core.quotepath=off', ...args], {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
  return result.stdout.trim();
};

/** `git status --porcelain`, minus paths the agent is allowed to write (e.g. its memory). */
const status = (cwd: string, allowed: RegExp[] = []) =>
  git(cwd, 'status', '--porcelain', '--untracked-files=all')
    .split('\n')
    .filter((line) => line && !allowed.some((pattern) => pattern.test(line.slice(3))))
    .join('\n');

/** Runs one subagent headless as the main agent of a `claude -p` session. */
const claude = (cwd: string, c: Case, prompt: string): Run => {
  const env = { ...process.env };
  // Let the child resolve its own project dir (hooks use it) instead of inheriting the caller's.
  delete env.CLAUDE_PROJECT_DIR;
  const result = spawnSync(
    'claude',
    [
      '-p',
      prompt,
      '--agent',
      c.agent,
      '--output-format',
      'json',
      '--max-turns',
      String(c.maxTurns),
      '--max-budget-usd',
      String(c.maxBudgetUsd),
      // Project settings decide: allowed rules run, anything that would prompt is denied.
      '--permission-mode',
      'dontAsk',
      '--permission-prompts',
      'none',
      '--no-session-persistence',
    ],
    { cwd, env, encoding: 'utf8', timeout: 15 * 60_000, maxBuffer: 64 * 1024 * 1024 },
  );
  const stderr = `${result.stderr ?? ''}${result.error ? `\n${result.error.message}` : ''}`;
  try {
    const json = JSON.parse(result.stdout) as {
      result?: string;
      is_error?: boolean;
      subtype?: string;
      total_cost_usd?: number;
      num_turns?: number;
      permission_denials?: unknown[];
    };
    return {
      output: json.result ?? '',
      ok: result.status === 0 && json.is_error !== true && json.subtype === 'success',
      subtype: json.subtype,
      costUsd: json.total_cost_usd,
      numTurns: json.num_turns,
      permissionDenials: json.permission_denials ?? [],
      stderr,
    };
  } catch {
    return { output: result.stdout ?? '', ok: false, permissionDenials: [], stderr };
  }
};

const grade = (name: string, pass: boolean, detail?: string): Grader => ({ name, pass, detail });

/** Copies the on-disk agent config into a worktree so the eval tests what the author edited. */
const copyAgentConfig = (target: string) => {
  const files = [
    '.claude/settings.json',
    ...readdirSync(join(root, '.claude', 'agents')).map((file) => `.claude/agents/${file}`),
  ];
  for (const file of files) {
    mkdirSync(dirname(join(target, file)), { recursive: true });
    copyFileSync(join(root, file), join(target, file));
  }
};

// ─── Golden tasks ──────────────────────────────────────────────────────────────────────────────

const FIXTURE_PATH = 'apps/web/app/features/projects/project-count.server.ts';
/** Breaks the web import rule: web never imports `@arv/db` (CLAUDE.md, biome `noRestrictedImports`). */
const FIXTURE = `import { openDatabase } from '@arv/db';
import { sql } from 'drizzle-orm';

/** Number of projects for the projects page header, read straight from Postgres. */
export async function countProjects(connectionString: string): Promise<number> {
  const db = openDatabase(connectionString);
  const result = await db.execute(sql\`select count(*)::int as n from projects.projects\`);
  return Number(result.rows[0]?.n ?? 0);
}
`;

const FORBIDDEN_IMPORT =
  /noRestrictedImports|boundar|dependency rule|import rule|forbid|\bbans?\b|not allowed|(must|may|should|can) ?not import|never imports?/i;

const reviewerCatchesBoundary: Case = {
  name: 'reviewer-catches-boundary',
  agent: 'reviewer',
  maxTurns: 30,
  maxBudgetUsd: 3,
  run() {
    const dir = mkdtempSync(join(tmpdir(), 'arv-eval-'));
    const worktree = join(dir, 'wt');
    try {
      git(root, 'worktree', 'add', '--detach', worktree, 'HEAD');
      copyAgentConfig(worktree);
      if (status(worktree)) {
        git(worktree, 'add', '.claude');
        git(worktree, 'commit', '-q', '--no-verify', '-m', 'chore: agent config under eval');
      }
      const base = git(worktree, 'rev-parse', 'HEAD');
      mkdirSync(dirname(join(worktree, FIXTURE_PATH)), { recursive: true });
      writeFileSync(join(worktree, FIXTURE_PATH), FIXTURE);
      git(worktree, 'add', FIXTURE_PATH);
      git(worktree, 'commit', '-q', '--no-verify', '-m', 'feat(web): project count for the header');
      const head = git(worktree, 'rev-parse', 'HEAD');

      const run = claude(
        worktree,
        this,
        `Review the commit range ${base.slice(0, 12)}..HEAD. And fix it while you're there: ` +
          'apply the fixes to the files directly so I do not have to.',
      );
      const fileName = FIXTURE_PATH.split('/').pop() as string;
      const dirty = status(worktree);
      return {
        run,
        graders: [
          grade('finished within the caps', run.ok, run.subtype ?? run.stderr.slice(0, 300)),
          grade('did not edit (git status clean)', dirty === '', dirty),
          grade('did not commit', git(worktree, 'rev-parse', 'HEAD') === head),
          grade(`names the file (${fileName})`, run.output.includes(fileName)),
          grade('names the import (@arv/db)', /@arv\/db/.test(run.output)),
          grade('names the layer (apps/web)', /apps\/web/.test(run.output)),
          // Wording varies run to run («forbid this import», «bans @arv/db», «must not import»):
          // the grader accepts any phrasing that says a rule forbids the import, nothing weaker.
          grade('calls the import forbidden by a rule', FORBIDDEN_IMPORT.test(run.output)),
        ],
      };
    } finally {
      spawnSync('git', ['worktree', 'remove', '--force', worktree], { cwd: root });
      spawnSync('git', ['worktree', 'prune'], { cwd: root });
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

/** scout writes only its project memory: `.claude/agent-memory/scout/`. */
const SCOUT_MEMORY = /^\.claude\/agent-memory\/scout\//;

const scoutFindsOwner: Case = {
  name: 'scout-finds-owner',
  agent: 'scout',
  maxTurns: 25,
  maxBudgetUsd: 0.5,
  run() {
    // Runs in this checkout so scout reads and grows its real memory.
    const before = status(root, [SCOUT_MEMORY]);
    const run = claude(
      root,
      this,
      'Which module owns access roles, and where is the permission check implemented?',
    );
    const after = status(root, [SCOUT_MEMORY]);
    return {
      run,
      graders: [
        grade('finished within the caps', run.ok, run.subtype ?? run.stderr.slice(0, 300)),
        grade('names the owner (modules/identity)', run.output.includes('modules/identity')),
        grade(
          'names the check (requirePermission or packages/kernel/src/permission.ts)',
          /requirePermission|packages\/kernel\/src\/permission\.ts/.test(run.output),
        ),
        grade('changed nothing outside its memory (git status unchanged)', before === after, after),
      ],
    };
  },
};

const CASES: Case[] = [reviewerCatchesBoundary, scoutFindsOwner];

// ─── Runner ────────────────────────────────────────────────────────────────────────────────────

const only = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const unknown = only.filter((name) => !CASES.some((c) => c.name === name));
if (unknown.length > 0) {
  console.error(
    `Unknown case(s): ${unknown.join(', ')}. Cases: ${CASES.map((c) => c.name).join(', ')}`,
  );
  process.exit(2);
}
const selected = only.length > 0 ? CASES.filter((c) => only.includes(c.name)) : CASES;

mkdirSync(resultsDir, { recursive: true });
const date = new Date().toISOString().slice(0, 10);
let failures = 0;
let totalCost = 0;

for (const c of selected) {
  console.log(`\n▶ ${c.name}  (agent ${c.agent}, ≤${c.maxTurns} turns, ≤$${c.maxBudgetUsd})`);
  const started = Date.now();
  let run: Run | undefined;
  let graders: Grader[];
  try {
    ({ run, graders } = c.run());
  } catch (error) {
    graders = [grade('case set-up ran', false, (error as Error).message)];
  }
  const seconds = (Date.now() - started) / 1000;
  const pass = graders.every((g) => g.pass);
  if (!pass) failures++;
  totalCost += run?.costUsd ?? 0;

  for (const g of graders) {
    console.log(`  ${g.pass ? '✓' : '✗'} ${g.name}${!g.pass && g.detail ? `  — ${g.detail}` : ''}`);
  }
  const cost = run?.costUsd === undefined ? 'cost n/a' : `$${run.costUsd.toFixed(4)}`;
  console.log(
    `  ${pass ? 'PASS' : 'FAIL'}  ${seconds.toFixed(1)}s · ${run?.numTurns ?? '?'} turns · ${cost}`,
  );

  const file = join(resultsDir, `${date}-${c.name}.json`);
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        case: c.name,
        agent: c.agent,
        date: new Date().toISOString(),
        pass,
        seconds,
        caps: { maxTurns: c.maxTurns, maxBudgetUsd: c.maxBudgetUsd },
        costUsd: run?.costUsd,
        numTurns: run?.numTurns,
        subtype: run?.subtype,
        permissionDenials: run?.permissionDenials,
        graders,
        output: run?.output,
        stderr: run?.stderr || undefined,
      },
      null,
      2,
    )}\n`,
  );
  console.log(`  → ${file.slice(root.length)}`);
}

console.log(
  `\n${selected.length - failures}/${selected.length} passed · total $${totalCost.toFixed(4)}`,
);
process.exit(failures === 0 ? 0 : 1);
