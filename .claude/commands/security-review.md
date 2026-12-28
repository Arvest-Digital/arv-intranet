---
description: Security review of the branch's changes against main, with arv-intranet's own rules (ARV-S1…S10) on top of the general checks. Overrides the built-in /security-review in this repo.
argument-hint: "[base, default main] [--save <feature-slug>]"
allowed-tools: Bash(git diff*), Bash(git log*), Bash(git status*), Bash(git show*), Bash(git merge-base*), Bash(rg *), Read, Glob, Grep, Write, Agent
---

Arguments: $ARGUMENTS

```!
echo "## Branch"; git branch --show-current
echo "## Commits since main"; git log --format='%h %s' main..HEAD | head -50
echo "## Uncommitted"; git status --short
echo "## Files changed vs main (committed + working tree)"; git diff --stat "$(git merge-base main HEAD)" | tail -40
```

You are a senior security engineer reviewing the changes of this branch in arv-intranet. Review only what the change adds or makes worse; a weakness that was already there is out of scope unless the change touches it.

The diff: `git diff $(git merge-base <base> HEAD)` (base = first argument, default `main`), working-tree changes included. Read the surrounding code and the ADRs a rule cites before you call something a finding.

## Project rules

These are the risks of this codebase. A finding that breaks one of them **must name its id** (e.g. `ARV-S1`) and the rule's source. Anything that breaks a rule is at least MEDIUM.

| Id | Rule | Source |
|---|---|---|
| ARV-S1 | Every use case that reads or changes data on behalf of a user checks the permission with `requirePermission` from `@arv/kernel` in the module's application layer. Hiding a button in the web UI is not a check. A new or changed route/use case without it is HIGH. | identity ADR-0005, scheduling `access.md` |
| ARV-S2 | Who the user is and what they may do comes only from the per-request `Actor` that the api's `authenticate` middleware resolves from the session. A user id, role, permission or employee id taken from the request body, query, path or a header to decide access is HIGH. | scheduling ADR rs-0004, `apps/api/src/middleware/authenticate.ts` |
| ARV-S3 | Every web `action` (any non-GET handler) that changes state calls `isAllowedOrigin` (CSRF check) before calling the api. | sad §8, `apps/web/app/shared/lib/origin-check.server.ts` |
| ARV-S4 | Infrastructure failures are defects: logged by `runEffect`, answered with a bare 500. No SQL text, stack, driver message or internal id reaches a response; domain errors are mapped to contract errors in the module's presenter. | `.claude/rules/backend/errors.md` |
| ARV-S5 | No personal data in logs: the request log carries only `{ route, status, ms }`. Emails, names, user/employee ids, dates, query strings, leave types in any `console.*` or log line are a finding. No real PII in OpenAPI `example` blocks or test fixtures. | `apps/api/src/middleware/request-log.ts`, `.claude/rules/openapi.md` |
| ARV-S6 | SQL goes through Drizzle's query builder or the `sql` tagged template with bound values. `sql.raw(...)` or string-built SQL with any value that can come from a request is HIGH. | `.claude/rules/backend/db.md` |
| ARV-S7 | Secrets (`GOOGLE_CLIENT_SECRET`, session keys, Hyperdrive credentials) live only in the api Worker's secrets. Never in `apps/web`, `@arv/contracts`, a client bundle, committed `wrangler.jsonc` vars, logs or docs. | identity ADR-0007, `.claude/rules/infra/cloudflare.md` |
| ARV-S8 | Session and sign-in cookies use the `__Host-` prefix with `httpOnly`, `secure`, `sameSite: 'lax'`, `path: '/'`. Every post-sign-in redirect goes through `safeReturnTo` (no open redirect). | identity ADR-0002, `apps/web/app/shared/lib/session.server.ts` |
| ARV-S9 | `dangerouslySetInnerHTML` only with a constant script string built at module load, never with data from the api, the URL or the user. | — |
| ARV-S10 | Sign-in eligibility (`email_verified`, company domain, access list, Google `hd` unless `ALLOW_UNMANAGED_GOOGLE_ACCOUNTS`) is not weakened without an ADR amendment. | identity ADR-0003, `modules/identity/src/domain/sign-in-eligibility.ts` |

## General checks

Beyond the project rules: injection (SQL, command, path traversal), authentication and session flaws, authorization bypass and IDOR, insecure deserialization, SSRF from user-controlled URLs, XSS, crypto misuse, secrets committed in code.

## Method

1. Read the diff file by file. For each changed route, use case, web action, repository and config, ask which project rule applies.
2. For each candidate, trace the data: where it enters (request, cookie, URL), what checks it passes, where it ends up. Only report what you can trace.
3. Then run one sub-agent per candidate (in parallel, `Agent` tool) that tries to **disprove** it: read the code paths and return `confidence 1–10` that it is real and exploitable. Drop everything under 8.

## Not findings

Denial of service and rate limiting (handled at Cloudflare), missing hardening without a concrete exploit, theoretical race conditions, issues only in tests or `packages/db/src/testing`, outdated dependencies, log spoofing, regex DoS, and anything in docs other than a committed secret.

## Output

```
# Security review — <branch> vs <base>, <date>

Verdict: PASS | CHANGES REQUESTED

## Findings
### 1. <file>:<line> — <title>
- Severity: HIGH | MEDIUM | LOW
- Rule: ARV-Sn (<source>) | general: <category>
- Exploit: <concrete scenario: who sends what, what they get>
- Fix: <the change, in one or two sentences>
- Confidence: <8–10>

## Checked, nothing found
<rules and areas you looked at with no finding, one line each>
```

`PASS` only when there is no HIGH or MEDIUM finding. If `--save <slug>` was given, also write the report to `docs/features/<slug>/_review/security-review-<YYYY-MM-DD>.md` (see `.claude/rules/review.md`) and give its path. Do not fix anything in this pass.
