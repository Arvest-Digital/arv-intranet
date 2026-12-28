# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Modular monolith on Cloudflare Workers. `ARCHITECTURE.md` is the source of truth for structure; detailed rules live in `.claude/rules/` (backend, frontend, infra).

## Architecture

browser → `@arv/web` (React Router 7 SSR) → service binding `API` → `@arv/api` (Hono 4 + Effect 3, private Worker) → Hyperdrive binding `HYPERDRIVE` → Postgres 18 (Neon in prod, docker locally).

- `apps/api` — host only: wrangler config, middleware (auth → actor, per-request Layer), `composition.ts` (the only place that wires all modules), integration tests. No business logic.
- `apps/web` — UI, organised by feature (`app/features/<module>/`), calls the api through a typed `hc` client per feature.
- `modules/<name>` — one business capability each (`@arv/<name>`), hexagonal: `domain/` → `application/` (ports, use cases, facade) → `infrastructure/` (Drizzle adapters, `schema.ts`) → `http/` (Hono routes, presenter). Own Postgres schema per module. `modules/_template` is the scaffold, not a workspace package.
- `packages/kernel` — shared primitives (ids, `Actor`/`CurrentActor`, domain-event and unit-of-work ports). Depends on `effect` only.
- `packages/platform` — HTTP glue (`runEffect`, validation, contract-error mapping).
- `packages/db` — `Database` tag, connection Layer, `query` helper, `UnitOfWorkLive` (transaction in a `CurrentTx` FiberRef that `query` joins), `./migrate`, `./testing` (reset, seed). No tables.
- `packages/migrations` — drizzle-kit config + SQL migrations (`drizzle/`); reads every module's `schema.ts`.
- `packages/contracts` — Effect Schemas + tagged errors shared by api and web, per module subpath (`@arv/contracts/identity`, `@arv/contracts/org`, `@arv/contracts/projects`, `@arv/contracts/scheduling`, `@arv/contracts/shared`).
- Internal packages are consumed as TS source (no build step).

## Dependency rules

- Direction: `apps → modules → @arv/platform → @arv/db · @arv/kernel · @arv/contracts`, plus `@arv/db → @arv/kernel` (`UnitOfWorkLive` implements the kernel port). Never import upward; nothing imports from `apps/*`.
- Inside a module: `domain` uses only `@arv/kernel` (no Hono, Drizzle, other layers); `application` has no Hono, Drizzle, `@arv/db`, `@arv/platform` or `@arv/contracts`; only `infrastructure` touches `@arv/db`/Drizzle; `http` never imports `infrastructure`. Enforced by Biome `noRestrictedImports` overrides in `biome.json` — fix the import, don't silence the rule.
- Modules call each other only through the other module's facade (root export of `@arv/<name>`), never its internals, tables or `./layer`. Every module edge must be declared in the `module-graph` block of `ARCHITECTURE.md` (`pnpm check:modules`); ask before adding one, never add a cycle. No foreign keys across module schemas.
- Web imports only `@arv/contracts/*` and `import type` from `@arv/api` — never `@arv/db`, `@arv/kernel`, `@arv/platform` or module packages.
- Code that no module owns: ask, don't park it in `@arv/platform` or `@arv/kernel`.
- Versions are pinned on purpose (TS 5.9 for React Router 7, Vitest 4 for the Workers plugin, Effect 3). Don't bump or add tools/packages without asking; if pnpm's minimum-release-age blocks something, pick an older version.

## Conventions

- Errors: DB failures are defects (`Effect.orDie` → 500); domain errors are tagged and mapped to contract errors (`NotFound`, `Conflict`) in the module's presenter.
- New module: `pnpm new:module <name>`, then register its Layer in `apps/api/src/composition.ts`, mount its routes in `apps/api/src/index.ts`, add it to the module graph and to `schemaFilter` in `packages/migrations/drizzle.config.ts`.
- Tests sit next to the code (`*.test.ts`); api integration tests in `apps/api/test/integration/<module>/`.
- Biome for lint and format (no ESLint/Prettier).
- Git: feature branch + PR, never commit to `main`. Conventional Commits scoped by module or package, e.g. `feat(identity): add user search`, `fix(web): ...`.
- Structural change (module, package, layer, cross-module call, event, table)? Read `ARCHITECTURE.md` first and update it in the same PR.

## Pull requests

- Platform: GitHub, `gh` CLI (not glab). Base `main`. Open with `/pr` after the user has pushed the branch; Claude never pushes (`git push` is denied).
- Branch names: `feature/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`; worktree branches of subagents are merged into the current branch, not opened as PRs.
- Title: one Conventional Commit for the whole branch, `type(scope): …`, scope = main module, under ~90 characters.
- Body in English, in the shape of `.github/pull_request_template.md`: `## Summary` (one sentence + `Area | What changed | Rules` table), `## Release` if needed, `## Test plan` (`[x]` only for what ran green, with numbers), `## Not in this PR`. Link the issue with `Closes #N` when there is one.
- Draft first (`gh pr create --draft`) until checks and review are green; `gh pr ready` after.
- Review before merge: `/code-review` and the project's `/security-review` on the branch; findings are saved to `docs/features/<slug>/_review/review-<date>.md` and fixed in a separate pass (see `.claude/rules/review.md`).
- Merge is a human decision: `gh pr merge` asks for confirmation, `main` is branch-protected. Claude creates PRs without asking, never merges unasked.
- Review priorities (P0 blocks the merge, P1 before leaving draft, P2 owner decides) are in `AGENTS.md` `## Review guidelines`, shared with other review tools.
- Release: a merge on `main` that raises `version` in `package.json` (with its `CHANGELOG.md` section) deploys production, then tags and publishes the GitHub Release (`.github/workflows/release.yml` → `deploy.yml`, `docs/runbooks/release.md`). The merge is the human gate; Claude never tags, pushes or merges unasked.
- CI fixer: a failed CI on a PR from this repo runs headless Claude, which proposes a draft PR into that branch (`.github/workflows/ci-fixer.yml`, `docs/ci-fixer.md`). Its guards are `scripts/ci-fixer/`; every new attack becomes a case in `pnpm test:ci-fixer`.

## Commands

The `Makefile` wraps these (`make` lists targets: `make dev`, `make test`, `make migrate`, `make check`, …); `package.json` scripts stay the source of truth.

- `pnpm dev` — docker Postgres + web dev server (api runs as an auxiliary worker).
- `pnpm lint` (Biome + module graph check) · `pnpm format` · `pnpm typecheck` · `pnpm build`.
- `pnpm test` · `pnpm test:integration` (workerd + real `arv_test` DB, needs docker) · `pnpm test:e2e` · `pnpm test:all`.
- `pnpm check:changed` — only what the uncommitted changes can break: lint, typecheck and related unit tests of affected packages, integration suites of touched modules when an adapter/route/table/migration/host changed. `--branch` (since main), `--full`, `--integration`, `--e2e`.
- Before committing: `pnpm check:changed`; before a PR: `pnpm check:changed --branch`. Full suite (`pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration`) when asked; CI runs it.
- `pnpm --filter @arv/e2e ui:check` — screenshots of every schedule view in both themes on seeded data (`e2e/ui-check-results/`).
- Project skills: `/catchup`, `/commit`, `/dispatch`, `/triage`, `/sync-rules`, `/ui-check`, `/pr`, `/review-branch`, `/apply-review`, `/release` (prepares the release PR: version from `pnpm release:next`, CHANGELOG, release notes) (`.claude/skills/`). `/security-review` is overridden by `.claude/commands/security-review.md` with the project's rules ARV-S1…S10. Subagents in `.claude/agents/`: `implementer` (one task in a worktree branched from HEAD), `reviewer` (read-only, repo rules, opus) and `scout` (read-only «where does X live / what will this touch», haiku, project memory in `.claude/agent-memory/scout/`). MCP servers for the project: `.mcp.json` (`arv-browser` headless Playwright for local UI checks, `context7` docs).
- Worktrees: in a new worktree run `pnpm worktree:setup` (own web/e2e ports and `arv_wt_<name>` / `arv_test_wt_<name>` DBs in `.worktree.env`, install, migrate); `pnpm worktree:drop` before `git worktree remove`. `.worktreeinclude` lists the gitignored files copied into new worktrees. One Postgres container for all checkouts: `pnpm db:up`, never `docker compose up` inside a worktree. See `docs/worktrees.md`.
- Agent evals: `pnpm eval:lint` — subagent and hook contract, no model, runs in CI; `pnpm eval:agents [case]` — behavioural evals of `reviewer`/`scout` on the real model (opt-in, ~$0.30); `pnpm eval` = both. See `evals/README.md`. `pnpm test:hooks` tests the hooks; a PreToolUse hook (`.claude/hooks/check-boundaries.mjs`) refuses an edit that adds a forbidden import — fix the import, don't route around it.
- One workspace: `pnpm --filter @arv/<name> <script>`.
- Single tests:
  - `pnpm --filter @arv/identity exec vitest run src/application/users.test.ts`
  - `pnpm --filter @arv/api exec vitest run --config vitest.integration.config.ts users`
  - `pnpm --filter @arv/e2e exec playwright test` (first time: `pnpm --filter @arv/e2e exec playwright install chromium`)
- DB: `pnpm db:generate` · `pnpm db:migrate` · `pnpm db:status` · `pnpm db:studio` (all run in `@arv/migrations`).
- Scaffolding: `pnpm new:module <name>` · `pnpm check:modules` · `pnpm ui:add <component...>` (shadcn/ui into `apps/web/app/shared/ui`).
