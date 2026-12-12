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

---

# Stage 2 — anchor and «follows»

## What changes

- **One migration, additive.** `0013_scheduling_anchor.sql` (drizzle-generated) adds the nullable columns `anchor_on`, `anchor_at_minute` and `follows` to `scheduling.allocations`. Existing rows keep NULL: their start counts as the anchor, and «follows» is inferred from contact with the work before them until they are next written.
- **Contract 0.12.0, additive.** `follows` and `pushedMinutes` on bars and the detail, and `follows` on a change.
- **Behaviour:** pushed work returns to where it was put. Work placed right after other work follows it both ways, across the night too. The old rule «a manual pull never crosses a day» is gone.

## Steps

1. `DATABASE_URL=<direct url> pnpm db:migrate`, then `pnpm db:status` shows nothing pending. The old api ignores the new columns.
2. Deploy api, then web.
3. Smoke check: move A over B so B is pushed, then move A back. B returns to its place.
