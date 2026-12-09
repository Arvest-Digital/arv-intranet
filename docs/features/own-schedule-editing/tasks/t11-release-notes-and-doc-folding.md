---
id: T11
title: "Release notes (who adds members first, what employees can now do) and fold the delta into ARCHITECTURE.md and the base openapi"
layer: "docs"
deps: ["T10", "T12"]
acs: []
files_hint: ["docs/features/own-schedule-editing/release.md", "docs/features/resource-scheduling/contracts/openapi.yaml", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "review"
---

# T11 — Release notes (who adds members first, what employees can now do) and fold the delta into ARCHITECTURE.md and the base openapi

> layer `docs` · estimate S · blocked by T10, T12 · ACs —

## Why

Membership starts empty (ADR-0002): someone with manage-projects must add members before employees can create.

## What

`release.md`: deploy order (api migration then web), step «add members to active projects», user-facing note. Fold this feature's openapi delta into the resource-scheduling contract; ARCHITECTURE.md final pass.

Files: `docs/features/own-schedule-editing/release.md`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `ARCHITECTURE.md`

## Definition of Done

- [ ] Release notes reviewed by the owner.
- [x] Openapi delta folded; `info.version` bumped (0.3.0 → 0.4.0). Note: working-day-lunch T07 already folded into the base contract as 0.3.0; this delta still says «over 0.2.0», so rebase it on 0.3.0 and bump from there.

## As built

- **Release runbook** [`release.md`](../release.md): one additive migration (`0009_projects_members`), migrate → api → web (the new web needs `canEdit`, `projectOptions`, `memberIds` and the directory), then «add members to active projects» with a read-only operator query listing who already has work where, a smoke check, rollback, and release notes for managers, planners and employees. **Waiting for the owner's review** (status `review`).
- **Contract.** The delta is folded into [the resource-scheduling contract](../../resource-scheduling/contracts/openapi.yaml) as **0.4.0** with a header paragraph and a changelog line, rebased on 0.3.0: the owner rule on the five write paths (`OwnerForbidden`), the own reads' `canEdit` / `projectOptions`, the member routes, `ProjectListItem` (`memberIds`) in `ProjectPage`, `listEmployeeDirectory`, `projects.member_not_found` in `ApiError.code`. `bookLeave` keeps its planner-only 403 (AC-08). `getAllocation` and `listAllocationHistory` also state the owner read (T05, AC-09), which the delta had left out. The delta's own `NotSetUp`, `NotFound`, `RulesBroken` and `SaveConflict` responses were not copied: the base already answers them inline. Checked: YAML parses, 202 local refs and none dangling, 35 operations with unique ids, every `x-effect-schema` is an export of `@arv/contracts`. The delta's header now says it is history.
- **ARCHITECTURE.md:** the projects row names where member names come from, the org row the employee directory, the contract line 0.4.0, the writes section the web and the release; the import-preview note points at the B-2 ruling. **CONTEXT.md:** new term «project member».

- **Redaction matrix (QG-2):** the two new reads, `listProjectMembers` and `listEmployeeDirectory`, joined `apps/api/test/integration/redaction/matrix.test.ts` after the fold (its coverage check failed on them).
