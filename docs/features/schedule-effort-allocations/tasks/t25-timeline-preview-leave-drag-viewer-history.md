---
id: T25
title: "Timeline: fix the drag preview offset for a bar continuing from an earlier day, drag leave by whole days, History for viewers"
layer: "ui"
deps: ["T22"]
acs: ["AC-09", "AC-20"]
files_hint: ["apps/web/app/features/scheduling/components/timeline-grid.tsx", "apps/web/app/features/scheduling/components/timeline-block.tsx", "apps/web/app/features/scheduling/routes/timeline.tsx", "apps/web/app/features/scheduling/components/gesture-island.tsx", "apps/web/app/features/scheduling/components/gesture-preview.tsx", "apps/web/app/features/scheduling/components/timeline-grid.test.tsx", "e2e/tests/scheduling/timeline.spec.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S4"
status: "done"
---

# T25 — Timeline: fix the drag preview offset for a bar continuing from an earlier day, drag leave by whole days, History for viewers

> ui · estimate L · blocked by T22 · ACs AC-09, AC-20

## Why

Owner rulings 4, 5, 6 in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03). ADR-0003 stands: leave drags on every view.

## What

- Q4: the preview of a bar whose first piece is on an earlier day is drawn at the axis start plus the gap to that piece (e.g. 08:00 vs 09:00). Draw it from the outcome's own pieces; the save is already right.
- Q5: leave on the timeline moves by whole days. The window is one day, so the drop target must reach the neighbouring days; decide the gesture first (e.g. drop on the window edge = ±1 day, or a day strip around the axis) and record it in ADR-0003 Notes. Keyboard: ←/→ move by a day. Past days confirm as for work.
- Q6: viewers get History on the timeline (as on the weeks board); editing stays for editors only.

Files: `apps/web/app/features/scheduling/components/timeline-grid.tsx`, `apps/web/app/features/scheduling/components/timeline-block.tsx`, `apps/web/app/features/scheduling/routes/timeline.tsx`, `apps/web/app/features/scheduling/components/gesture-island.tsx`, `apps/web/app/features/scheduling/components/gesture-preview.tsx`, `apps/web/app/features/scheduling/components/timeline-grid.test.tsx`, `e2e/tests/scheduling/timeline.spec.ts`

## Definition of Done

- [x] A component test fails on the old preview offset and passes now
- [x] e2e: leave dragged a day forward on the timeline saves, keyboard too; a viewer opens History on the timeline
- [x] The leave gesture on the timeline is recorded in ADR-0003
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

### As implemented (T25)

- Q4: `timelineScale` takes the person's `hours`; a span from or to another day is drawn from or to the working hours' edge, where its piece on the day lies (work is laid out over working time, ADR-0001), not the axis edge. Each person's bars get their own scale (`BarScales` in `timeline-block.tsx`, built per row in `timeline-grid.tsx`); the grid's scale (pointer, table window) is unchanged. The component test fails on the old code with exactly the reported shift (`translateX(100px)` for 08:00 vs 09:00).
- Q5 (owner chose option 1: past the day's edge = ±1 working day): `TimeScale.stepAt` (optional) makes the pointer aim by steps; `timelineLeaveScale` returns −1 past the axis start, +1 past its end, 0 inside. Keys: M / E and the arrows, a working day per step. The server serves a leave table on `quarter` over `TIMELINE_LEAVE_REACH_DAYS` = 7 days each side (`modules/scheduling/src/application/gesture-outcomes.ts`); work keeps the one-day window. Leave moved off the day is drawn as an 8 px sliver at the edge it left by; the preview names the days. Recorded in ADR-0003 «Leave on the timeline».
- Q6: the timeline route gives everyone the board's editing context (`canEdit` false for viewers), so viewers get the board's details popover with History and no Edit / Remove. They no longer see the timeline-only notes of the read-only details (overbooked on a leave day, booked twice, outside working hours); editors never had those either. The own timeline keeps the read-only details («The timeline is view only.»).
- Contract: the base openapi describes the leave window on `quarter`, and its header now carries a changelog for `info.version` (0.2.0 from T24 had none, which `.claude/rules/openapi.md` requires). `api-sync-report.md` names 0.2.0; it was not re-run with `/sdlc:api-forge --reconcile` (no such command here).
- Checks: `pnpm lint && pnpm typecheck && pnpm test` clean; integration `gestures` 6/6; e2e `timeline.spec.ts` 6/6 (new: a planner drags leave a day on and back with the keys; the viewer opens History).
