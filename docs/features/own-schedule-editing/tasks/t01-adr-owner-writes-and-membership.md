---
id: T01
title: "Accept ADR-0001 (owner-or-planner writes) and ADR-0002 (project membership in projects); record the ports in ARCHITECTURE.md"
layer: "docs"
deps: []
acs: ["AC-01", "AC-04", "AC-07", "AC-11"]
files_hint: ["docs/features/own-schedule-editing/adr/0001-let-employees-write-their-own-work-allocations.md", "docs/features/own-schedule-editing/adr/0002-record-project-membership-in-the-projects-module.md", "ARCHITECTURE.md", "docs/features/schedule-effort-allocations/BRIEF.md"]
owner: "TBD lead"
estimate: "S"
stage: "S1"
status: "todo"
---

# T01 — Accept ADR-0001 (owner-or-planner writes) and ADR-0002 (project membership in projects); record the ports in ARCHITECTURE.md

> layer `docs` · estimate S · blocked by none · ACs AC-01, AC-04, AC-07, AC-11

## Why

BRIEF D-01–D-05: the write rule and the new membership table are structural; the owner reviews them before code.

## What

Owner reviews both ADRs → Accepted. ARCHITECTURE.md: «Scheduling writes» paragraph names `requireAllocationWriter` (planner or owner of work); projects ports list `isMember` / `listMemberProjects`; module graph unchanged. schedule-effort-allocations BRIEF AC-15 gets a «Superseded by own-schedule-editing» pointer.

Files: `docs/features/own-schedule-editing/adr/0001-let-employees-write-their-own-work-allocations.md`, `docs/features/own-schedule-editing/adr/0002-record-project-membership-in-the-projects-module.md`, `ARCHITECTURE.md`, `docs/features/schedule-effort-allocations/BRIEF.md`

## Definition of Done

- [ ] Both ADRs are Accepted, with the rejected options as written or amended by the owner.
- [ ] ARCHITECTURE.md describes the write rule and the two facade methods; `pnpm check:modules` passes with the graph unchanged.
- [ ] schedule-effort-allocations AC-15 points here.
