---
id: T34
title: "Carry the hours behind overbooked days into the API and show them as in design V3 (availability chart, allocated/capacity, per-day hours over)"
layer: "ports"
deps: ["T12"]
acs: ["AC-06", "AC-07"]
files_hint: ["packages/contracts/src/scheduling/writes.ts", "packages/contracts/src/scheduling/reads.ts", "packages/contracts/src/org/errors.ts", "modules/scheduling/src/http/presenter.ts", "modules/scheduling/src/application/board.ts", "modules/org/src/http/presenter.ts", "apps/web/app/features/scheduling/components/overbooking-tables.tsx", "apps/web/app/features/scheduling/board.ts", "apps/web/app/features/org/components/capacity-impact-table.tsx", "apps/web/app/features/org/components/holiday-add-dialog.tsx"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "todo"
---

# T34 — Carry the hours behind overbooked days into the API and show them as in design V3

> Stage 1 — day view · layer `ports` (+ `ui`) · estimate L · blocked by T12 · ACs AC-06, AC-07

## Why

T12 named overbooked days everywhere, but it left out parts of design V3 because the API does not return the figures they need (T12 hand-back, 2026-11-26). [§8 warn-then-confirm](../sad.md#8-crosscutting-concepts), [AC-06, AC-07](../PRD.md#5-acceptance-criteria).

## What

1. **Availability chart in the allocation confirm** (artboards OverDay, OverDayWeek: «Availability · <name>» week bars). The scheduling impact (`ConfirmationRequired` details in `@arv/contracts/scheduling` writes) must split each week's allocated hours into existing hours and the hours of this allocation. Add the split in the presenter, then render the chart in `overbooking-tables.tsx`.
2. **«Allocated / capacity» column and per-day notes in the org confirms** (artboards EmployeeImpactDay, HolidayImpactDay). Examples: «Fri 27 Nov — no longer a working day, 8h booked». Today the org `ResourceWeekOver` contract has only `overMinutes` and dates. Add allocated and capacity minutes per week, plus capacity/allocated per overbooked day and the reason a day lost capacity, then render them in `capacity-impact-table.tsx`.
3. **Per-day hours over on board cells.** The design shows «Wed +8h». `BoardCell.overbookedDays` carries dates only, so the web shows «Over on Wed». Add the minutes over for each day to the board read, then change `cellView` in `apps/web/app/features/scheduling/board.ts`.
4. **Holiday confirm description.** Use the design copy, e.g. «lowers capacity in W52 for everyone who works Fridays».
5. **Make org `overbookedDays` required** in `packages/contracts/src/org/errors.ts`. Its comment says it stays optional until the web reads it (T12), and the web now reads it.

Every change is additive to the contracts, except item 5. Respect QG-2 redaction: per-day hours of other people must only reach callers who can already see them.

## Definition of Done

- [ ] Contract tests cover the new fields, and presenter tests check them for a week over by its total and a week over by one day only.
- [ ] Component tests: the allocation confirm renders the availability chart, with existing hours and this change's hours apart. The org confirms show allocated/capacity and a per-day note. A board cell reads «Wed +8h».
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean, plus `pnpm test:integration` if a port or presenter output changes shape.

## Notes

Follow-up to T12, which is done. This task touches the scheduling contracts that T16 rewrites (rate → time interval), so finish it before T16, or rebase T16 onto it. It shares `overbooking-tables.tsx` with T22, so they are serialized by files_hint.
