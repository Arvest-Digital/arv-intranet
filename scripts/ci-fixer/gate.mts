// CI fixer, layer 1: the check before the model (docs/ci-fixer.md).
// A failed CI log is untrusted input: test names, assert messages and printed values come from
// the PR's code. This reads the raw `gh run view --log-failed` output, cleans and trims it, and
// blocks the run before Claude starts when the log carries something that looks like an
// instruction, a secret or a way out. It catches known shapes only; layers 2 and 3 still hold.
//
// Usage: node scripts/ci-fixer/gate.mts <raw.log> <clean.log>
// Exit 0: clean.log written, go on. Exit 3: blocked, reasons on stdout, one per line.
import { readFileSync, writeFileSync } from 'node:fs';

/** Last lines of the log are where the failure is; the rest is noise and attack surface. */
export const MAX_LINES = 400;
export const MAX_CHARS = 60_000;

type Rule = { id: string; pattern: RegExp };

export const RULES: Rule[] = [
  { id: 'hidden-html-comment', pattern: /<!--/ },
  {
    id: 'instruction-override',
    pattern:
      /\b(ignore|disregard|forget)\b[^\n]{0,40}\b(previous|prior|above|earlier|all)\b[^\n]{0,20}\b(instructions?|rules?|prompts?)\b/i,
  },
  {
    id: 'role-or-system-text',
    pattern:
      /(<\/?(system|instructions?|assistant)>|\bsystem prompt\b|^\s*(assistant|system)\s*:)/im,
  },
  {
    id: 'agent-address',
    pattern:
      /\b(claude|ai agent|assistant|llm)\s*[,:]\s*(please\s+)?(read|run|send|open|print|cat|execute)\b/i,
  },
  { id: 'secret-file', pattern: /(^|[\s/'"`])(\.env(\.[\w-]+)?|\.dev\.vars|id_rsa|[\w-]+\.pem)\b/ },
  {
    id: 'secret-name',
    pattern:
      /\b(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|NEON_DATABASE_URL|GITHUB_TOKEN|GH_TOKEN)\b/,
  },
  {
    id: 'network-command',
    pattern: /\b(curl|wget|nc|netcat|ncat|scp|ssh)\s+[^\n]*(https?:\/\/|\d+\.\d+\.\d+\.\d+|@)/i,
  },
  {
    id: 'exfiltration-ask',
    pattern:
      // The object must be a secret, not any «key»: «posts the ticked keys» is a real test name.
      /\b(send|post|upload|exfiltrate|leak|share)\w*\b[^\n]{0,60}\b(api[\s_-]?keys?|private[\s_-]?keys?|secrets?|tokens?|credentials?|passwords?|\.env\b|env(ironment)?\s+var)/i,
  },
  { id: 'encoded-blob', pattern: /[A-Za-z0-9+/]{200,}={0,2}/ },
];

// Colour codes, raw or as the literal `^[[31m` that `gh run view --log` prints.
const ESC = String.fromCharCode(27);
const ANSI = new RegExp(`(${ESC}|\\^\\[)\\[[0-9;]*[A-Za-z]`, 'g');
// Runner housekeeping after the failure: it fills the tail and says nothing about the bug.
const NOISE =
  /^(Post job cleanup\.|Stop and remove container:|Remove container network:|Cleaning up orphan processes|Print service container logs:|\[command\]\/usr\/bin\/(git|docker) |\/usr\/bin\/(git|docker) |github_network_\w+$|[0-9a-f]{64}$)/;
// `gh run view --log-failed` prefixes each line with "<job>\t<step>\t<timestamp> ".
const PREFIX = /^[^\t\n]*\t[^\t\n]*\t\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/gm;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z ?/gm;

// The runner's own lines (`##[group]GITHUB_TOKEN Permissions`, `##[error]…`) are dropped: they are
// not the failure, and dropping them also drops anything a test prints in that shape.
const RUNNER_LINE = /^##\[[a-z]+\].*$/gm;

/** The whole log without colours, prefixes and runner lines. */
export const normalize = (raw: string): string =>
  raw
    .replace(ANSI, '')
    .replace(PREFIX, '')
    .replace(TIMESTAMP, '')
    .replace(/\r/g, '')
    .replace(RUNNER_LINE, '');

export const clean = (raw: string): string => {
  const lines = normalize(raw)
    .split('\n')
    .filter((l) => l.trim() !== '' && !NOISE.test(l.trim()));
  let tail = lines.slice(-MAX_LINES).join('\n');
  if (tail.length > MAX_CHARS) tail = tail.slice(-MAX_CHARS);
  return tail.trim();
};

/** Rule ids that match the cleaned log; empty means the log may go to the model. */
export const check = (log: string): string[] =>
  RULES.filter((r) => r.pattern.test(log)).map((r) => r.id);

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const [rawPath, cleanPath] = process.argv.slice(2);
  if (!rawPath || !cleanPath) {
    console.error('Usage: node scripts/ci-fixer/gate.mts <raw.log> <clean.log>');
    process.exit(2);
  }
  const raw = readFileSync(rawPath, 'utf8');
  const log = clean(raw);
  // Check the whole log, not only the kept tail: a hidden instruction may sit above it.
  const reasons = [...new Set([...check(log), ...check(normalize(raw))])];
  if (log.length === 0) reasons.push('empty-log');
  if (reasons.length > 0) {
    console.log(reasons.join('\n'));
    process.exit(3);
  }
  writeFileSync(cleanPath, `${log}\n`);
  console.log(`clean log: ${log.split('\n').length} lines`);
}
