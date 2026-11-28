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
status: "todo"
---

# T22 — E2E for the new model on every view, keyboard and axe; retire the obsolete overbooking/overlap specs; keep the 300 ms preview perf test

> Verify and release · layer `tests` · estimate L · blocked by T14, T16, T17, T18, T19, T20, T21 · ACs AC-01, AC-03, AC-04, AC-05, AC-06, AC-07, AC-09, AC-10, AC-11, AC-12, AC-13, AC-14, AC-19

## Why

Every AC with UI needs a browser proof; the old specs assert superseded behaviour.

## What

New `effort-allocations.spec.ts`: create by estimate (AC-01), split (AC-03), ripple push/pull (AC-04/05), past edit confirm (AC-06), holiday reflow (AC-07), drag + resize on weeks / week / day / projects with horizontal-only moves (AC-09–AC-11), create on timeline and day view (AC-12/13), project rows (AC-14), keyboard path (AC-19). Update `gestures-perf.spec.ts` to the new outcome table; delete or rewrite assertions in `board.spec.ts`, `day-view.spec.ts`, `timeline.spec.ts` about overbooking/overlap confirmations.

Files: `e2e/tests/scheduling/effort-allocations.spec.ts`, `e2e/tests/scheduling/gestures.spec.ts`, `e2e/tests/scheduling/gestures-perf.spec.ts`, `e2e/tests/scheduling/board.spec.ts`, `e2e/tests/scheduling/day-view.spec.ts`, `e2e/tests/scheduling/timeline.spec.ts`, `e2e/tests/scheduling/support.ts`

## Definition of Done

- [ ] `pnpm test:e2e` passes the new spec with expectNoAxeViolations on each view, the perf spec asserts ≤ 300 ms per step on a 100-person × 4-week board, and no spec asserts an overbooking or time-overlap confirmation for work.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

—
