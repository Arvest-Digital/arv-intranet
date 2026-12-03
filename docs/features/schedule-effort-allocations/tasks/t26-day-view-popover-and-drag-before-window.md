---
id: T26
title: "Day view: a click on a bar opens the details popover like the weeks board; pointer drag reaches days before the window's first day"
layer: "ui"
deps: ["T22"]
acs: ["AC-09", "AC-11"]
files_hint: ["apps/web/app/features/scheduling/components/day-bar.tsx", "apps/web/app/features/scheduling/components/day-grid.tsx", "apps/web/app/features/scheduling/components/allocation-popover.tsx", "apps/web/app/features/scheduling/components/gesture-island.tsx", "apps/web/app/features/scheduling/components/day-grid.test.tsx", "e2e/tests/scheduling/day-view.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "done"
---

# T26 — Day view: a click on a bar opens the details popover like the weeks board; pointer drag reaches days before the window's first day

> ui · estimate M · blocked by T22 · ACs AC-09, AC-11

## Why

Owner ruling 12 and housekeeping in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03): one click behaviour on every view, and the pointer reaches what the keyboard reaches (ADR-0003).

## What

- Q12: `day-bar.tsx` opens the same details popover as the weeks board (Edit / History / Remove for editors, History for viewers) instead of «Edit allocation».
- Pointer drag past the window's first day: holding the pointer on the window's leading edge steps earlier (or the window scrolls), so earlier positions are reachable without the keyboard. Same for the trailing edge if it stops too.

Files: `apps/web/app/features/scheduling/components/day-bar.tsx`, `apps/web/app/features/scheduling/components/day-grid.tsx`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `apps/web/app/features/scheduling/components/gesture-island.tsx`, `apps/web/app/features/scheduling/components/day-grid.test.tsx`, `e2e/tests/scheduling/day-view.spec.ts`

## Definition of Done

- [x] Component test: a click on a day-view bar opens the popover; e2e updated
- [x] e2e: a pointer drag lands before the window's first day and saves
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

### As implemented (T26)

- Q12: `DayWorkBar` always renders `AllocationPopover` (Edit / Remove / History for editors, History for viewers), as the weeks board; the «Edit allocation» button and its ended check are gone. The bar's accessible name ends «Open details» on every view now.
- Pointer before the window: `dayColumnAt` (`day-view.ts`) counts days left of the window instead of clamping; `dayColumnsScale` (weeks board days) and `workingHoursScale` (week view, reading days before the window at the first working day's hours) use it. The right edge still clamps (a move lists no start after the window). Recorded as an amendment in ADR-0003 «Steps per view». The timeline is not changed: its window is one day and its work table lists starts before it, but its axis is a time of day; say if it should follow.
- Tests: route tests in `board.test.ts` click a draggable bar with `fireEvent.click`: under the real gesture layer `user.click`'s untrusted click toggles the popover a second time after the layer's own short press (a browser's trusted click is swallowed). The e2e that drags before the window fails on the old code («Where it was — nothing changes») and passes now.
- e2e updated for the new name and the popover: `gestures.spec.ts`, `day-view.spec.ts`, `effort-allocations.spec.ts`, `gestures-perf.spec.ts` — 35/35 green.
