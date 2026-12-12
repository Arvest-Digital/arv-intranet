---
id: T02
title: "Detach a day of a booking: reflow `detach`, change command, gesture outcomes, contract (D-03, AC-08)"
layer: "domain"
deps: ["T01"]
acs: ["AC-08"]
files_hint: ["modules/scheduling/src/domain/reflow.ts", "modules/scheduling/src/domain/effort-allocation.ts", "modules/scheduling/src/domain/gesture-outcomes.ts", "modules/scheduling/src/application/", "modules/scheduling/src/http/", "packages/contracts/src/scheduling/"]
owner: "TBD lead"
estimate: "L"
stage: "S1"
status: "review"
---

# T02 — Detach a day (D-03, AC-08)

## What

- Reflow operation `{ kind: 'detach'; id; date; start }`. The piece of `id` on `date` becomes a new part of the split (`createdBySplit`), inserted at `start` like a move: it splits what it lands in and pushes what follows. The pieces before `date` stay with `id`. The pieces after `date` become another new part at their stored place. Nothing is pulled into the detached day: its own old time is never vacated time for the join (the `meet` rule already excludes the parts' own pieces).
- The change command takes `detachDay: IsoDate` with a new start. It refuses a date where the allocation has no piece, and an allocation with one piece (that is a move).
- Gesture outcomes: kind `detach` with `date`, steps like a move of that piece.
- Contract (additive): `AllocationTermsChange.detachDay?`, `GestureKind` `detach`, `date` query param on gesture outcomes. Bump the base contract minor version.

## Definition of Done

- [ ] Domain and application tests for AC-08 (ordinary and by-clock over midnight).
- [ ] Integration test through HTTP.
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean.
