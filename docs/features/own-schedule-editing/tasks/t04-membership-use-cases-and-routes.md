---
id: T04
title: "Membership use cases, routes and contracts: list / add / remove members (manage-projects), ProjectsApi.isMember and listMemberProjects"
layer: "app"
deps: ["T03"]
acs: ["AC-11", "AC-03"]
files_hint: ["modules/projects/src/application/members.ts", "modules/projects/src/application/projects-api.ts", "modules/projects/src/http/routes.ts", "packages/contracts/src/projects/", "apps/api/test/integration/projects/members.test.ts", "docs/features/own-schedule-editing/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "done"
---

# T04 — Membership use cases, routes and contracts: list / add / remove members (manage-projects), ProjectsApi.isMember and listMemberProjects

> layer `app` · estimate M · blocked by T03, open question 8 · ACs AC-11, AC-03

## Why

Managers maintain members (AC-11); scheduling asks the facade on create and for the form (AC-03, AC-04).

## What

Use cases `listMembers`, `addMember`, `removeMember` (manage-projects for add/remove; listing for manage-projects or edit-allocations). Routes `GET/POST /projects/{id}/members`, `DELETE /projects/{id}/members/{employeeId}`. `@arv/contracts/projects`: `ProjectMember`, `AddProjectMember`. `ProjectsApi.isMember(projectId, employeeId)` and `listMemberProjects(employeeId)` (by name). Openapi delta in this feature's `contracts/openapi.yaml`.

Files: `modules/projects/src/application/members.ts`, `modules/projects/src/application/projects-api.ts`, `modules/projects/src/http/routes.ts`, `packages/contracts/src/projects/`, `apps/api/test/integration/projects/members.test.ts`, `docs/features/own-schedule-editing/contracts/openapi.yaml`

## Definition of Done

- [x] Unit tests: permission refusals, add/remove, facade answers.
- [x] Integration tests for the three routes, including 403 without manage-projects. Written (`apps/api/test/integration/projects/members.test.ts`, plus the owner create and `projectOptions` cases in `scheduling/own-writes.test.ts`); run at merge.
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean. Lint, typecheck and unit tests clean; `pnpm test:integration` ran at merge: 40 files, 1219 tests (one create expectation moved to 9 h after working-day-lunch T03, `fbcc715`).

## As built

- **Use cases** in `modules/projects/src/application/members/` (sibling of `projects/`, one file per use case; `members.ts` of the hint predates that layout): `listMembers` (manage-projects or `scheduling:edit-allocations`, the scheduling key redeclared as in `list-projects.ts`; a refusal names manage-projects), `addMember` and `removeMember` (manage-projects). All three answer `ProjectNotFound` for an unknown project first. `addMember` attributes the member to the signed-in user (`signedInUser`, now in `application/access.ts` and shared with `closeProject`); a closed project still takes members (ADR-0002, Neutral). `removeMember` turns the repository's `None` into `NotAMember`.
- **Routes** (`http/routes.ts`): `GET /projects/{projectId}/members` → 200 `ProjectMemberList` (`{ items }`, ordered by `addedAt` then employee id, not paged: a bounded sub-collection); `POST` → **201 with the member, also when the employee already was one** (the stored member, original `addedAt` / `addedBy`, nothing written). `runEffect` fixes the status before the effect runs, so 200-vs-201 would need a new `@arv/platform` helper; not worth a platform change for an idempotent add. `DELETE /projects/{projectId}/members/{employeeId}` → 200 with the removed member.
- **Errors.** `NotAMember` → 404 `NotFound`, new code `projects.member_not_found` («Project member {employeeId} not found»); unknown project → 404 `projects.project_not_found`; refusals → 403 `projects.missing_permission` naming manage-projects.
- **Contracts** (`@arv/contracts/projects`, `members.ts`): `ProjectMember { employeeId, addedAt, addedBy }`, `ProjectMemberList`, `AddProjectMember { employeeId }` (strict), `ProjectMemberPath`. **Ids only, no names** (open question 8 / blocker B-1 is unresolved). Option (b) — names through a `projects → org` edge — would add a name field to `ProjectMember` additively; option (a) leaves this contract as it is and the web joins names from an org read.
- **Facade.** `ProjectsApi.isMember` asks `ProjectMemberRepository.isMember`; `listMemberProjects` takes `listProjectsOf` and orders through `ProjectRepository.listByIds` (by name, closed and leave included, the `ProjectInfo` shape; scheduling filters open/non-leave for `projectOptions`).
- **OpenAPI** delta (`../contracts/openapi.yaml`): `listProjectMembers`, `addProjectMember`, `removeProjectMember`, schemas `ProjectMember`, `ProjectMemberList`, `AddProjectMember`; the «until T04» wording is gone. ARCHITECTURE.md: the projects catalog row and «Scheduling writes» no longer say membership is planned or answers no.
- **Integration tests** (not run here, shared test DB): `apps/api/test/integration/projects/members.test.ts` (new) and `apps/api/test/integration/scheduling/own-writes.test.ts` (an owner's 201 create and its preview on a member project; the non-member refusal now with a real membership on another project; `projectOptions` listing the owner's open, non-leave member projects by name).
- **Left for others.** Comments still saying «until T04» in `modules/scheduling/src/application/my-schedule.ts:23` and `apps/api/test/integration/redaction/matrix.test.ts:510` were left alone (scheduling is being changed in parallel); fold them in T11 or the next scheduling change.
