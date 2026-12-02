---
id: T22
title: "E2E for the new model on every view, keyboard and axe; retire the obsolete overbooking/overlap specs; keep the 300 ms preview perf test"
layer: "tests"
deps: ["T14", "T16", "T17", "T18", "T19", "T20", "T21"]
acs: ["AC-01", "AC-03", "AC-04", "AC-05", "AC-06", "AC-07", "AC-09", "AC-10", "AC-11", "AC-12", "AC-13", "AC-14", "AC-19"]
files_hint: ["e2e/tests/scheduling/effort-allocations.spec.ts", "e2e/tests/scheduling/gestures.spec.ts", "e2e/tests/scheduling/gestures-perf.spec.ts", "e2e/tests/scheduling/board.spec.ts", "e2e/tests/scheduling/day-view.spec.ts", "e2e/tests/scheduling/timeline.spec.ts", "e2e/tests/scheduling/support.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S3"
status: "done"
---

# T22 — E2E for the new model on every view, keyboard and axe; retire the obsolete overbooking/overlap specs; keep the 300 ms preview perf test

> Verify and release · layer `tests` · estimate L · blocked by T14, T16, T17, T18, T19, T20, T21 · ACs AC-01, AC-03, AC-04, AC-05, AC-06, AC-07, AC-09, AC-10, AC-11, AC-12, AC-13, AC-14, AC-19

## Why

Every AC with UI needs a browser proof; the old specs assert superseded behaviour.

## What

New `effort-allocations.spec.ts`: create by estimate (AC-01), split (AC-03), ripple push/pull (AC-04/05), past edit confirm (AC-06), holiday reflow (AC-07), drag + resize on weeks / week / day / projects with horizontal-only moves (AC-09–AC-11), create on timeline and day view (AC-12/13), project rows (AC-14), keyboard path (AC-19). Update `gestures-perf.spec.ts` to the new outcome table; delete or rewrite assertions in `board.spec.ts`, `day-view.spec.ts`, `timeline.spec.ts` about overbooking/overlap confirmations.

Files: `e2e/tests/scheduling/effort-allocations.spec.ts`, `e2e/tests/scheduling/gestures.spec.ts`, `e2e/tests/scheduling/gestures-perf.spec.ts`, `e2e/tests/scheduling/board.spec.ts`, `e2e/tests/scheduling/day-view.spec.ts`, `e2e/tests/scheduling/timeline.spec.ts`, `e2e/tests/scheduling/support.ts`

## Definition of Done

- [x] `pnpm test:e2e` passes the new spec with expectNoAxeViolations on each view, the perf spec asserts ≤ 300 ms per step on a 100-person × 4-week board, and no spec asserts an overbooking or time-overlap confirmation for work.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

—

### As implemented (T22)

- **Baseline → final.** Full `pnpm test:e2e` on `4cd165e`: 27 tests, 19 passed, 8 failed, 0 skipped (board AC-01/07/10; day-view AC-06, AC-11, AC-12; timeline AC-25, AC-27, AC-30, QS-7). After T22: 46 tests, 46 passed, 0 failed, 0 skipped. The perf spec reports p50 ≈ 7 ms, max ≈ 8 ms per step (budget 300 ms). The new spec passed twice in a row (`--repeat-each=2`).
- **New `effort-allocations.spec.ts` (20 tests).** For each of weeks, week, day (timeline), projects on weeks and projects on the week zoom: a plain horizontal drag that pushes the next allocation and leaves the one after a gap alone (AC-04, AC-09, AC-11); a right-edge resize, released off the row, that pulls the chain back (AC-05, AC-09, AC-10); the keyboard path (E then Escape, M + arrow + Enter, focus back on the bar) with axe before and during the preview (AC-19, QS-7). Plus: booking Mon 10:00 + 20 h with a title ends Wed 14:00 with no prompt (AC-01, AC-16, AC-18); booking inside an allocation splits it, with «Split» / «Split off from» history (AC-03); a change before today lists what moves, cancel keeps everything, confirm saves, and a past bar's keyboard drag asks the same (AC-06); adding a holiday shows «2 allocations of 1 person will move», moves the work and writes a «Reflowed» history entry (AC-07); and one row per project plus a leave row on weeks, week and day, with axe (AC-14).
- **Rewritten.** `board.spec`: booking 16 h into a 30 h week creates no prompt, and the queue makes room (40/40, then 6/40). `day-view.spec`: selected days over booked time split the queue (AC-03, AC-18); the read-only details show Start / End / Estimate; the own day and weeks views show project rows with titles (AC-15, AC-16); the audit no longer needs overbooked or booked-twice states. `timeline.spec`: a time range selected in a project row opens the form filled in and saves (AC-12); a working-day start change asks «Saving moves scheduled work» and lays the 8 h out again (AC-07); the own phone timeline is grouped by project. All seeds are start + estimate (`effortSeed`, which now takes `skip` and `title`). `hoursPerDay` and `weekdayShort` are removed.
- **Retired.** The overbooking confirmation (board), the «week overbooked on one day» test and the day-view overbooked-day warning, the timeline «booked twice» confirmation (AC-25), and the «outside working hours» block. None of these can come from a save any more (D-02, D-04, D-16).
- **Product bugs fixed (own `fix(web)` commits, unit tests).** (1) The details popover is a React portal inside `GestureBar`. Its pointerdown bubbled to the layer, which captured the pointer on the bar, read the release as a short press on the bar (closing the popover) and swallowed the click. As a result, a mouse click on Edit, History or Remove did nothing on the weeks board, the projects view and the timeline. The keyboard worked. (2) The own weeks' «My weeks» scroll region had nothing focusable (axe `scrollable-region-focusable`), so it now takes `tabIndex=0` like «My days».
- **Not a bug: the AC-27 500.** It came from the old date-range seed. The reflow repository refuses an allocation that is neither start + estimate nor leave, and no such rows can exist after release (ADR-0002). With an effort seed the save works.
- **Behaviour asserted as built (open owner questions).** The «Past weeks are view only» note shows on a past-started bar that can still be edited and dragged. Edit is hidden for an ended allocation, while History stays. A viewer's timeline details have no History. A working-day start change keeps an allocation's start when it follows a gap (only its layout changes), so a 4 h block at 09:00 does not move when the day starts at 08:00, and nothing is confirmed, although the hint says «Work from today on moves to the new hours». Not asserted: leave cannot be dragged on the timeline, the preview offset of a timeline bar that continues from an earlier day, and the by-project grids no longer show per-week cells, «Away · 2d» chips or «booked twice».
