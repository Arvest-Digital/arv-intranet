/**
 * Config lint for the project's Claude Code subagents (`.claude/agents/*.md`) and the wiring
 * around them in `.claude/settings.json`. No model, no network; runs in well under a second.
 *
 *   pnpm eval:lint
 *
 * Prints one named check per line (✓ / ✗) and exits 1 when any check fails. The expected
 * contract is the two tables below: change them together with the agent or settings they assert,
 * never to make a red run green.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Tools that write files. A read-only agent must not have any of them. */
const WRITE_TOOLS = ['Edit', 'Write', 'NotebookEdit'];

type AgentContract = {
  /** Why this agent is constrained the way it is — printed nowhere, read by humans. */
  why: string;
  /** `tools` must be set (an absent list inherits every tool) and contain none of these. */
  toolsExclude?: string[];
  /** `disallowedTools` must list every one of these. */
  disallowedInclude?: string[];
  /** `model` must be one of these aliases. */
  modelIn?: string[];
  /** Exact frontmatter values. */
  equals?: Record<string, string>;
  /** Text the prompt body must contain. */
  bodyIncludes?: string[];
};

// ─── Expected contract ─────────────────────────────────────────────────────────────────────────
//
// agent        | asserted
// -------------|---------------------------------------------------------------------------------
// (every)      | file is listed below · `name` = file name · non-empty `description`
// reviewer     | `tools` set, no Edit/Write/NotebookEdit · `disallowedTools` ⊇ Edit, Write,
//              | NotebookEdit · `model: opus`
// scout        | `tools` set, no Edit/Write/NotebookEdit · `memory: project` · `model: haiku`
// implementer  | `isolation: worktree` · body runs `pnpm worktree:setup`
// settings     | PreToolUse hook on Bash runs `.claude/hooks/guard-commit.mjs` (file exists) ·
//              | deny `Bash(git push*)` · ask `Bash(gh pr merge *)`
const AGENTS: Record<string, AgentContract> = {
  reviewer: {
    why: 'reviews a range and reports; the caller fixes. Needs the strongest model.',
    toolsExclude: WRITE_TOOLS,
    disallowedInclude: WRITE_TOOLS,
    modelIn: ['opus'],
  },
  scout: {
    why: 'only locates code, many times a session: read-only, cheap, learns paths across runs.',
    toolsExclude: WRITE_TOOLS,
    modelIn: ['haiku'],
    equals: { memory: 'project' },
  },
  implementer: {
    why: 'writes code in parallel with other tasks: own worktree, own ports and databases.',
    equals: { isolation: 'worktree' },
    bodyIncludes: ['pnpm worktree:setup'],
  },
};

const SETTINGS = {
  preToolUseBashHook: '.claude/hooks/guard-commit.mjs',
  deny: ['Bash(git push*)'],
  ask: ['Bash(gh pr merge *)'],
};
// ───────────────────────────────────────────────────────────────────────────────────────────────

const root = new URL('..', import.meta.url).pathname;
const agentsDir = join(root, '.claude', 'agents');

let failed = 0;
const check = (name: string, ok: boolean, detail?: string) => {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${name}${!ok && detail ? `  — ${detail}` : ''}`);
};

/** Frontmatter as flat `key: value` pairs (comments skipped) and the body after it. */
const parseAgent = (text: string) => {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const fields = new Map<string, string>();
  if (!match) return { fields, body: text, hasFrontmatter: false };
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const kv = /^([A-Za-z][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv?.[1]) fields.set(kv[1], (kv[2] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2'));
  }
  return { fields, body: match[2] ?? '', hasFrontmatter: true };
};

const list = (value: string | undefined) =>
  (value ?? '')
    .replace(/^\[|\]$/g, '')
    .split(',')
    .map((tool) => tool.trim().replace(/^(['"])(.*)\1$/, '$2'))
    .filter(Boolean);

const files = readdirSync(agentsDir)
  .filter((file) => file.endsWith('.md'))
  .sort();

console.log('Agents');
for (const name of Object.keys(AGENTS)) {
  check(`${name}: .claude/agents/${name}.md exists`, files.includes(`${name}.md`));
}
for (const file of files) {
  const name = file.slice(0, -'.md'.length);
  const { fields, body, hasFrontmatter } = parseAgent(readFileSync(join(agentsDir, file), 'utf8'));
  check(`${name}: has frontmatter`, hasFrontmatter);
  check(
    `${name}: name equals file name`,
    fields.get('name') === name,
    `name: ${fields.get('name')}`,
  );
  check(`${name}: has a description`, (fields.get('description') ?? '').length > 0);
  const contract = AGENTS[name];
  check(`${name}: listed in the eval contract`, contract !== undefined, 'add a row to AGENTS');
  if (!contract) continue;

  if (contract.toolsExclude) {
    const tools = list(fields.get('tools'));
    check(`${name}: tools is set (absent = inherits every tool)`, tools.length > 0);
    const present = contract.toolsExclude.filter((tool) => tools.includes(tool));
    check(
      `${name}: tools has no ${contract.toolsExclude.join('/')}`,
      present.length === 0,
      `found ${present.join(', ')}`,
    );
  }
  if (contract.disallowedInclude) {
    const disallowed = list(fields.get('disallowedTools'));
    const missing = contract.disallowedInclude.filter((tool) => !disallowed.includes(tool));
    check(
      `${name}: disallowedTools lists ${contract.disallowedInclude.join(', ')}`,
      missing.length === 0,
      `missing ${missing.join(', ')}`,
    );
  }
  if (contract.modelIn) {
    const model = fields.get('model');
    check(
      `${name}: model is ${contract.modelIn.join(' or ')}`,
      model !== undefined && contract.modelIn.includes(model),
      `model: ${model ?? '(unset, inherits the session model)'}`,
    );
  }
  for (const [key, value] of Object.entries(contract.equals ?? {})) {
    check(`${name}: ${key} is ${value}`, fields.get(key) === value, `${key}: ${fields.get(key)}`);
  }
  for (const text of contract.bodyIncludes ?? []) {
    check(`${name}: prompt runs \`${text}\``, body.includes(text));
  }
}

console.log('\nSettings (.claude/settings.json)');
type Hook = { matcher?: string; hooks?: { command?: string }[] };
const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8')) as {
  permissions?: { deny?: string[]; ask?: string[] };
  hooks?: { PreToolUse?: Hook[] };
};
const guard = (settings.hooks?.PreToolUse ?? []).some(
  (entry) =>
    (entry.matcher ?? '').split('|').includes('Bash') &&
    (entry.hooks ?? []).some((hook) =>
      (hook.command ?? '').includes(SETTINGS.preToolUseBashHook.replace('.claude/', '')),
    ),
);
check(`PreToolUse hook on Bash runs ${SETTINGS.preToolUseBashHook}`, guard);
check(`${SETTINGS.preToolUseBashHook} exists`, existsSync(join(root, SETTINGS.preToolUseBashHook)));
for (const rule of SETTINGS.deny) {
  check(`deny has ${rule}`, (settings.permissions?.deny ?? []).includes(rule));
}
for (const rule of SETTINGS.ask) {
  check(`ask has ${rule}`, (settings.permissions?.ask ?? []).includes(rule));
}

console.log(failed === 0 ? '\neval:lint OK' : `\neval:lint FAILED: ${failed} check(s)`);
process.exit(failed === 0 ? 0 : 1);
