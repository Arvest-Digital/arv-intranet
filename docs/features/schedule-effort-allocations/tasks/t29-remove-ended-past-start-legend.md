---
id: T29
title: "After the rulings of 2026-12-04: Remove on ended allocations, a past start from a selection, no stale day-view legend items"
layer: "ui"
deps: ["T28"]
acs: ["AC-05", "AC-06"]
files_hint: ["apps/web/app/features/scheduling/components/allocation-popover.tsx", "apps/web/app/features/scheduling/components/allocation-dialog.tsx", "apps/web/app/features/scheduling/allocation.ts", "apps/web/app/features/scheduling/components/leave-dialog.tsx", "apps/web/app/features/scheduling/components/board-legend.tsx", "e2e/tests/scheduling/effort-allocations.spec.ts"]
owner: "TBD lead"
estimate: "S"
stage: "S4"
status: "done"
---

# T29 — After the rulings of 2026-12-04: Remove on ended allocations, a past start from a selection, no stale day-view legend items

> ui · estimate S · blocked by T28

## Why

Owner rulings 1, 4 and 5 of 2026-12-04 in [open-questions.md](./open-questions.md#owner-rulings-2026-12-04).

## What

- Ruling 1: the details popover offers Remove on an ended allocation, as it does Edit; a remove before today asks to confirm what moves.
- Ruling 4: a form opened from a selection keeps a start before today; the save asks to confirm.
- Ruling 5: the day-view legend drops «Booked twice» and «Work on a leave day».

## Definition of Done

- [x] Unit tests: Remove on an ended allocation; a past start kept by `prefilledDates` and the leave form; the day legend without the two items
- [x] e2e asserts Remove on the ended allocation
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:e2e` clean

## Notes

### As implemented (T29)

- Ruling 1: `allocation-popover.tsx` shows Remove whenever the viewer can edit (`mayEdit` with `!terms.ended` is gone).
  - Found on the way: the remove dialog still said «The allocation will end yesterday. Hours before today stay booked.» The api removes the allocation whole, past days included, after the past confirmation, and the action always answers `deleted` (T08). The copy now says «The allocation will be deleted, days before today included. You’ll confirm what moves.»
- Ruling 4: only the leave form used `prefilledDates` (the work form already kept the selected start). It now keeps the selected start. The `min={today}` on the leave dates is gone. A start before today shows the hint «Before today · you’ll confirm what moves», as in the work form. The api already asked for the past confirmation on leave (owner ruling 2026-11-29).
- Ruling 5: `BoardLegend` at `zoom="day"` lists the states only. The own schedule's day legend uses the same component, so it loses the two items too. The marks on days and timeline blocks for old data stay; only the legend lines are removed.
- Run: `pnpm lint && pnpm typecheck && pnpm test` clean (web 653), `pnpm test:e2e` 48/48. Integration not rerun: no api, adapter or migration change.
