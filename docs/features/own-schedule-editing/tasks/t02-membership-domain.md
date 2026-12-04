---
id: T02
title: "Project membership in projects/domain: member set per project, add/remove rules, repository port"
layer: "domain"
deps: ["T01"]
acs: ["AC-11"]
files_hint: ["modules/projects/src/domain/membership.ts", "modules/projects/src/domain/membership.test.ts", "modules/projects/src/application/ports.ts", "modules/projects/src/application/testing.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "done"
---

# T02 — Project membership in projects/domain: member set per project, add/remove rules, repository port

> layer `domain` · estimate S · blocked by T01 · ACs AC-11

## Why

ADR-0002: projects owns who works on a project.

## What

`domain/membership.ts`: a member is `(projectId, employeeId, addedAt, addedBy)`; adding an existing member is a no-op, removing a non-member is `NotAMember`. `application/ports.ts`: `ProjectMemberRepository { add, remove, listByProject, isMember, listProjectsOf }`; in-memory fake in `application/testing.ts`.

Files: `modules/projects/src/domain/membership.ts`, `modules/projects/src/domain/membership.test.ts`, `modules/projects/src/application/ports.ts`, `modules/projects/src/application/testing.ts`

## Definition of Done

- [x] Domain tests cover add twice, remove a non-member, and members of two projects kept apart.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
