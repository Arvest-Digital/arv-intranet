---
id: T04
title: "Reflow a person's queue in scheduling/domain: insert with split, move, resize, remove, chain push/pull with gaps, reflow from a floor instant"
layer: "domain"
deps: ["T03"]
acs: ["AC-03", "AC-04", "AC-05", "AC-07", "AC-08", "AC-10"]
files_hint: ["modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/reflow.test.ts", "modules/scheduling/src/domain/layout.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T04 — Reflow a person's queue in scheduling/domain: insert with split, move, resize, remove, chain push/pull with gaps, reflow from a floor instant

> Backend core · layer `domain` · estimate L · blocked by T03 · ACs AC-03, AC-04, AC-05, AC-07, AC-08, AC-10

## Why

BRIEF D-04–D-08, D-10, D-17. This is the heart of the new model: every write and every event goes through it, and the gesture outcome table is computed from it.

## What

`reflow.ts`: given the person's work allocations (ordered queue) and an operation (`insert`, `move`, `resizeEnd`, `remove`, `recalculate(calendarChange)`), return the new queue: split on insert inside an allocation (A1/A2 keep project + title, estimates sum), push the contiguous chain later (absorbing gaps first), pull the contiguous chain earlier on shrink/remove (stop at a gap), never move anything before the `floor` instant (today for events, none for manual edits), and report per allocation: changed / created-by-split / shifted, touches-past, overflows employment end or close date. Leave is a fixed obstacle in the calendar, never moved.

Files: `modules/scheduling/src/domain/reflow.ts`, `modules/scheduling/src/domain/reflow.test.ts`, `modules/scheduling/src/domain/layout.ts`

## Definition of Done

- [ ] Rule-table tests pass for AC-03 (split A1 → X → A2, estimates preserved), AC-04 (chain pushed, gap absorbed, allocation after a large gap unchanged), AC-05 (chain pulled back up to a gap), AC-07 (holiday added: reflow only after the floor, the past part fixed), AC-08 (overflow past employment end flagged, not dropped) and AC-10 (resizeEnd changes estimate and pushes the chain); a property test shows no two work allocations ever overlap after any operation.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Keep it pure and fast: the outcome table (T10) calls it once per step, ≤ ~200 times per gesture. The property test uses `FastCheck` re-exported by `effect` (no new package).
