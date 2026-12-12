# Release runbook — planner-tracker, stage 1

A booking over midnight or several days is one allocation again, parts of a split join when they touch across days, and a day of a booking can be detached ([BRIEF](./BRIEF.md) D-01–D-03, AC-01–AC-09).

- Owner: Tech Lead
- Status: draft

## What changes

- **No migration.** Allocations that schedule-effort-allocations D-22 cut into one allocation per day are contiguous parts of one split. The next save in a person's chain joins them (history: kept part `joined`, the others `removed` via join). Nothing changes until then.
- **Contract 0.11.0, additive.** `AllocationTermsChange.detachDay`, `GestureStepKind` `detach` with the `date` query parameter on `getGestureOutcomes`, and the rule `detach_day_not_in_booking`. `AllocationMove.dayPart` is deprecated and never sent.
- **Deploy order:** api, then web. The old web ignores a missing `dayPart`, so it keeps working against the new api.

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration` and the scheduling e2e pass on the commit being released.

## Smoke check

1. Book by the clock Mon 22:00 + 3h. One bar pair, one allocation of 3 h.
2. Drag it to 21:00. Nothing of it stays on Tuesday.
3. Alt-drag one day of a three-day booking to another day. The other days stay put.

## Release notes

- A booking that runs past midnight or over several days is one booking again: drag any of its days to move it all.
- Alt-drag (or «Detach this day») moves a single day of a booking.
- Split parts that meet again join automatically, also across midnight and over the night.
- While you drag, the board outlines where everything else would move.
