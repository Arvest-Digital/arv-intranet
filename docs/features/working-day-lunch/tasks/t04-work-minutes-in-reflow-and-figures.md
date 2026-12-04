---
id: T04
title: "Scheduling domain: reflow cuts and joins, gesture outcomes, import queue, employment-end trim and load read work minutes"
layer: "domain"
deps: ["T03"]
acs: ["AC-04", "AC-05", "AC-10"]
files_hint: ["modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/reflow.test.ts", "modules/scheduling/src/domain/gesture-outcomes.ts", "modules/scheduling/src/domain/gesture-outcomes.test.ts", "modules/scheduling/src/domain/import-queue.ts", "modules/scheduling/src/domain/effort-allocation.ts", "modules/scheduling/src/domain/capacity.ts", "modules/scheduling/src/domain/capacity.test.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T04 — Scheduling domain: reflow cuts and joins, gesture outcomes, import queue, employment-end trim and load read work minutes

> layer `domain` · estimate L · blocked by T03 · ACs AC-04, AC-05, AC-10

## Why

BRIEF F-8, F-9: the readers in F-8 take a piece's work as its wall length; with lunch that misreads every full day by an hour.

## What

Replace wall length with `workMinutes` in `reflow.ts` (`minutesOf` `:120`, `firstMinutes` `:136-145`, `joinPieces`, the cut in `:282`), `hasFreeTimeBetween` (`:293-315`, compare free work, not free wall), `gesture-outcomes.ts` `slotsOf` (`:88-98`, a slot counts its capacity), `import-queue.ts:253-254`, `effort-allocation.ts:633`, `capacity.ts` `allocatedOn` (`:151-157`). A cut piece recomputes its work with the T03 rule; a piece without `workMinutes` (old data) uses its wall length.

Files: `modules/scheduling/src/domain/reflow.ts`, `modules/scheduling/src/domain/reflow.test.ts`, `modules/scheduling/src/domain/gesture-outcomes.ts`, `modules/scheduling/src/domain/gesture-outcomes.test.ts`, `modules/scheduling/src/domain/import-queue.ts`, `modules/scheduling/src/domain/effort-allocation.ts`, `modules/scheduling/src/domain/capacity.ts`, `modules/scheduling/src/domain/capacity.test.ts`

## Definition of Done

- [ ] Every `endsAtMinute − startsAtMinute` on a work piece replaced by its work minutes; cut pieces recompute them by the T03 rule. Tests: ripple and split across a lunch piece, `hasFreeTimeBetween` false on a full day, gesture outcome table matches the save around the half, load of an old 09:00–17:00 piece still 8h.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
