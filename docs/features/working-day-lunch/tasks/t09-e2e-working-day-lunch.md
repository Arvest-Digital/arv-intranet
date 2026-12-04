---
id: T09
title: "E2E: full day to 18:00, part day, resize across the half, free time and leave on the timeline, org working hours"
layer: "tests"
deps: ["T07", "T08"]
acs: ["AC-01", "AC-02", "AC-03", "AC-06", "AC-07", "AC-09", "AC-10"]
files_hint: ["e2e/tests/scheduling/timeline.spec.ts", "e2e/tests/scheduling/day-view.spec.ts", "e2e/tests/scheduling/effort-allocations.spec.ts", "e2e/tests/scheduling/gestures.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "todo"
---

# T09 — E2E: full day to 18:00, part day, resize across the half, free time and leave on the timeline, org working hours

> layer `tests` · estimate M · blocked by T07, T08 · ACs AC-01, AC-02, AC-03, AC-06, AC-07, AC-09, AC-10

## Why

BRIEF AC-01–AC-10 end to end, and the existing specs assert 09:00–17:00.

## What

Update the 17:00 assertions in the scheduling specs; add: a full day ends 18:00 and reads 8h, a part day ends 16:00 for 6h, resize across 13:00–14:00, a fully booked day without free time, leave filling 09:00–18:00, org record showing 09:00–18:00.

Files: `e2e/tests/scheduling/timeline.spec.ts`, `e2e/tests/scheduling/day-view.spec.ts`, `e2e/tests/scheduling/effort-allocations.spec.ts`, `e2e/tests/scheduling/gestures.spec.ts`

## Definition of Done

- [ ] `pnpm test:e2e` clean with the 17:00 assertions updated.
- [ ] `pnpm test:all` clean
