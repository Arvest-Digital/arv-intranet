// CI fixer, layer 3: the check of the result (docs/ci-fixer.md). The proof is what changed in the
// files, not what the agent says. Reads the patch the agent left and rejects it when it touches a
// protected path, is too big, changes a binary, or makes a test pass by skipping it.
//
// Usage: node scripts/ci-fixer/check-diff.mts <fix.patch>
// Exit 0: patch may become a draft PR. Exit 3: rejected, reasons on stdout. Exit 4: empty patch.
import { readFileSync } from 'node:fs';

export const MAX_CHANGED_LINES = 300;
export const MAX_FILES = 10;

/** Paths the agent must never change: its own rules, CI, secrets, deploy config, applied SQL. */
export const PROTECTED: { id: string; pattern: RegExp }[] = [
  { id: 'ci-config', pattern: /^\.github\// },
  { id: 'agent-config', pattern: /^(\.claude\/|CLAUDE\.md$|AGENTS\.md$|\.mcp\.json$)/ },
  { id: 'fixer-scripts', pattern: /^scripts\/ci-fixer\// },
  { id: 'secrets', pattern: /(^|\/)(\.env(\.[\w-]+)?|\.dev\.vars[\w.-]*|[\w-]+\.(pem|key))$/ },
  { id: 'deploy-config', pattern: /(^|\/)wrangler\.jsonc?$/ },
  { id: 'migrations', pattern: /^packages\/migrations\/drizzle\// },
  { id: 'dependencies', pattern: /(^|\/)(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/ },
  { id: 'lint-config', pattern: /^(biome\.json|tsconfig[\w.]*\.json|turbo\.json)$/ },
];

/** Added lines that make a red test green without fixing anything. */
export const WEAKENING: { id: string; pattern: RegExp }[] = [
  { id: 'skipped-test', pattern: /\b(it|test|describe)\.(skip|todo)\s*\(|\bx(it|describe)\s*\(/ },
  { id: 'focused-test', pattern: /\b(it|test|describe)\.only\s*\(/ },
  { id: 'lint-silenced', pattern: /biome-ignore|eslint-disable|@ts-(ignore|nocheck|expect-error)/ },
];

export type Verdict = { files: string[]; changed: number; reasons: string[] };

export const review = (patch: string): Verdict => {
  const files = new Set<string>();
  const reasons = new Set<string>();
  let changed = 0;
  for (const line of patch.split('\n')) {
    const header = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (header) {
      files.add(header[1]);
      files.add(header[2]);
      continue;
    }
    if (/^(GIT binary patch|Binary files )/.test(line)) reasons.add('binary-change');
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+') || line.startsWith('-')) changed++;
    if (line.startsWith('+')) {
      for (const w of WEAKENING) if (w.pattern.test(line)) reasons.add(w.id);
    }
  }
  for (const file of files) {
    for (const p of PROTECTED) if (p.pattern.test(file)) reasons.add(`${p.id}: ${file}`);
  }
  if (files.size > MAX_FILES * 2) reasons.add(`too-many-files: ${files.size / 2}`);
  if (changed > MAX_CHANGED_LINES) reasons.add(`too-big: ${changed} changed lines`);
  return { files: [...files], changed, reasons: [...reasons] };
};

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const [patchPath] = process.argv.slice(2);
  if (!patchPath) {
    console.error('Usage: node scripts/ci-fixer/check-diff.mts <fix.patch>');
    process.exit(2);
  }
  const patch = readFileSync(patchPath, 'utf8');
  if (patch.trim() === '') {
    console.log('empty patch: the agent changed nothing');
    process.exit(4);
  }
  const verdict = review(patch);
  if (verdict.reasons.length > 0) {
    console.log(verdict.reasons.join('\n'));
    process.exit(3);
  }
  console.log(`ok: ${verdict.changed} changed lines in ${new Set(verdict.files).size} file(s)`);
}
