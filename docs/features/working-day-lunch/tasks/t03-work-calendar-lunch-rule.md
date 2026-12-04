---
id: T03
title: "Scheduling domain: the window and the once-per-day lunch rule in the work calendar, layout and estimateUntil; DayPiece.workMinutes"
layer: "domain"
deps: ["T01"]
acs: ["AC-02", "AC-03", "AC-04", "AC-08", "AC-10"]
files_hint: ["modules/scheduling/src/domain/work-calendar.ts", "modules/scheduling/src/domain/work-calendar.test.ts", "modules/scheduling/src/domain/working-hours.ts", "modules/scheduling/src/domain/working-hours.test.ts", "modules/scheduling/src/domain/layout.ts", "modules/scheduling/src/domain/layout.test.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T03 — Scheduling domain: the window and the once-per-day lunch rule in the work calendar, layout and estimateUntil; DayPiece.workMinutes

> layer `domain` · estimate L · blocked by T01 · ACs AC-02, AC-03, AC-04, AC-08, AC-10

## Why

ADR-0001 C1: a full day fills the window and counts as the capacity; lunch is counted once per day so two pieces never overbook.

## What

`WorkCalendar` gains `lunchMinutes`. `workingSlotOn` (`work-calendar.ts:39-48`) → start + capacity + lunch, cut at 24:00; `workingHoursOn` (`working-hours.ts:31-40`) the same, exact. New in `work-calendar.ts`: the day budget (capacity, half) and `pieceWall(before, work)` / `pieceWork(before, wall)`. `layout` (`layout.ts:74-100`) takes the day's earlier work (`before`, 0 by default) and writes `DayPiece.workMinutes`; `estimateUntil` (`:159-175`) maps wall back to work, the lunch hour after the half mapping to the half.

Files: `modules/scheduling/src/domain/work-calendar.ts`, `modules/scheduling/src/domain/work-calendar.test.ts`, `modules/scheduling/src/domain/working-hours.ts`, `modules/scheduling/src/domain/working-hours.test.ts`, `modules/scheduling/src/domain/layout.ts`, `modules/scheduling/src/domain/layout.test.ts`

## Definition of Done

- [ ] Domain tests: every BRIEF example (D-04, AC-03, 4h/day), two pieces a day never above capacity, a start after the half, window cut at 24:00, part-timer end off the grid, `estimateUntil(layout(...).end) === estimate` outside the lunch hour and the half inside it.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean
