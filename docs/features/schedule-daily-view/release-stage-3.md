# Stage 3 release runbook — time of day

How to release schedule-daily-view stage 3 (the daily time interval replaces the allocation rate, and employee records gain a working-day start) in one environment. Run it in **every** environment, previews included.

- Owner: Tech Lead
- Sources: [SAD §7 release sequence](./sad.md#7-deployment-view), [QG-4](./sad.md#10-quality-requirements), [§11 ADR-0003 precondition](./sad.md#11-risks-and-technical-debt), [data-model stage 3 release SQL](./data-model.md#stage-3-release-sql-runbook-not-a-migration), [ADR-0002](./adr/0002-store-daily-time-interval-as-minutes-on-segments-and-drop-the-rate.md), [ADR-0003](./adr/0003-replace-the-rate-without-converting-pre-production-allocations.md), [api-sync D-4](./contracts/api-sync-report.md#section-d--deferrals)
- Status: draft, waiting for Tech Lead review

## Contents

- [What changes](#what-changes)
- [Before you start](#before-you-start)
- [Step 0 — Guard (human decision)](#step-0--guard-human-decision)
- [Step 1 — Delete test allocations and legacy history](#step-1--delete-test-allocations-and-legacy-history)
- [Step 2 — Migrate](#step-2--migrate)
- [Step 3 — Deploy api, then web](#step-3--deploy-api-then-web)
- [Step 4 — QG-4 count check](#step-4--qg-4-count-check)
- [Step 5 — Re-seed demo data](#step-5--re-seed-demo-data)
- [If something goes wrong](#if-something-goes-wrong)

## What changes

Two drizzle-generated migrations in `@arv/migrations`, applied together by one `pnpm db:migrate` (drizzle-kit runs all pending migrations in one transaction):

| Migration | Change | Hand edit |
|---|---|---|
| `0006_scheduling_time_interval` | `scheduling.allocation_segments` gains `starts_at_minute`, `ends_at_minute` (nullable; null exactly for leave) and loses `rate_minutes`, `rate_period` | A guard `DO` block that raises an exception while any segment with `rate_period <> 'full-day'` exists (ADR-0003) |
| `0007_org_working_day_start` | `org.employee_records` gains `working_day_start_minute integer NOT NULL`, backfilled to 540 (09:00) by a one-shot default that the same migration drops | The one-shot `DEFAULT 540` and its `DROP DEFAULT` |

The change is **not additive**: it drops columns, and the allocation contract (`AllocationSegment`, `AllocationCreate`, `AllocationChange`) changes shape. There is no api version that accepts both shapes, so the api and the web go out back to back (step 3). This is acceptable only because scheduling holds no production data yet (ADR-0003). **Precondition:** stage 3 reaches production before any real allocation exists there.

The guard in 0006 only checks `allocation_segments`. It does not see `scheduling.allocation_history`, and it does not look at working-day lengths. Steps 0 and 1 cover both.

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test` and `pnpm test:integration` pass on the commit being released.
2. [ ] Use Neon's **direct** (non-pooled) URL for every SQL step and for `db:migrate`, never Hyperdrive. Run the SQL in `psql` or `pnpm db:studio`.
3. [ ] Check which migrations are pending:

   ```sh
   DATABASE_URL=<direct url> pnpm db:status
   ```

   - `0006_scheduling_time_interval` and `0007_org_working_day_start` pending: follow every step.
   - Both already applied (a local or preview database migrated earlier): the rate columns are gone, so the step 0 and step 1 queries that name `rate_period` fail. Run only the legacy-history count of step 1 (it reads JSON only, and must be 0; if it is not, run that step's history `DELETE` from the [legacy-only variant](#already-migrated-databases)), then steps 4 and 5.
   - Any other state (Changed, Missing file, only one of the two pending): stop and use the `db-migration-recovery` skill.

## Step 0 — Guard (human decision)

**Step 0 is a human decision. SQL can't make it.** The queries list what step 1 would delete; a person who knows the environment decides whether all of it is test data. In **production** a single allocation that is not test data **stops the release**: build the ADR-0003 fallback (expand → convert → contract) first, as SAD §11 requires.

```sql
-- 0.1  Allocations by kind. A leave allocation is a single 'full-day' segment.
SELECT (s.rate_period = 'full-day') AS leave, count(DISTINCT a.id) AS allocations, count(*) AS segments
FROM scheduling.allocations a
JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
GROUP BY 1;

-- 0.2  What step 1 deletes: every work allocation, with who and what it is for. Review the list.
--      (A cross-schema join is fine in a runbook; module code never does one.)
SELECT a.id, e.full_name, p.name AS project, p.type AS project_type,
       s.starts_on, s.ends_on, s.rate_minutes, s.rate_period, a.last_changed_at
FROM scheduling.allocations a
JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
LEFT JOIN org.employee_records e ON e.id = a.employee_id
LEFT JOIN projects.projects p ON p.id = a.project_id
WHERE s.rate_period <> 'full-day'
ORDER BY e.full_name, s.starts_on;

-- 0.3  Expected 0 rows: an allocation with segments of both kinds (leave can't become work).
SELECT allocation_id
FROM scheduling.allocation_segments
GROUP BY allocation_id
HAVING bool_or(rate_period = 'full-day') AND bool_or(rate_period <> 'full-day');

-- 0.4  Expected 0 rows: the segment kind disagrees with the project type. Step 1 tells leave from
--      work by rate_period, and step 4 by projects.type, so they must agree.
SELECT a.id, p.type AS project_type, s.rate_period
FROM scheduling.allocations a
JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
LEFT JOIN projects.projects p ON p.id = a.project_id
WHERE (p.type = 'leave') IS DISTINCT FROM (s.rate_period = 'full-day');

-- 0.5  Employee records whose working day would end after 24:00 once 0007 backfills a 09:00 start:
--      more than 900 minutes (15 h) a day, since 540 + 900 = 1440 (AC-27b).
--      This is the DoD query `contract_minutes::numeric / cardinality(working_days) > 900`, with a
--      guard against an empty working_days array (division by zero) and the name for the reviewer.
SELECT id, full_name, contract_minutes, working_days,
       contract_minutes::numeric / cardinality(working_days) AS daily_minutes
FROM org.employee_records
WHERE contract_minutes::numeric / NULLIF(cardinality(working_days), 0) > 900;

-- 0.6  The one-time import's lock (AC-32). A row here blocks the real import.
SELECT id, imported_by, allocations_created, created_at FROM scheduling.import_runs;
```

Decide, and write the answers down:

- [ ] **0.2:** every row is test data. In production, any row that is not → **stop**.
- [ ] **0.3 and 0.4** return no rows. If they do, fix those allocations by hand (or delete them as test data) before step 1, because step 1 and step 4 would classify them differently.
- [ ] **0.5:** for each record listed, either fix its contract hours or working days now (they are probably wrong: more than 15 h a day), or note a working-day start that keeps the day within 24:00 — at most `1440 − daily_minutes`, rounded down to a 15-minute step — to set in step 3. The start can't be set before step 2, because the column comes with 0007. Until it is set, such a record still takes unrelated edits, but every change to its start, contract hours or working days is refused with `working_day_ends_after_midnight`.
- [ ] **0.6:** in production, a run created by a test import must be deleted in step 1 (`DELETE FROM scheduling.import_runs;`) or the real import is refused. Records and projects a test import created are not touched by this runbook.

## Step 1 — Delete test allocations and legacy history

One transaction. History is kept only for leave allocations that survive: this also clears the history of already-removed allocations (it has no foreign key and outlives them), whose snapshots carry the old rate shape.

The legacy-history check matters on its own: migration 0006 checks only `allocation_segments`, and the history decoder (`modules/scheduling/src/infrastructure/history-snapshot.ts`) reads a legacy **leave** snapshot (`rateMinutes: null, ratePeriod: 'full-day'`) but refuses a legacy **work** one. A leftover work snapshot turns that allocation's history read into a 500.

```sql
BEGIN;

-- 1.1  Before: legacy work snapshots (any element whose ratePeriod is not 'full-day').
SELECT count(*) AS legacy_work_snapshots
FROM scheduling.allocation_history
WHERE jsonb_path_exists(coalesce(before_values, '[]'), '$[*] ? (@.ratePeriod != "full-day")')
   OR jsonb_path_exists(coalesce(after_values,  '[]'), '$[*] ? (@.ratePeriod != "full-day")');

-- 1.2  Delete every history entry except those of surviving leave allocations.
DELETE FROM scheduling.allocation_history h
WHERE h.allocation_id NOT IN (
  SELECT allocation_id FROM scheduling.allocation_segments WHERE rate_period = 'full-day'
);

-- 1.3  Delete the work allocations; their segments go with them (ON DELETE CASCADE).
DELETE FROM scheduling.allocations a
WHERE EXISTS (
  SELECT 1 FROM scheduling.allocation_segments s
  WHERE s.allocation_id = a.id AND s.rate_period <> 'full-day'
);

-- 1.4  Production only, when 0.6 found a test import run:
-- DELETE FROM scheduling.import_runs;

-- 1.5  After: both must be 0.
SELECT
  (SELECT count(*) FROM scheduling.allocation_segments WHERE rate_period <> 'full-day') AS work_segments,
  (SELECT count(*) FROM scheduling.allocation_history
    WHERE jsonb_path_exists(coalesce(before_values, '[]'), '$[*] ? (@.ratePeriod != "full-day")')
       OR jsonb_path_exists(coalesce(after_values,  '[]'), '$[*] ? (@.ratePeriod != "full-day")')
  ) AS legacy_work_snapshots;

COMMIT;   -- only when 1.5 shows 0 and 0; otherwise ROLLBACK and find out why
```

- [ ] 1.5 showed `work_segments = 0` and `legacy_work_snapshots = 0`, and the transaction committed.

### Already-migrated databases

Where 0006 is already applied, `rate_period` no longer exists. Count with 1.1 as is; if it is not 0, delete exactly those entries:

```sql
DELETE FROM scheduling.allocation_history
WHERE jsonb_path_exists(coalesce(before_values, '[]'), '$[*] ? (@.ratePeriod != "full-day")')
   OR jsonb_path_exists(coalesce(after_values,  '[]'), '$[*] ? (@.ratePeriod != "full-day")');
```

## Step 2 — Migrate

```sh
DATABASE_URL=<direct url> pnpm db:migrate
DATABASE_URL=<direct url> pnpm db:status
```

- [ ] `db:status` shows no pending or changed migrations; 0006 and 0007 are applied.
- If `db:migrate` fails with `stage 3: work allocation segments still exist; run SAD §7 release steps 0-1 first (ADR-0003)`, step 1 was skipped or incomplete. Nothing was applied (one transaction): go back to step 0.
- Any other failure: stop and use the `db-migration-recovery` skill.

From here until step 3 finishes, the running api still reads the dropped rate columns, so scheduling reads and saves fail. Keep the gap short.

## Step 3 — Deploy api, then web

```sh
pnpm --filter @arv/api run deploy
pnpm --filter @arv/web run deploy
```

`pnpm deploy` does both in this order. The api goes first because the web calls its new shapes.

- [ ] Both deployed.
- [ ] For each record noted in 0.5, set the working-day start in the employee record dialog (it needs `org:manage-employee-records`), or fix its hours. Re-run 0.5's check in its post-migration form, which must return no rows:

  ```sql
  SELECT id, full_name, working_day_start_minute,
         working_day_start_minute + contract_minutes::numeric / NULLIF(cardinality(working_days), 0) AS ends_at
  FROM org.employee_records
  WHERE working_day_start_minute + contract_minutes::numeric / NULLIF(cardinality(working_days), 0) > 1440;
  ```

- [ ] Smoke check in the browser: open the board's day view and a one-day timeline, book a work allocation with a time (for example 09:00–13:00), and open its history.

## Step 4 — QG-4 count check

Every count must be 0 ([QG-4](./sad.md#10-quality-requirements)). Leave is told from work by the project type, as the domain does.

```sql
-- 4.1  Segments: work without a valid interval, leave with one.
SELECT
  count(*) FILTER (WHERE p.type IS DISTINCT FROM 'leave'
                     AND (s.starts_at_minute IS NULL OR s.ends_at_minute IS NULL))       AS work_without_interval,
  count(*) FILTER (WHERE p.type = 'leave'
                     AND (s.starts_at_minute IS NOT NULL OR s.ends_at_minute IS NOT NULL)) AS leave_with_interval,
  count(*) FILTER (WHERE (s.starts_at_minute IS NULL) <> (s.ends_at_minute IS NULL))     AS half_set,
  count(*) FILTER (WHERE s.starts_at_minute >= s.ends_at_minute
                      OR s.starts_at_minute % 15 <> 0 OR s.ends_at_minute % 15 <> 0
                      OR s.starts_at_minute < 0 OR s.ends_at_minute > 1440)              AS invalid_interval
FROM scheduling.allocation_segments s
JOIN scheduling.allocations a ON a.id = s.allocation_id
LEFT JOIN projects.projects p ON p.id = a.project_id;

-- 4.2  No segment carries a rate: the rate columns are gone.
SELECT count(*) AS rate_columns
FROM information_schema.columns
WHERE table_schema = 'scheduling' AND table_name = 'allocation_segments'
  AND column_name IN ('rate_minutes', 'rate_period');

-- 4.3  No legacy work snapshot is left in the history.
SELECT count(*) AS legacy_work_snapshots
FROM scheduling.allocation_history
WHERE jsonb_path_exists(coalesce(before_values, '[]'), '$[*] ? (@.ratePeriod != "full-day")')
   OR jsonb_path_exists(coalesce(after_values,  '[]'), '$[*] ? (@.ratePeriod != "full-day")');
```

- [ ] 4.1, 4.2 and 4.3 are all 0. Record the result and the date per environment.

## Step 5 — Re-seed demo data

Demo and preview environments only; production gets real plans through the app (and the one-time import). There is no seed script: book the demo allocations again through the app, each with a time interval (for example 09:00–13:00 and 14:00–17:00), plus some leave and one deliberate overlap so the timeline shows its states. The spreadsheet import can't be used for this until its time-per-row format is decided (PRD §8, task T21).

- [ ] Demo data re-seeded; the day view and the timeline show it.

## If something goes wrong

- **Before step 2:** step 1 is one transaction; roll it back. Nothing else has changed.
- **Step 2 failed:** drizzle-kit applied nothing. Fix the cause and repeat step 2.
- **After step 2:** there is no schema rollback ([`.claude/rules/backend/db.md`](../../../.claude/rules/backend/db.md)). Fix forward with a new migration, and redeploy. Rolling the Workers back to a version that reads the rate does not work against the migrated database.
- **A history read answers 500 after the release:** run 4.3; a non-zero count means a legacy work snapshot survived. Delete it with the [already-migrated variant](#already-migrated-databases).
