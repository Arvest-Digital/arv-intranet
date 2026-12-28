---
name: access-and-permissions
description: Where access roles, the access list and the permission check live (identity module; kernel requirePermission; per-request actor). Re-checked 2026-12-24.
metadata:
  type: project
---

Access roles and the access list are owned by `modules/identity` (facade `@arv/identity`; exports `IdentityApi`, `identityPermissions`, `MANAGE_ACCESS`). Use cases live in `modules/identity/src/application/access-roles/` and `application/access-list/`. Permission check is `requirePermission` in `packages/kernel/src/permission.ts` (`PermissionDenied`, `Unauthenticated`). Actor is resolved per request in `modules/identity/src/application/resolve-actor.ts`, called via `IdentityApi.resolveActor` from `apps/api/src/middleware/authenticate.ts`.

**Why:** ADR identity-0005 chose one kernel check over per-module checks or route middleware. Use cases call `requirePermission` themselves.

**How to apply:** For "where is X checked" questions, start at `packages/kernel/src/permission.ts` and `git grep requirePermission` (non-test) — every use case in `modules/*/src/application` has the call as its first effect. Identity keys are declared in `modules/identity/src/permissions.ts` (`MANAGE_ACCESS = identity:manage-access`); `apps/api/src/composition.ts` collects declarations into the catalog.

Related docs: `docs/features/identity/adr/0004-…`, `0005-…`, `0006-…`; `docs/features/identity/README.md` (authorization row, ~line 235); `docs/features/scheduling/access.md`; `ARCHITECTURE.md` ~292-298 and ~322 (error mapping).
Tests: `modules/identity/src/permissions.test.ts`, `modules/identity/src/application/access-roles.test.ts`, `apps/api/test/integration/identity/access-*.test.ts`, `e2e/tests/identity/access.spec.ts`.
Other modules' permissions: `modules/{org,projects,scheduling}/src/permissions.ts`; local `requireAnyPermission` in `modules/org/src/application/access.ts` and `modules/projects/src/application/access.ts`.
Tables: `modules/identity/src/infrastructure/schema.ts` uses `identity.table(...)` on a `pgSchema('identity')` (not `pgTable`): `users`, `sessions`, `accessRoles`, `accessRolePermissions`, `userAccessRoles` (lines ~14-80).
Stale-check: re-verified 2026-12-24 — kernel permission.ts (requirePermission L36), resolve-actor.ts (L17), authenticate.ts, permissions.ts (MANAGE_ACCESS L4), index.ts exports, and all access-roles/access-list use cases call `requirePermission(MANAGE_ACCESS)` first.
