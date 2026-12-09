---
id: T07
title: "Reshape @arv/contracts/scheduling: terms by start + estimate + title, save result with shifted allocations, past-change confirmation, project rows in reads"
layer: "ports"
deps: ["T01"]
acs: ["AC-01", "AC-06", "AC-09", "AC-14", "AC-16", "AC-18"]
files_hint: ["packages/contracts/src/scheduling/writes.ts", "packages/contracts/src/scheduling/reads.ts", "packages/contracts/src/scheduling/gestures.ts", "packages/contracts/src/scheduling/errors.ts", "packages/contracts/src/scheduling/writes.test.ts", "packages/contracts/src/scheduling/reads.test.ts", "docs/features/schedule-effort-allocations/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "done"
---

# T07 — Reshape @arv/contracts/scheduling: terms by start + estimate + title, save result with shifted allocations, past-change confirmation, project rows in reads

> Backend core · layer `ports` · estimate M · blocked by T01 · ACs AC-01, AC-06, AC-09, AC-14, AC-16, AC-18

## Why

BRIEF D-01, D-09, D-15, D-16. The contract is shared by api and web; it changes non-additively, which is allowed because there is no production data (D-19) and api + web ship together.

## What

writes: `AllocationTerms {employeeId, projectId, startsOn, startsAtMinute, estimateMinutes, title?}`, `AllocationChange {startsOn?, startsAtMinute?, estimateMinutes?, title?, version, confirmPast?}`; result `{allocation, shifted[]}`; new error `PastChangeNeedsConfirmation {affected[]}`; remove overbooking/time-overlap confirmations from work saves. reads: bars carry `startsAt`, `endsAt`, `estimateMinutes`, `title`, `needsAttention`; rows are person → `projects[]` (projects with allocations in the window) + `leave`. gestures: outcome per step `{startsAt, endsAt, estimateMinutes, shifted[], touchesPast, overflow}`. Update this feature's openapi.

Files: `packages/contracts/src/scheduling/writes.ts`, `packages/contracts/src/scheduling/reads.ts`, `packages/contracts/src/scheduling/gestures.ts`, `packages/contracts/src/scheduling/errors.ts`, `packages/contracts/src/scheduling/writes.test.ts`, `packages/contracts/src/scheduling/reads.test.ts`, `docs/features/schedule-effort-allocations/contracts/openapi.yaml`

## Definition of Done

- [x] Contract schema tests decode the openapi examples for the new terms, change, save result, PastChangeNeedsConfirmation, person rows with project rows and the gesture outcome; `pnpm typecheck` shows every consumer that must change (expected to fail until T08/T12/T14 land — do it on the feature branch). *Done additively instead, see Notes: typecheck stays green, and each consumer task removes the old schemas it replaces.*
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

Can run in parallel with T03–T05.

**As implemented.** The new schemas are added **beside** the old ones in `@arv/contracts/scheduling`, so the branch stays green until the consumers move over. Each consumer task deletes the old schemas it replaces: T08 for `AllocationCreate`, `AllocationChange`, `AllocationImpact`, `AllocationRemoval`, `AllocationConflictDetails` and `Allocation`; T10 for `GestureOutcomeTable`, `GestureKind` and `GestureRefusal`; T12 for `BoardRow`, `DayViewRow`, `TimelineRow` and `BoardAllocation`; T14 for the web side. Two names were taken during the overlap, so the Effect Schemas are called `AllocationTermsChange` (OpenAPI `AllocationChange`) and `AllocationTermsConflictDetails` (OpenAPI `AllocationConflictDetails`). The openapi marks them with `x-effect-schema`, and they can be renamed once the old schemas are gone. Tests: `packages/contracts/src/scheduling/effort-allocations.test.ts`.
