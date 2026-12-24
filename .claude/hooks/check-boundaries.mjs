#!/usr/bin/env node
// PreToolUse hook (Write|Edit|MultiEdit): refuse an edit that would break the import boundaries
// before it lands. It builds the file as it would be after the edit and lints it with the repo's
// own Biome, only `style/noRestrictedImports` — the layer and web overrides in `biome.json`, the
// same rules `pnpm lint` enforces later. A violation the edit adds exits 2 with a short message for
// Claude; a file that already broke a rule is only blocked for a new forbidden import.
//
// Biome 2.5 prints no lint diagnostics for `--stdin-file-path`, so the content goes to a temp dir
// that mirrors the file's repo path next to a copy of `biome.json` (overrides match on that path).
// The native Biome binary is called directly: about 20 ms per run.
// Any failure inside the hook lets the edit through: it is a guard, not a gate.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';

const EXTENSIONS = /\.(ts|tsx|mts)$/;
const RULE = 'lint/style/noRestrictedImports';

// One line on what to do instead, by the override the file falls under (biome.json).
const ADVICE = [
  [
    /^apps\/web\//,
    'web uses `@arv/contracts/*` and `import type` from `@arv/api`; data goes through the feature api client.',
  ],
  [
    /^modules\/[^/]+\/src\/domain\//,
    'the domain imports only `effect` and `@arv/kernel`; put I/O behind a port in application/.',
  ],
  [
    /^modules\/[^/]+\/src\/application\//,
    'declare a port in application/ and implement it in infrastructure/; reach other modules through their root facade.',
  ],
  [
    /^modules\/[^/]+\/src\/infrastructure\//,
    'adapters use only effect, `@arv/kernel`, `@arv/db` and drizzle; contract mapping belongs in http/.',
  ],
  [
    /^modules\/[^/]+\/src\/http\//,
    'routes call use cases and map errors in the presenter; never adapters or `./layer`.',
  ],
  [/^packages\//, 'packages never import apps; move the shared code down or pass it in.'],
];

// The nearest directory above the file holding biome.json: the repo root or a worktree's root.
function findRoot(file) {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'biome.json'))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

function biomeBinary(root) {
  // From the real path: pnpm links the platform package next to @biomejs/biome in its store.
  const require = createRequire(realpathSync(join(root, 'node_modules/@biomejs/biome/package.json')));
  const exe = process.platform === 'win32' ? 'biome.exe' : 'biome';
  return require.resolve(`@biomejs/cli-${process.platform}-${process.arch}/${exe}`);
}

// The file's content once the tool has run, or undefined when it cannot be known.
function contentAfter(tool, input, before) {
  const apply = (text, { old_string: from, new_string: to, replace_all: all }) => {
    if (typeof from !== 'string' || typeof to !== 'string') return undefined;
    if (from === '') return text === undefined || text === '' ? to : undefined;
    if (text === undefined) return undefined;
    if (all) return text.split(from).join(to);
    const at = text.indexOf(from);
    return at === -1 ? undefined : text.slice(0, at) + to + text.slice(at + from.length);
  };
  if (tool === 'Write') return typeof input.content === 'string' ? input.content : undefined;
  if (tool === 'Edit') return apply(before, input);
  if (tool === 'MultiEdit' && Array.isArray(input.edits)) {
    let text = before;
    for (const edit of input.edits) {
      text = apply(text, edit);
      if (text === undefined) return undefined;
    }
    return text;
  }
  return undefined;
}

// Lints `content` as if it sat at `rel` in the repo; returns the forbidden imports.
function violations(binary, config, rel, content) {
  const temp = mkdtempSync(join(tmpdir(), 'arv-boundaries-'));
  try {
    writeFileSync(join(temp, 'biome.json'), config);
    const target = join(temp, rel);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    let out;
    try {
      out = execFileSync(
        binary,
        ['lint', `--only=style/noRestrictedImports`, '--reporter=json', '--no-errors-on-unmatched', rel],
        { cwd: temp, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 },
      );
    } catch (error) {
      out = error.stdout ?? ''; // Biome exits 1 when it reports an error
    }
    const json = out.slice(out.indexOf('{'));
    const lines = content.split('\n');
    return JSON.parse(json)
      .diagnostics.filter((d) => d.category === RULE)
      .map(({ message, location: { start, end } }) => ({
        line: start.line,
        source:
          start.line === end.line
            ? lines[start.line - 1].slice(start.column - 1, end.column - 1)
            : lines[start.line - 1].trim(),
        message,
      }));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function check(payload) {
  const tool = payload.tool_name;
  const input = payload.tool_input ?? {};
  const path = input.file_path;
  if (!['Write', 'Edit', 'MultiEdit'].includes(tool) || typeof path !== 'string') return;
  if (!EXTENSIONS.test(path)) return;
  const file = resolve(payload.cwd ?? process.cwd(), path);
  const root = findRoot(file);
  if (!root) return;
  const rel = relative(root, file).split(sep).join('/');
  if (rel.startsWith('..') || rel.startsWith('node_modules/') || rel.includes('/node_modules/'))
    return;

  const before = existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  const after = contentAfter(tool, input, before);
  if (after === undefined) return;

  const settings = JSON.parse(readFileSync(join(root, 'biome.json'), 'utf8'));
  settings.vcs = { enabled: false }; // the temp dir is no git repo
  delete settings.$schema;
  const config = JSON.stringify(settings);
  const binary = biomeBinary(root);

  let found = violations(binary, config, rel, after);
  if (found.length === 0) return;
  if (before !== undefined) {
    const old = new Set(violations(binary, config, rel, before).map((v) => v.source));
    found = found.filter((v) => !old.has(v.source));
    if (found.length === 0) return;
  }

  const advice = ADVICE.find(([area]) => area.test(rel))?.[1] ?? 'see the overrides in biome.json.';
  return [
    `Blocked: this edit breaks the import boundaries of ${rel} (biome.json, ${RULE}).`,
    ...found.map((v) => `- line ${v.line}: ${v.source} — ${v.message}`),
    `Instead: ${advice} See CLAUDE.md «Dependency rules» and ARCHITECTURE.md.`,
  ].join('\n');
}

let message;
try {
  message = check(JSON.parse(readFileSync(0, 'utf8')));
} catch {
  // Let the edit through; see the header.
}
if (message) {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}
