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
status: "todo"
---

# T04 — Membership use cases, routes and contracts: list / add / remove members (manage-projects), ProjectsApi.isMember and listMemberProjects

> layer `app` · estimate M · blocked by T03, open question 8 · ACs AC-11, AC-03

## Why

Managers maintain members (AC-11); scheduling asks the facade on create and for the form (AC-03, AC-04).

## What

Use cases `listMembers`, `addMember`, `removeMember` (manage-projects for add/remove; listing for manage-projects or edit-allocations). Routes `GET/POST /projects/{id}/members`, `DELETE /projects/{id}/members/{employeeId}`. `@arv/contracts/projects`: `ProjectMember`, `AddProjectMember`. `ProjectsApi.isMember(projectId, employeeId)` and `listMemberProjects(employeeId)` (by name). Openapi delta in this feature's `contracts/openapi.yaml`.

Files: `modules/projects/src/application/members.ts`, `modules/projects/src/application/projects-api.ts`, `modules/projects/src/http/routes.ts`, `packages/contracts/src/projects/`, `apps/api/test/integration/projects/members.test.ts`, `docs/features/own-schedule-editing/contracts/openapi.yaml`

## Definition of Done

- [ ] Unit tests: permission refusals, add/remove, facade answers.
- [ ] Integration tests for the three routes, including 403 without manage-projects.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean
