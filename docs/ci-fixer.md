# CI fixer

When CI fails on a pull request from a branch of this repository, `.github/workflows/ci-fixer.yml` runs Claude headless (`claude -p`) on the failed commit. Claude looks for the cause and proposes a fix as a **draft PR into the failing branch**. A person reviews and merges it; nothing reaches the branch on its own.

## Contents

- [The danger boundary](#the-danger-boundary)
- [Layers](#layers)
- [Setup](#setup)
- [Using it](#using-it)
- [Limits](#limits)

## The danger boundary

The failed CI log is untrusted input: test names, assert messages and printed values come from the PR's code. The workflow that reads it (`workflow_run`) runs in this repository's context with its secrets, even for a fork's PR. That is where foreign text meets real rights, so every layer below sits around that point. What it protects: the Claude token (`CLAUDE_CODE_OAUTH_TOKEN`), the GitHub token that pushes branches, the deploy secrets of the `production` environment, the agent's own rules (`.claude/`, `CLAUDE.md`, `AGENTS.md`), CI config, and every branch the PR does not own.

## Layers

| Layer | Where | What it does |
|---|---|---|
| 0. Who may trigger | `gate` job `if:` | Only a failed `CI` run of a `pull_request` from a branch of this repository; not forks, not `ci-fix/*` branches (no loops), first attempt only; label `no-autofix` turns it off for a PR |
| 1. Before the model | `scripts/ci-fixer/gate.mts` | Takes only the failed steps' log, strips colours, prefixes and runner lines, keeps the last 400 lines. Blocks when the log has a hidden HTML comment, an instruction override, a fake system block, text addressed to the agent, a secret file or secret name, a network command, an ask to send a secret, or a long encoded blob. Blocked: label `ci-fix-blocked` and a comment with the rule ids only; the model never starts |
| 2. Hard limits | `fix` job | `--setting-sources user` (the project's allow list and hooks do not apply), `--permission-mode dontAsk`, a fixed `--allowedTools` list (read, edit, lint, typecheck, tests, read-only git), no web, `curl`, `gh`, `git push` or `git commit`; `--max-turns 40`, `--max-budget-usd 2`. The job holds only the Claude token, a read-only `GITHUB_TOKEN` and no git credentials. The prompt marks the log as data and comes from `main` |
| 3. Check the result | `scripts/ci-fixer/check-diff.mts` in the `verify` job | Reads the patch, not the agent's summary. Rejects changes to `.github/`, `.claude/`, `CLAUDE.md`, `AGENTS.md`, the fixer itself, env and key files, `wrangler.jsonc`, migrations, `package.json` and lockfiles, lint and TS config; binary changes; more than 10 files or 300 changed lines; added `.skip`/`.only`/`biome-ignore`/`@ts-ignore`. Rejected: label `ci-fix-rejected`, a comment, the patch kept as an artifact |
| 4. Regression tests | `scripts/ci-fixer/ci-fixer.test.mts`, `pnpm test:ci-fixer` in CI | Every known attack on the log and on the patch is a case that must stay blocked, next to a real failed log and a small fix that must pass |

The `gate` and `verify` jobs run `main`'s copy of the scripts and never run the PR's code. Only the `fix` job checks out the PR, and it has nothing to push with.

## Setup

1. `claude setup-token`, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN`. Runs count against that subscription's limits; `--max-budget-usd 2` caps the estimated spend of one run.
2. Settings → Actions → General → Workflow permissions: allow GitHub Actions to create pull requests, or the `verify` job can't open the draft.
3. The labels `ci-fix`, `ci-fix-blocked`, `ci-fix-rejected` and `no-autofix` are created by the workflow on its first run.
4. `workflow_run` only runs the copy of `ci-fixer.yml` on `main`: it starts working after this file is merged.

## Using it

- A red CI on your PR: within a few minutes the fixer either comments «no code change» with its reasons (flaky test, environment, a decision needed), opens a draft PR labelled `ci-fix` into your branch, or labels your PR `ci-fix-blocked` / `ci-fix-rejected`.
- Review the draft like any PR: read the diff, not only Claude's summary. Merge it into your branch, or close it.
- **CI does not start on the draft by itself.** GitHub starts no workflow for a branch pushed or a PR opened with the workflow's own token. Run the checks locally (`pnpm check:changed --branch`) or merge into your branch, whose CI then runs.
- Don't want it on a PR: add the `no-autofix` label.

## Limits

- Layer 1 only catches known shapes. A reworded or encoded instruction passes it; layers 2 and 3 are what holds then. Add every new attack as a case in `ci-fixer.test.mts`.
- Layer 3 cannot tell a real fix from a weakened assertion that still looks like code (a changed expected value, a looser comparison). The prompt forbids it; the reviewer of the draft decides.
- `CLAUDE.md`, `AGENTS.md` and `.claude/rules/` of the PR's branch are read by Claude. The gate admits only branches of this repository, whose authors can already push code; a fork can't reach this.
