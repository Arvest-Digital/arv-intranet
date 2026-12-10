# Release runbook — overtime

How to release overtime in one environment: a work allocation may be booked **by the clock** (evenings, weekends, public holidays, a shifted day), and the overbooked state reads «Overtime». Run it in **every** environment, previews included.

- Owner: Tech Lead
- Sources: [BRIEF](./BRIEF.md) (D-01–D-06, AC-01–AC-13, §7 «As built»), [ADR-0001](./adr/0001-lay-out-by-the-clock-in-the-queue.md), [delta contract](./contracts/openapi.yaml)
- Status: draft, waiting for owner review of the [release notes](#release-notes)

## Contents

- [What changes](#what-changes)
- [Before you start](#before-you-start)
- [Step 1 — Migrate](#step-1--migrate)
- [Step 2 — Deploy api, then web](#step-2--deploy-api-then-web)
- [Step 3 — Smoke check](#step-3--smoke-check)
- [If something goes wrong](#if-something-goes-wrong)
- [Release notes](#release-notes)

## What changes

- **One migration, additive.** `0012_scheduling_by_clock.sql` (drizzle-generated): `ALTER TABLE "scheduling"."allocations" ADD COLUMN "by_clock" boolean DEFAULT false NOT NULL;`. Every existing allocation reads as ordinary work; nothing is laid out again.
- **Contract: additive.** `byClock` on create, change and the layout preview; `byClock` on `AllocationBar` and `WorkAllocationDetail` (always sent), on `AllocationMove` and `HistorySpan` (only when true); a new rule `ends_after_midnight` under `scheduling.invalid_allocation`. Folded into [the base contract](../resource-scheduling/contracts/openapi.yaml) 0.8.0.
- **Overbooking rule unchanged**, names unchanged (`overbooked`, `overbookedDays`); the web copy reads «Overtime». A one-day piece now counts on weekends and public holidays too, so work booked there reads Overtime.

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration` and `pnpm test:e2e` pass on the commit being released.
2. [ ] `DATABASE_URL=<direct url> pnpm db:status` shows `0012_scheduling_by_clock` as the only pending migration. Anything else pending belongs to another release, so finish that one first; on a Changed, Skipped or Missing file use the `db-migration-recovery` skill.
3. [ ] Use Neon's **direct** (non-pooled) URL for `db:migrate` and `db:status`, never Hyperdrive.

## Step 1 — Migrate

```sh
DATABASE_URL=<direct url> pnpm db:migrate
DATABASE_URL=<direct url> pnpm db:status
```

`db:status` now shows nothing pending. The old api runs fine on the new column (it never reads it, and inserts get the default), so the migration may go out any time before step 2.

## Step 2 — Deploy api, then web

```sh
pnpm --filter @arv/api run deploy
pnpm --filter @arv/web run deploy
```

Api first: only the new api honours `byClock` and answers `ends_after_midnight`. The old web keeps working against the new api (every field is additive) but can't book by the clock. Keep the gap between the two deploys short.

- [ ] Both deployed.

## Step 3 — Smoke check

In the browser, with someone on 40h over 5 days from 09:00 and no plans on the chosen days:

- [ ] Book Mon 09:00 + 9h, then Mon 18:00 + 3h with «Any time (outside working hours)» ticked: the second ends Mon 21:00 and carries the clock mark; Monday reads «Overtime · 12/8 · +3h over», the week reads Overtime naming Monday.
- [ ] Mon 22:00 + 3h ticked: the form says it must end by 24:00 and save is disabled.
- [ ] Remove the test allocations.

## If something goes wrong

- **A by-the-clock save lays out over the window, or is refused:** the web is newer than the api. Deploy the api.
- **Rolling back:** roll back the web first, then the api. The column stays (no down migration). The old api ignores it: by-clock allocations keep their stored pieces until a save or an event next touches that person's queue, which then lays them out over the window as ordinary work. Roll forward rather than stay back.

## Release notes

Draft for the owner to review before it goes out.

### For planners

- **Book work at any time.** Tick «Any time (outside working hours)» in the allocation form to book a release evening, a Saturday or a shifted day (15:00–20:00). The work is laid out by the clock on its start day and must end by 24:00. Selecting time outside working hours on the timeline ticks it for you. Such bars carry a small clock mark.
- **It stays in the queue.** If the work before it grows, a by-the-clock allocation moves with the chain and is laid out by the clock from its new start, so it may land inside working hours again.
- **«Overbooked» now reads «Overtime».** Same rule: a day over its working hours (more than 9h for an 8h day), any work on a weekend, holiday or leave day, or a week over its hours. A shifted day within its hours doesn't read Overtime.

### For employees

- On My Schedule you can book your own work by the clock the same way, for example an evening or a shifted day.

## D-07 follow-up (2026-12-10): by the clock by default, no midnight limit

- **No migration.** The column default stays `false`: existing rows, db seeds and imported rows stay ordinary. Only the api create (and its layout preview) reads a missing `byClock` as `true`.
- **Contract 0.9.0.** `AllocationTerms.byClock` documented `default: true`; `ends_after_midnight` removed from `AllocationTermsRule` (no client depends on it after this web).
- **Order: web first, then api.** The new web always sends `byClock` on create (`false` when «Any time» is unticked), which the old api accepts. The old web leaves `byClock` out when unticked, so against the new api its ordinary bookings would be booked by the clock; keep the gap short or ship both together.
