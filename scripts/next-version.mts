// The next release version, computed from the Conventional Commits since the last vX.Y.Z tag.
// Deterministic: the same history always gives the same number. The /release skill explains the
// number and writes the CHANGELOG; this script decides it (docs/runbooks/release.md).
//
// Usage: node scripts/next-version.mts [--json] [--ref <ref>]   (default ref: HEAD)
// Rules: a breaking change (`type!:` or a `BREAKING CHANGE:` footer) → MAJOR (MINOR while 0.x);
// any `feat` → MINOR; anything else → PATCH. Merge commits and `chore(release)` are skipped.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export type Bump = 'major' | 'minor' | 'patch';

export type Commit = {
  sha: string;
  type: string;
  scope: string | null;
  breaking: boolean;
  subject: string;
};

/** Keep a Changelog section for each commit type; `null` = not user-visible (Internal). */
export const SECTION: Record<string, 'Added' | 'Changed' | 'Fixed' | 'Security' | null> = {
  feat: 'Added',
  fix: 'Fixed',
  perf: 'Changed',
  refactor: 'Changed',
  security: 'Security',
};

const HEADER = /^(\w+)(?:\(([^)]*)\))?(!)?:\s+(.+)$/;

export const parseCommit = (sha: string, subject: string, body: string): Commit => {
  const m = HEADER.exec(subject.trim());
  const breakingFooter = /^BREAKING[ -]CHANGE:/m.test(body);
  if (!m)
    return { sha, type: 'other', scope: null, breaking: breakingFooter, subject: subject.trim() };
  return {
    sha,
    type: m[1].toLowerCase(),
    scope: m[2] ?? null,
    breaking: Boolean(m[3]) || breakingFooter,
    subject: m[4],
  };
};

export const isReleaseCommit = (c: Commit) => c.type === 'chore' && c.scope === 'release';

export const bumpFor = (commits: Commit[], current: string): Bump => {
  const major = Number(current.split('.')[0]);
  if (commits.some((c) => c.breaking)) return major >= 1 ? 'major' : 'minor';
  if (commits.some((c) => c.type === 'feat')) return 'minor';
  return 'patch';
};

export const applyBump = (version: string, bump: Bump): string => {
  const [maj, min, pat] = version.split('.').map(Number);
  if ([maj, min, pat].some((n) => !Number.isInteger(n)))
    throw new Error(`not a semver: ${version}`);
  if (bump === 'major') return `${maj + 1}.0.0`;
  if (bump === 'minor') return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
};

const cmpSemver = (a: string, b: string) => {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};

/** The highest vX.Y.Z tag that is an ancestor of `ref`. */
export const lastTag = (ref: string): string | null => {
  const tags = execFileSync('git', ['tag', '--merged', ref, '--list', 'v*.*.*'], {
    encoding: 'utf8',
  })
    .split('\n')
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t))
    .sort((a, b) => cmpSemver(a.slice(1), b.slice(1)));
  return tags.at(-1) ?? null;
};

const readCommits = (from: string | null, ref: string): Commit[] => {
  const range = from ? `${from}..${ref}` : ref;
  const out = execFileSync('git', ['log', '--no-merges', '--format=%h%x1f%s%x1f%b%x1e', range], {
    encoding: 'utf8',
  });
  return out
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, subject, body = ''] = r.split('\x1f');
      return parseCommit(sha, subject, body);
    })
    .filter((c) => !isReleaseCommit(c));
};

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const refAt = args.indexOf('--ref');
  const ref = refAt >= 0 ? args[refAt + 1] : 'HEAD';

  const pkgVersion: string = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const tag = lastTag(ref);
  const base = tag ? tag.slice(1) : pkgVersion;
  const commits = readCommits(tag, ref);
  const bump = bumpFor(commits, base);
  const next = commits.length ? applyBump(base, bump) : null;
  const sections: Record<string, Commit[]> = {};
  for (const c of commits) {
    const s = SECTION[c.type] ?? 'Internal';
    sections[s] = [...(sections[s] ?? []), c];
  }
  const why = commits.some((c) => c.breaking)
    ? `breaking change in ${commits
        .filter((c) => c.breaking)
        .map((c) => c.sha)
        .join(', ')}`
    : commits.some((c) => c.type === 'feat')
      ? `${commits.filter((c) => c.type === 'feat').length} feat commit(s)`
      : 'no feat and no breaking change';

  if (json) {
    console.log(
      JSON.stringify(
        { lastTag: tag, packageVersion: pkgVersion, next, bump, why, commits, sections },
        null,
        2,
      ),
    );
  } else {
    console.log(`last tag:        ${tag ?? '(none)'}`);
    console.log(
      `package.json:    ${pkgVersion}${tag && pkgVersion !== base ? '  ← differs from the last tag' : ''}`,
    );
    if (!next) {
      console.log('next version:    none — no commits since the last tag');
      process.exit(0);
    }
    console.log(`next version:    ${next}  (${bump}: ${why})`);
    for (const s of ['Added', 'Changed', 'Fixed', 'Security', 'Internal']) {
      if (!sections[s]) continue;
      console.log(`\n${s}`);
      for (const c of sections[s]) {
        const scope = c.scope ? `(${c.scope})` : '';
        console.log(`  ${c.sha} ${c.type}${scope}${c.breaking ? '!' : ''}: ${c.subject}`);
      }
    }
  }
}
