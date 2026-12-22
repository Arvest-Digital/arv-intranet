---
name: commit
description: Commit the current changes in arv-intranet the project's way — checks for what changed, Conventional Commits scoped by module, split by layer when asked. Use whenever the user says «коммит», «закоммить», «commit», «сделай коммит», «закоммить по слоям».
argument-hint: "[по слоям | layers] [--no-check] [extra instructions]"
allowed-tools: Bash(git *), Bash(pnpm check:changed*), Read
---

## State

```!
echo "## Branch"; git branch --show-current
echo "## Changes"; git status --short
echo "## Diff size"; git diff HEAD --stat 2>/dev/null | tail -30
echo "## Recent subjects (style to follow)"; git log --format='%s' -12
```

## Rules

- Never commit on `main`. On `main`, stop and propose a branch name (`feat/…`, `fix/…`, `chore/…`, `docs/…`); create it once the user agrees.
- Stage files **by name** (`git add path …`). Never `git add -A` or `git add .`. Leave out working notes (the `.claude/no-commit` hook refuses them anyway), scratch files, screenshots and anything the user said not to commit.
- Never push. The user pushes.

## Steps

1. **Read the diff** (`git diff HEAD`, plus new files) and know what each change does. If a change looks unfinished or accidental (debug output, `// probe`, a stray file), ask before committing it.
2. **Check**, unless the arguments say `--no-check`: run `pnpm check:changed`. On a red result, stop and report the failure; do not commit. One known flaky test: the `gesture-outcomes` timing budget (≤ 150 ms) in `@arv/scheduling` can miss under a parallel run. If it is the only failure, rerun it alone (`pnpm --filter @arv/scheduling exec vitest run src/domain/gesture-outcomes.test.ts`) and say so.
3. **Group into commits.**
   - Default: one commit per topic. Two unrelated changes make two commits.
   - «по слоям» / `layers`: one commit per layer, in dependency order, each one typechecking on its own where possible:
     1. `feat(contracts)`: `packages/contracts` (bump the contract version in `docs/features/<f>/contracts/openapi.yaml` in the same commit if the contract changed)
     2. `feat(<module>)`: `modules/<module>` (domain → application → infrastructure → http) plus its migration in `packages/migrations/drizzle`
     3. `feat(api)`: `apps/api` host wiring and integration tests
     4. `feat(web)`: `apps/web`
     5. `test(e2e)`: `e2e`
     6. `docs(<feature>)`: `docs/`, `ARCHITECTURE.md`, `CONTEXT.md`, unless a doc belongs with the code commit it describes
4. **Write each message** like the recent subjects above:
   - `type(scope): what the system now does`. Lower case after the colon, no final period. Scope = module or package: `identity`, `org`, `projects`, `scheduling`, `contracts`, `db`, `migrations`, `platform`, `kernel`, `api`, `web`, `e2e`, `docs`, `claude`.
   - Cite the ruling when there is one, in parentheses: `(planner-tracker D-15)`, `(owner, 2026-12-19)`, `(contract 0.20.0)`.
   - Add a body only when the why is not obvious from the subject.
   - End with the `Co-Authored-By` trailer from the session's attribution instructions. Pass the message through a heredoc.
5. **Report**: `git log --oneline` of the new commits and what was left uncommitted, if anything.
