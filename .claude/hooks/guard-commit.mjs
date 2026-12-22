#!/usr/bin/env node
// PreToolUse hook (Bash): deny a `git add` or `git commit` that would stage or commit a path listed
// in `.claude/no-commit` (working notes the owner keeps out of git history).
// It checks what is already staged, what each `git add` in the command would add (asked of git
// with `--dry-run`, so nothing changes), and the tracked changes a `git commit -a` would take.
// Any failure inside the hook lets the command through: the hook guards notes, it is not a gate.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const git = (cwd, args) =>
  execFileSync('git', ['-c', 'core.quotepath=off', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });

const lines = (text) => text.split('\n').filter(Boolean);

// Splits one shell segment into words, honouring single and double quotes. Good enough for the
// commands Claude writes; anything stranger falls through to the catch below.
const words = (segment) =>
  [...segment.matchAll(/'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);

const toRegExp = (glob) =>
  new RegExp(
    `^${glob
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '\0')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')
      .replace(/\0/g, '.*')}$`,
  );

function check(input) {
  const command = input.tool_input?.command ?? '';
  if (!/\bgit\b[\s\S]*\b(add|commit)\b/.test(command)) return;

  let cwd = input.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const root = git(cwd, ['rev-parse', '--show-toplevel']).trim();
  const listFile = resolve(root, '.claude/no-commit');
  if (!existsSync(listFile)) return;
  const patterns = lines(readFileSync(listFile, 'utf8'))
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map(toRegExp);
  if (patterns.length === 0) return;

  const touched = new Set(lines(git(root, ['diff', '--cached', '--name-only'])));

  for (const segment of command.split(/&&|\|\||[;|\n]/)) {
    const w = words(segment.trim());
    if (w[0] === 'cd' && w[1]) {
      cwd = resolve(cwd, w[1]);
      continue;
    }
    const at = w.indexOf('git');
    if (at === -1) continue;
    let i = at + 1;
    let dir = cwd;
    while (w[i]?.startsWith('-')) {
      if (w[i] === '-C' && w[i + 1]) {
        dir = resolve(dir, w[i + 1]);
        i += 2;
      } else i += w[i] === '-c' ? 2 : 1;
    }
    const [sub, ...args] = w.slice(i);
    if (sub === 'add') {
      const safe = args.filter((a) => !/^(-p|--patch|-i|--interactive|-e|--edit|-n|--dry-run)$/.test(a));
      for (const l of lines(git(dir, ['add', '--dry-run', ...safe]))) {
        const m = l.match(/^add '(.*)'$/);
        if (m) touched.add(m[1]);
      }
    } else if (sub === 'commit' && args.some((a) => a === '--all' || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a))) {
      for (const f of lines(git(root, ['diff', '--name-only']))) touched.add(f);
    }
  }

  const blocked = [...touched].filter((f) => patterns.some((p) => p.test(f)));
  if (blocked.length === 0) return;
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `These paths are working notes listed in .claude/no-commit and must stay out of git: ${blocked.join(', ')}. Stage files by name without them (and \`git restore --staged <path>\` any already staged), then commit.`,
    },
  };
}

try {
  const decision = check(JSON.parse(readFileSync(0, 'utf8')));
  if (decision) process.stdout.write(JSON.stringify(decision));
} catch {
  // Let the command through; see the header.
}
