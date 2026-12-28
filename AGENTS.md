<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# arv-intranet

Modular monolith on Cloudflare Workers: `apps/web` (React Router 7 SSR) → `apps/api` (Hono + Effect) → Postgres. Structure and module boundaries: `ARCHITECTURE.md`. Conventions for agents that write code: `CLAUDE.md` and `.claude/rules/`. This file holds what every reviewer — human, Claude, Codex, Copilot — checks on a pull request.

## Review guidelines

Report each finding with its priority, `file:line`, what breaks and the rule it breaks. Do not restyle code that Biome already formats.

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
