---
id: T01
title: "One booking over days and midnight: drop the per-day cut, join parts that touch across days (D-01, D-02)"
layer: "domain"
deps: []
acs: ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05", "AC-06", "AC-07"]
files_hint: ["modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/gesture-outcomes.ts", "modules/scheduling/src/domain/effort-allocation.ts", "modules/scheduling/src/http/presenter.ts", "packages/contracts/src/scheduling/reads.ts", "apps/web/app/features/scheduling/routes/board-actions.ts"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "review"
---

# T01 — One booking over days and midnight (D-01, D-02)

## Why

BRIEF F-1–F-3: D-22 cut a booking into one allocation per day, and parts join only within one day, so a booking over midnight falls apart and never comes back together (requirement 3).

## What

- `reflow.ts`: remove `cutIntoDays`, so a layout keeps every day piece on one allocation. Fixed blocks still split around them (`layAround`), as before D-22.
- `joinNeighbours.meet`: drop the same-date condition. Parts of one split meet when no free time lies between them in the later part's own time (clock or working), with the vacated time of this save counted as not free (S-6, until stage 2). 24:00 of one day touches 00:00 of the next.
- `joinPair`: the kept part takes the whole estimate of the later one, with no «only what lands on that day» trim.
- The manual-pull day rule stays (BRIEF defaults) until stage 2.
- `gesture-outcomes.ts` `stepOf` and `effort-allocation.ts` `writesOf`: no day parts any more. Remove the `dayPart` logic. The contract keeps `AllocationMove.dayPart` optional, deprecated in its doc comment, and never sent. The web filter on it stays harmless.
- Tests: `day-cut.test.ts` becomes `one-booking.test.ts` (AC-01–AC-07 in the domain). Update domain, application, integration and e2e expectations that assumed D-22.

## Definition of Done

- [ ] Domain tests for AC-01–AC-07. The no-overlap property no longer asserts one day per allocation.
- [ ] Application, integration and e2e expectations follow D-01/D-02.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean.
