---
id: T06
title: "E2E: full day to 18:00, 9h day display, leave and free time on the timeline, gestures to the window end, org working hours"
layer: "tests"
deps: ["T05"]
acs: ["AC-01", "AC-02", "AC-04", "AC-05", "AC-07", "AC-08", "AC-10"]
files_hint: ["e2e/tests/scheduling/support.ts", "e2e/tests/scheduling/timeline.spec.ts", "e2e/tests/scheduling/day-view.spec.ts", "e2e/tests/scheduling/board.spec.ts", "e2e/tests/scheduling/effort-allocations.spec.ts", "e2e/tests/scheduling/gestures.spec.ts", "e2e/tests/scheduling/gestures-perf.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "todo"
---

# T06 — E2E: full day to 18:00, 9h day display, leave and free time on the timeline, gestures to the window end, org working hours

> layer `tests` · estimate M · blocked by T05 · ACs AC-01, AC-02, AC-04, AC-05, AC-07, AC-08, AC-10

## Why

BRIEF AC-01–AC-10 end to end; the scheduling specs assert 09:00–17:00 today.

## What

Update the 17:00 assertions in the scheduling specs and `support.ts`. Add: «Mon 09:00 + 10h» ends Tue 10:00 and Mon reads 9/8 without the overbooked mark (C2); leave fills 09:00–18:00; a timeline selection 09:00–18:00 offers 9h; a resize to the day end on the day view gives 9h; the org record shows 09:00–18:00; a start that ends after 24:00 with the hour is refused.

Files: `e2e/tests/scheduling/support.ts`, `e2e/tests/scheduling/timeline.spec.ts`, `e2e/tests/scheduling/day-view.spec.ts`, `e2e/tests/scheduling/board.spec.ts`, `e2e/tests/scheduling/effort-allocations.spec.ts`, `e2e/tests/scheduling/gestures.spec.ts`, `e2e/tests/scheduling/gestures-perf.spec.ts`

## Definition of Done

- [ ] `pnpm test:e2e` clean with the 17:00 assertions updated.
- [ ] `pnpm test:all` clean
