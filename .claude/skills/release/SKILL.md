---
name: release
description: Prepare the next arv-intranet release as one PR — the version from `pnpm release:next` (Conventional Commits since the last tag), the CHANGELOG section, the employee release notes — so that merging that PR deploys and tags it through release.yml. Use when the user says «сделай релиз», «подготовь релиз», «release», «подними версию», «/release».
argument-hint: "[version override, e.g. 0.3.0] [notes for the release]"
allowed-tools: Bash(git *), Bash(gh pr list*), Bash(pnpm release:next*), Bash(pnpm check:changed*), Bash(node --disable-warning=ExperimentalWarning scripts/next-version.mts*), Read, Edit, Write, AskUserQuestion
---

Arguments: $ARGUMENTS

```!
git fetch -q origin --tags 2>&1
echo "## Branch"; git branch --show-current
echo "## Uncommitted"; git status --short
echo "## main vs origin/main (behind ahead)"; git rev-list --left-right --count origin/main...main 2>&1
echo "## Next version (from origin/main)"; node --disable-warning=ExperimentalWarning scripts/next-version.mts --ref origin/main 2>&1
echo "## [Unreleased] in CHANGELOG.md on origin/main"; git show origin/main:CHANGELOG.md | awk '/^## \[Unreleased\]/{on=1;next} on&&/^## \[/{exit} on{print}'
echo "## New migrations since the last tag"; t=$(git tag --merged origin/main --list 'v*.*.*' --sort=-v:refname | head -1); git diff --name-only --diff-filter=A "$t"..origin/main -- packages/migrations/drizzle/*.sql 2>&1
echo "## Wrangler config changed since the last tag"; git diff --stat "$t"..origin/main -- apps/api/wrangler.jsonc apps/web/wrangler.jsonc 2>&1 | tail -1
```

A release in this repo is a PR that raises `version` in the root `package.json`. Merging it is the one human gate: `release.yml` deploys it (whole CI → Neon migrations → api → web → smoke) and only then tags `vX.Y.Z` and publishes the GitHub Release from the CHANGELOG section (`docs/runbooks/release.md`). This skill prepares that PR. **The script decides the number, you explain it, the human confirms and merges.** You never tag, push or merge.

## Steps

1. **Preconditions.** Stop and say why when:
   - there are uncommitted changes (they would leak into the release commit);
   - `next version` is «none» (nothing to release since the last tag);
   - an open PR already raises the version (`gh pr list --search "chore(release)" --state open`).

2. **Branch.** From `origin/main`: `git switch -c chore/release-vX.Y.Z origin/main` (the version from the script, or the override in the arguments). Never on `main`.

3. **Version.** Explain the number in one or two sentences: which commits made it MAJOR / MINOR / PATCH (the rule: breaking → MAJOR, MINOR while 0.x; any `feat` → MINOR; else PATCH). If the user gave an override that disagrees with the rule, say so and ask with `AskUserQuestion` which to use. Then set `version` in the root `package.json` only (workspace packages keep `0.0.0`).

4. **CHANGELOG.md** ([Keep a Changelog](https://keepachangelog.com/en/1.1.0/)):
   - Rename `## [Unreleased]` to `## [X.Y.Z] - <today, YYYY-MM-DD>` and add a fresh empty `## [Unreleased]` above it.
   - Keep every entry already under `[Unreleased]` (people wrote them on purpose). Add an entry for each commit group the script listed that no entry covers yet.
   - Curate, don't dump: one line per change a reader would notice, several commits of one change folded into one line, plain language instead of the commit subject. Sections: Added (`feat`), Changed (`refactor`, `perf`, behaviour changes), Fixed (`fix`), Security, Removed. `Internal` commits (`ci`, `chore`, `docs`, `test`, `build`) go in only when they change how people work (a new workflow, a new rule), usually under Added or Changed.
   - One opening sentence under the version when it helps (e.g. «No change for employees: …»).
   - Update the compare links at the bottom: `[Unreleased]: …/compare/vX.Y.Z...HEAD` and a new `[X.Y.Z]: …/compare/v<previous>...vX.Y.Z`.

5. **docs/release-notes.md** — for employees, not engineers: a `## vX.Y.Z — <date>` section on top, what they will notice, in their words (pages, buttons, what changed in their day), no file names or commit types. If nothing user-facing changed, one sentence saying so.

6. **Check, then commit.**
   - Dry-run what `release.yml` will do: no tag `vX.Y.Z` yet (`git rev-parse -q --verify refs/tags/vX.Y.Z` fails), `grep -q '^## \[X.Y.Z\]' CHANGELOG.md` succeeds, and the section extracts:
     `awk -v v=X.Y.Z '$0 ~ "^## \\[" v "\\]" {on=1;next} on && /^## \[/ {exit} on && /^\[[^]]+\]: / {next} on {print}' CHANGELOG.md` prints the notes.
   - `pnpm check:changed`.
   - One commit: `chore(release): X.Y.Z` with `package.json`, `CHANGELOG.md`, `docs/release-notes.md` staged by name.

7. **Hand over.** Tell the user, in this order:
   - the version and why, and the CHANGELOG section as it will appear on the GitHub Release;
   - what the deploy will touch, from the State above: new migrations (by file name — they run on Neon before the api deploys), changed `wrangler.jsonc`, any feature runbook the merged PRs mention in their `## Release` section and its manual steps (before or after the merge);
   - the push command for them: `git push -u origin chore/release-vX.Y.Z`; then `/pr` opens the draft. Its `## Release` section says that merging this PR releases `vX.Y.Z` and lists the steps above.

## Rules

- Never `git tag`, `git push`, `gh pr merge`, `gh release create` or `wrangler deploy`: the merge and `release.yml` do all of that.
- Never change the number the script computed without the user's say-so.
- If the version in `package.json` is already above the last tag (a release PR merged but its deploy failed, so no tag), don't raise it again: the next merge on `main` retries that version (`docs/runbooks/release.md`, When it fails). Tell the user and stop.
