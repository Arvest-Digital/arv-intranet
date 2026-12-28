<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# arv-intranet

The one instruction file for every coding agent and reviewer in this repository (Claude Code reads it through the `@AGENTS.md` import in `CLAUDE.md`; Codex, Copilot and others read it directly). Modular monolith on Cloudflare Workers. `ARCHITECTURE.md` is the source of truth for structure; detailed rules live in `.claude/rules/` (backend, frontend, infra).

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

- Platform: GitHub, `gh` CLI (not glab). Base `main`. Agents open a PR after the user has pushed the branch; agents never push (`git push` is denied).
- Branch names: `feature/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`; worktree branches of subagents are merged into the current branch, not opened as PRs.
- Title: one Conventional Commit for the whole branch, `type(scope): …`, scope = main module, under ~90 characters.
- Body in English, in the shape of `.github/pull_request_template.md`: `## Summary` (one sentence + `Area | What changed | Rules` table), `## Release` if needed, `## Test plan` (`[x]` only for what ran green, with numbers), `## Not in this PR`. Link the issue with `Closes #N` when there is one.
- Draft first (`gh pr create --draft`) until checks and review are green; `gh pr ready` after.
- Review before merge: code review and the project's security review (ARV-S1…S10) on the branch; findings are saved to `docs/features/<slug>/_review/review-<date>.md` and fixed in a separate pass (see `.claude/rules/review.md`). Priorities: [Review guidelines](#review-guidelines) below.
- Merge is a human decision: agents create PRs without asking and never merge unasked. `main` is not branch-protected yet (its rulesets are disabled), so a red CI does not block a merge — it blocks the release.
- Release: a merge on `main` that raises `version` in `package.json` (with its `CHANGELOG.md` section) deploys production, then tags and publishes the GitHub Release (`.github/workflows/release.yml` → `deploy.yml`, `docs/runbooks/release.md`). `pnpm release:next` computes that version from the Conventional Commits since the last tag; `/release` prepares the PR. The merge is the human gate; agents never tag, push or merge unasked.
- CI fixer: a failed CI on a PR from this repo runs headless Claude, which proposes a draft PR into that branch (`.github/workflows/ci-fixer.yml`, `docs/ci-fixer.md`). Its guards are `scripts/ci-fixer/`; every new attack becomes a case in `pnpm test:ci-fixer`.

## Commands

The `Makefile` wraps these (`make` lists targets: `make dev`, `make test`, `make migrate`, `make check`, …); `package.json` scripts stay the source of truth.

- `pnpm dev` — docker Postgres + web dev server (api runs as an auxiliary worker).
- `pnpm lint` (Biome + module graph check) · `pnpm format` · `pnpm typecheck` · `pnpm build`.
- `pnpm test` · `pnpm test:integration` (workerd + real `arv_test` DB, needs docker) · `pnpm test:e2e` · `pnpm test:all`.
- `pnpm check:changed` — only what the uncommitted changes can break: lint, typecheck and related unit tests of affected packages, integration suites of touched modules when an adapter/route/table/migration/host changed. `--branch` (since main), `--full`, `--integration`, `--e2e`.
- Before committing: `pnpm check:changed`; before a PR: `pnpm check:changed --branch`. Full suite (`pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration`) when asked; CI runs it.
- `pnpm --filter @arv/e2e ui:check` — screenshots of every schedule view in both themes on seeded data (`e2e/ui-check-results/`).
- Worktrees: in a new worktree run `pnpm worktree:setup` (own web/e2e ports and `arv_wt_<name>` / `arv_test_wt_<name>` DBs in `.worktree.env`, install, migrate); `pnpm worktree:drop` before `git worktree remove`. `.worktreeinclude` lists the gitignored files copied into new worktrees. One Postgres container for all checkouts: `pnpm db:up`, never `docker compose up` inside a worktree. See `docs/worktrees.md`.
- One workspace: `pnpm --filter @arv/<name> <script>`.
- Single tests:
  - `pnpm --filter @arv/identity exec vitest run src/application/users.test.ts`
  - `pnpm --filter @arv/api exec vitest run --config vitest.integration.config.ts users`
  - `pnpm --filter @arv/e2e exec playwright test` (first time: `pnpm --filter @arv/e2e exec playwright install chromium`)
- DB: `pnpm db:generate` · `pnpm db:migrate` · `pnpm db:status` · `pnpm db:studio` (all run in `@arv/migrations`).
- Scaffolding: `pnpm new:module <name>` · `pnpm check:modules` · `pnpm ui:add <component...>` (shadcn/ui into `apps/web/app/shared/ui`).

## Claude Code tooling

- Project skills: `/catchup`, `/commit`, `/dispatch`, `/triage`, `/sync-rules`, `/ui-check`, `/pr` (opens the PR), `/review-branch` (pass 1 of review: findings to a file), `/apply-review` (pass 2: a fresh agent fixes them), `/release` (prepares the release PR: version from `pnpm release:next`, CHANGELOG, release notes) in `.claude/skills/`. `/security-review` is overridden by `.claude/commands/security-review.md` with the project's rules ARV-S1…S10.
- Subagents in `.claude/agents/`: `implementer` (one task in a worktree branched from HEAD), `reviewer` (read-only, repo rules, opus) and `scout` (read-only «where does X live / what will this touch», haiku, project memory in `.claude/agent-memory/scout/`).
- MCP servers for the project: `.mcp.json` (`arv-browser` headless Playwright for local UI checks, `context7` docs).
- Agent evals: `pnpm eval:lint` — subagent and hook contract, no model, runs in CI; `pnpm eval:agents [case]` — behavioural evals of `reviewer`/`scout` on the real model (opt-in, ~$0.30); `pnpm eval` = both. See `evals/README.md`. `pnpm test:hooks` tests the hooks; a PreToolUse hook (`.claude/hooks/check-boundaries.mjs`) refuses an edit that adds a forbidden import — fix the import, don't route around it.
- Frontend look and process for UI work: `apps/web/CLAUDE.md`.

## Review guidelines

What every reviewer — human, Claude, Codex, Copilot — checks on a pull request. Report each finding with its priority, `file:line`, what breaks and the rule it breaks. Do not restyle code that Biome already formats.

### P0 — blocks the merge

- **Access check missing (ARV-S1).** A use case that reads or changes data for a user without `requirePermission` from `@arv/kernel` in the module's application layer. Hiding a button in the web is not a check.
- **Identity from the request (ARV-S2).** A user id, role, permission or employee id taken from the body, query, path or a header to decide access. Only the per-request `Actor` from the session counts.
- **Unsafe SQL (ARV-S6).** `sql.raw(...)` or string-built SQL with a value that can come from a request.
- **Secrets out of the api Worker (ARV-S7).** A secret in `apps/web`, `@arv/contracts`, a client bundle, committed `wrangler.jsonc` vars, a log or a doc.
- **Weakened sign-in (ARV-S10).** `email_verified`, company domain, access list or Google `hd` relaxed without an ADR amendment.
- **Boundary break.** An import across layers or modules that `biome.json` forbids (`noRestrictedImports`), a module reaching another module's internals or tables instead of its facade, a module edge missing from the `module-graph` in `ARCHITECTURE.md`, a foreign key across module schemas.
- **Migration not from drizzle-kit,** or an edited migration that was already applied.

### P1 — fix before the PR leaves draft

- **CSRF (ARV-S3).** A web `action` that changes state without `isAllowedOrigin`.
- **Leaky errors (ARV-S4).** SQL text, a stack, a driver message or an internal id in a response; a DB failure that is not a defect (bare 500).
- **Personal data in logs (ARV-S5),** or real PII in OpenAPI examples and test fixtures.
- **Cookies and redirects (ARV-S8).** A session cookie without `__Host-`, `httpOnly`, `secure`, `sameSite: 'lax'`; a post-sign-in redirect that skips `safeReturnTo`.
- **`dangerouslySetInnerHTML` with data (ARV-S9).**
- **Correctness.** A bug with a concrete failing input; a changed rule, route, table or contract without a test that would have caught it; a contract change in `@arv/contracts` without its web and api sides.

### P2 — the owner decides

- Naming, readability, duplication, docs that drifted from the code, missing edge-case tests.

The full text and sources of ARV-S1…S10 are in `.claude/commands/security-review.md`; how findings are saved and fixed is in `.claude/rules/review.md`.
