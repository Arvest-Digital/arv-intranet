---
id: T32
title: "One allocation per day: cut what runs past a day into split parts (D-22, AC-25; overtime D-08)"
layer: "domain"
deps: ["T31"]
acs: ["AC-03", "AC-05", "AC-23", "AC-24", "AC-25"]
files_hint: ["modules/scheduling/src/domain/layout.ts", "modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/gesture-outcomes.ts", "modules/scheduling/src/domain/day-cut.test.ts", "apps/api/test/integration/scheduling/", "e2e/tests/scheduling/"]
owner: "TBD lead"
estimate: "L"
stage: "S4"
status: "in-progress"
---

# T32 — One allocation per day (D-22, AC-25; overtime D-08)

> layer `domain` · estimate L · after T31 · ACs AC-03, AC-05, AC-23, AC-24, AC-25 · decisions D-22, D-20 (amended), overtime D-08

## Why

Owner, 2026-12-11: «Я думаю что нам стоит резать аллокации если они вылазят за пределы дня». Since overtime D-07 every new booking is by the clock and its start day ran to 24:00, so a 20 h booking from 09:00 filled Monday until midnight. Rulings of 2026-12-11 (options shown in the session):

1. Where to cut: every later day becomes its own allocation (D-22). The by-clock start day still runs to 24:00 (overtime D-07, D-08): caps at the window's end (broke the shifted day, AC-02) and at a window's length (9 h, «лимит на 9 часов в день нам не подходит») were tried the same day and dropped.
2. Join (D-20): **only within one day**.
3. A push over the day end: **cut again** (B Tue 09–18 pushed 2 h → B Tue 11–18 + B′ Wed 09–11).
4. Old data: **cut on the next save** in the person's chain, no data migration.
5. A shrink or removal on one day: **a manual pull never crosses a day**; later days keep their place (otherwise D-20 refilled the shortened day from the next day's part). Events (`recalculate`) pull as before.
6. After 24:00 (overtime D-09, owner): a by-clock allocation goes on from 00:00 of the next open day, pushing what is there and joining a part of its own split there.
7. Join on contact (owner, 2026-12-11: «Давай клеить задачи на пересечении»): parts of a split join only when they touch, or when the time between them on that day was vacated by this save (S-6 still joins); free time keeps them apart, so a Tuesday 10:00 part is not pulled to 00:00 by a Monday night booking growing into Tuesday.

## What (as built so far)

- `reflow.ts`:
  - `cutIntoDays`, the last step of every reflow: an allocation with pieces on more than one day (not a fixed block; under a floor, none with a piece before it) becomes one allocation per day — the first keeps id and start; later days are `createdBySplit` parts (`splitOf`, `splitRoot`, mode kept). A cut changes no time: every part reports the original's `touchesPast`.
  - `joinNeighbours` joins only parts that meet (`meet`: same day, touching or only vacated time between); `joinPair` takes only what lands on that day, the rest stays with the later part (same id, `shifted`), which is then not joined away.
  - `ripple`: a manual pull stops at the day boundary (`mode.relayoutAll || bStart.date === oldEnd.date`).
- `gesture-outcomes.ts` `stepOf`: a step's (and the layout preview's) end and estimate include the day parts the save cuts off the own allocation; they are still listed as moves (`created`).
- `effort-allocation.ts` `writesOf`: a `createdBySplit` write whose `splitOf` is the operation's own allocation carries `dayPart: true`; `stepOf` reads it. A sibling of the split that the same save joined into the booking (same day) is subtracted from the step's estimate, so saving the step's estimate books what was asked (found by e2e: a 1 h resize previewed 8h → 10h).
- Contract, additive: `AllocationMove.dayPart` (optional `true`); base contract 0.10.0. The presenter sets it; the web (`routes/board-actions.ts`, `gesture.ts`) counts day parts as the booking — the saved dialog's end and estimate, the form's «N other allocations move», the gesture preview's moves — not as moved allocations (found by e2e: «2 other allocations move» for a 20 h booking).
- No migration.

## Definition of Done

- [x] Domain tests: `day-cut.test.ts`; the no-overlap property also checks one day per allocation.
- [x] Existing domain, application, integration (1351/1351) tests updated to the rulings.
- [x] Integration (1351) and scheduling e2e (60) updated; `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean, e2e run for `tests/scheduling` only.
- [x] Release note and `CONTEXT.md` glossary.
