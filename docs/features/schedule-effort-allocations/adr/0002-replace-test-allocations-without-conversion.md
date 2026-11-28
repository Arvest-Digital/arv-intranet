---
status: Accepted
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-11-28"
feature_size: L
stage: "04-05"
ticket: "BRIEF D-19 (docs/features/schedule-effort-allocations/BRIEF.md)"
---

# 0002 — Replace test work allocations without converting them, behind the same guard as schedule-daily-view

- **Status:** Accepted
- **Date:** 2026-11-28
- **Deciders:** dmitro.b (author / owner) in the follow-up interview of the 2026-11-28 review round

## Context

[ADR-0001](./0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md) replaces the date range + daily interval of a work allocation with a start + estimate + optional title, and turns `allocation_segments` into the stored per-day layout. Existing work allocations have the old shape: segments with `starts_on`/`ends_on` and a daily `starts_at_minute`/`ends_at_minute` ([schedule-daily-view ADR-0002](../../schedule-daily-view/adr/0002-store-daily-time-interval-as-minutes-on-segments-and-drop-the-rate.md)). Converting them would mean picking a start and summing an estimate per allocation, re-laying it out over working time (which needs `org` data, so it can't be a cross-schema SQL migration), and resolving the overlaps the old model allowed into a queue.

Scheduling still holds no production data. The owner confirmed in the interview that every existing allocation is test data (D-19), as at stage 3 of schedule-daily-view ([ADR-0003](../../schedule-daily-view/adr/0003-replace-the-rate-without-converting-pre-production-allocations.md)).

## Decision drivers

- BRIEF D-19: «Test data. Delete and re-seed, using the same guard pattern as schedule-daily-view ADR-0003. No conversion.»
- Repo ADR 0001: no queries across module schemas.
- Migrations are drizzle-generated; the only hand edit is a prepended guard (epic risks, T06).
- Leave keeps its shape (D-11): a whole-day date range.

## Considered options

1. **No conversion, guarded delete.**
   - The drizzle-generated migration for the new shape (T06) gets a guard `DO` block prepended. It raises an exception while any work allocation exists, the same pattern as `0006_scheduling_time_interval` (schedule-daily-view ADR-0003).
   - Before migrating, a release runbook lists the work allocations to delete, a person decides that all of it is test data (a human step 0, as in [release-stage-3.md](../../schedule-daily-view/release-stage-3.md)), and test work allocations and their history are deleted.
   - Leave allocations stay, and the snapshot decoder reads both old and new leave history snapshots (T06).
   - Environments are re-seeded with start + estimate allocations.
2. **Expand → convert → contract.** An additive migration adds start, estimate and title. An idempotent conversion use case in `scheduling` reads working time through `OrgApi`, derives start and estimate from each allocation's segments, resolves overlaps into a queue, writes `converted` history entries and gives planners a dry-run report. A contracting migration then drops the old columns.

## Decision outcome

**Chosen:** Option 1, as decided in D-19. With no production data, the conversion would only rewrite test rows. Its machinery would be built and then thrown away: the use case, a history kind, an overlap-resolution policy for the old overlaps, the dry-run report and a two-step migration. Option 2 is the fallback if real work allocations reach production first.

## Consequences

**Positive**
- No irreversible data transformation and no policy for turning an old overlap into a queue order.
- One drizzle-generated migration with one hand edit (the guard). The non-additive contract change is acceptable (epic risks).

**Negative**
- **Precondition:** no real work allocation may be entered in production before this feature is deployed there. The guard stops the migration if one exists, and step 0 of the runbook stops the release. If the precondition breaks, Option 2 must be built first.
- Test and demo work allocations in every environment, previews included, are lost and must be re-seeded with estimates (T23).
- The api and the web ship back to back, because no api version accepts both shapes (T23).

**Neutral**
- Leave allocations and their history survive, so the history decoder must read old leave snapshots as well as new ones.

## Links

- Brief: [../BRIEF.md](../BRIEF.md) §3 D-11, D-19; §5
- Tasks: [../tasks/_epic.md](../tasks/_epic.md) T06, T23
- Related ADR: [0001](./0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md), [schedule-daily-view ADR-0003](../../schedule-daily-view/adr/0003-replace-the-rate-without-converting-pre-production-allocations.md)
