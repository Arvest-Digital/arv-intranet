# Release runbook — effort allocations

How to release schedule-effort-allocations in one environment: work allocations change from a date range with a daily time interval to a start + estimate + optional title, and their segments become the stored per-day layout. Run it in **every** environment, previews included.

- Owner: Tech Lead
- Sources: [BRIEF D-19](./BRIEF.md#3-decisions-interview-2026-11-28-owner), [ADR-0001](./adr/0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md), [ADR-0002](./adr/0002-replace-test-allocations-without-conversion.md), [T06 as implemented](./tasks/t06-migration-allocation-estimates.md#as-implemented-t06), the earlier [stage 3 runbook](../schedule-daily-view/release-stage-3.md) this one follows
- Status: draft, waiting for Tech Lead review

## Contents

- [What changes](#what-changes)
- [Before you start](#before-you-start)
- [Step 0 — Guard (human decision)](#step-0--guard-human-decision)
- [Step 1 — Delete test work allocations](#step-1--delete-test-work-allocations)
- [Step 2 — Migrate](#step-2--migrate)
- [Step 3 — Deploy api, then web](#step-3--deploy-api-then-web)
- [Step 4 — Count check](#step-4--count-check)
- [Step 5 — Re-seed demo data](#step-5--re-seed-demo-data)
- [If something goes wrong](#if-something-goes-wrong)

## What changes

One drizzle-generated migration in `@arv/migrations`, applied by `pnpm db:migrate`:

| Migration | Change | Hand edit |
|---|---|---|
| `0008_scheduling_effort_allocations` | `scheduling.allocations` gains `starts_on date`, `starts_at_minute integer`, `estimate_minutes integer`, `title varchar(200)` (all nullable, null exactly for leave); `scheduling.allocation_history` gains `split_of uuid` | Two statements before the generated `ALTER`s: a guard `DO` block that raises while any work allocation exists (a segment with `starts_at_minute IS NOT NULL`), and a `DELETE` of history entries whose snapshot holds a work segment (a time, or a legacy rate other than `full-day`) |

The change is **not additive**: the allocation contract changes shape (`AllocationTerms`, `AllocationSaveResult`, the person-row reads, the gesture table), and the new api's saves refuse a work row that has segments but no estimate as a defect. No api version accepts both shapes, so the api and the web go out back to back (step 3). This is acceptable only because scheduling holds no production data yet (ADR-0002). **Precondition:** this feature reaches production before any real work allocation exists there.

What the migration does and does not cover:

- The guard only **stops** a release that skipped step 1. SQL can't tell test data from real data, so a person decides in step 0 and deletes in step 1.
- The migration deletes work **history** itself (every snapshot with a time or a non-`full-day` rate). It keeps leave and its history: leave keeps its shape (BRIEF D-11), and the history decoder (`modules/scheduling/src/infrastructure/history-snapshot.ts`) reads old leave snapshots as well as new ones.
- No conversion: test work allocations are deleted and the environment is re-seeded with estimates (step 5).

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test` and `pnpm test:integration` pass on the commit being released.
2. [ ] Use Neon's **direct** (non-pooled) URL for every SQL step and for `db:migrate`, never Hyperdrive. Run the SQL in `psql` or `pnpm db:studio`.
3. [ ] Check which migrations are pending:

   ```sh
   DATABASE_URL=<direct url> pnpm db:status
   ```

   - Only `0008_scheduling_effort_allocations` pending: follow every step.
   - `0006_scheduling_time_interval` or `0007_org_working_day_start` pending as well: stage 3 of schedule-daily-view never reached this environment. **Stop**, release stage 3 first with its [runbook](../schedule-daily-view/release-stage-3.md) (through its step 4), then come back. Step 0 below reads `starts_at_minute`, which only exists after 0006.
   - `0008` already applied (a local or preview database migrated earlier): skip steps 0–2. Run step 4; if `work_without_terms` is not 0, a writer of the date range model stored work after the migration (possible on dev databases between T06 and T08). Delete it with the [already-migrated variant](#already-migrated-databases), then run steps 3–5 as needed.
   - Any other state (Changed, Missing file, Skipped): stop and use the `db-migration-recovery` skill.

## Step 0 — Guard (human decision)

**Step 0 is a human decision. SQL can't make it.** The queries list what step 1 would delete; a person who knows the environment decides whether all of it is test data. In **production** a single work allocation that is not test data **stops the release**: build the ADR-0002 fallback (expand → convert → contract) first.

```sql
-- 0.1  Allocations by kind. Leave has one whole-day segment with no time; work has a time.
SELECT (s.starts_at_minute IS NULL) AS leave, count(DISTINCT a.id) AS allocations, count(*) AS segments
FROM scheduling.allocations a
JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
GROUP BY 1;

-- 0.2  What step 1 deletes: every work allocation, with who and what it is for. Review the list.
--      (A cross-schema join is fine in a runbook; module code never does one.)
SELECT a.id, e.full_name, p.name AS project, p.type AS project_type,
       s.starts_on, s.ends_on, s.starts_at_minute, s.ends_at_minute, a.last_changed_at
FROM scheduling.allocations a
JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
LEFT JOIN org.employee_records e ON e.id = a.employee_id
LEFT JOIN projects.projects p ON p.id = a.project_id
WHERE s.starts_at_minute IS NOT NULL
ORDER BY e.full_name, s.starts_on;

-- 0.3  Expected 0 rows: an allocation with segments of both kinds.
SELECT allocation_id
FROM scheduling.allocation_segments
GROUP BY allocation_id
HAVING bool_or(starts_at_minute IS NULL) AND bool_or(starts_at_minute IS NOT NULL);

-- 0.4  Expected 0 rows: the segment kind disagrees with the project type. Step 1 and the guard
--      tell leave from work by the time, step 4 by projects.type, so they must agree.
SELECT a.id, p.type AS project_type, s.starts_at_minute
FROM scheduling.allocations a
JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
LEFT JOIN projects.projects p ON p.id = a.project_id
WHERE (p.type = 'leave') IS DISTINCT FROM (s.starts_at_minute IS NULL);

-- 0.5  The one-time import's lock (resource-scheduling AC-32). A row here blocks the real import.
SELECT id, imported_by, allocations_created, created_at FROM scheduling.import_runs;
```

Decide, and write the answers down:

- [ ] **0.2:** every row is test data. In production, any row that is not → **stop**.
- [ ] **0.3 and 0.4** return no rows. If they do, fix those allocations by hand (or delete them as test data) before step 1, because step 1 and step 4 would classify them differently.
- [ ] **0.5:** in production, a run created by a test import must be deleted in step 1 (1.3) or the real import is refused. Records and projects a test import created are not touched by this runbook.

## Step 1 — Delete test work allocations

One transaction. Leave allocations and their history stay. The migration (step 2) deletes the rest of the work history, including that of work allocations removed earlier.

```sql
BEGIN;

-- 1.1  Delete the history of the work allocations 1.2 deletes.
DELETE FROM scheduling.allocation_history h
WHERE h.allocation_id IN (
  SELECT allocation_id FROM scheduling.allocation_segments WHERE starts_at_minute IS NOT NULL
);

-- 1.2  Delete the work allocations; their segments go with them (ON DELETE CASCADE).
DELETE FROM scheduling.allocations a
WHERE EXISTS (
  SELECT 1 FROM scheduling.allocation_segments s
  WHERE s.allocation_id = a.id AND s.starts_at_minute IS NOT NULL
);

-- 1.3  Production only, when 0.5 found a test import run:
-- DELETE FROM scheduling.import_runs;

-- 1.4  After: must be 0 (the condition the migration's guard checks).
SELECT count(*) AS work_segments
FROM scheduling.allocation_segments WHERE starts_at_minute IS NOT NULL;

COMMIT;   -- only when 1.4 shows 0; otherwise ROLLBACK and find out why
```

- [ ] 1.4 showed `work_segments = 0`, and the transaction committed.

## Step 2 — Migrate

```sh
DATABASE_URL=<direct url> pnpm db:migrate
DATABASE_URL=<direct url> pnpm db:status
```

- [ ] `db:status` shows no pending or changed migrations; `0008_scheduling_effort_allocations` is applied.
- If `db:migrate` fails with `effort allocations: work allocations still exist; delete the test work allocations first (ADR-0002)`, step 1 was skipped or incomplete. Nothing was applied (drizzle-kit runs pending migrations in one transaction): go back to step 0.
- Any other failure: stop and use the `db-migration-recovery` skill.

The migration only adds nullable columns, so the running api keeps working on leave. Scheduling work saves and reads of the old version still use the date range shape; with no work left there is little to break, but keep the gap to step 3 short.

## Step 3 — Deploy api, then web

```sh
pnpm --filter @arv/api run deploy
pnpm --filter @arv/web run deploy
```

Use `run`: `pnpm deploy` without it is pnpm's own workspace deploy command, not the package script. `pnpm run deploy` at the root does both through turbo, api first (`@arv/web` depends on `@arv/api`, and the turbo `deploy` task depends on `^deploy`). The api goes first because the web calls its new shapes.

- [ ] Both deployed.
- [ ] Smoke check in the browser (edit-allocations): on the board, add a work allocation with a start date and time, an estimate and a title (for example Mon 10:00 + 20 h for someone working 09:00–17:00; the form shows the computed end «Wed 14:00» before saving, AC-01). Add a second one starting inside the first and see the first split around it (AC-03). Open the first one's history: `created`, then `split`.
- Drag and resize on every view, project rows on the weeks board, day view and timeline, and the reflow notices in the org dialogs are not part of this smoke check until T15–T19 and T21 land.

## Step 4 — Count check

Every count must be 0. Leave is told from work by the project type, as the domain does.

```sql
-- 4.1  Allocation terms: work has start + estimate, leave has none.
SELECT
  count(*) FILTER (WHERE p.type IS DISTINCT FROM 'leave'
                     AND (a.starts_on IS NULL OR a.starts_at_minute IS NULL OR a.estimate_minutes IS NULL)) AS work_without_terms,
  count(*) FILTER (WHERE p.type = 'leave'
                     AND (a.starts_on IS NOT NULL OR a.starts_at_minute IS NOT NULL
                          OR a.estimate_minutes IS NOT NULL OR a.title IS NOT NULL))              AS leave_with_terms,
  count(*) FILTER (WHERE a.estimate_minutes <= 0
                      OR a.starts_at_minute < 0 OR a.starts_at_minute > 1440)                     AS invalid_terms
FROM scheduling.allocations a
LEFT JOIN projects.projects p ON p.id = a.project_id;

-- 4.2  Segments: work has one laid-out day per segment with a valid time, never before its start;
--      leave has no time.
SELECT
  count(*) FILTER (WHERE p.type IS DISTINCT FROM 'leave'
                     AND (s.starts_on <> s.ends_on OR s.starts_at_minute IS NULL OR s.ends_at_minute IS NULL
                          OR s.starts_at_minute >= s.ends_at_minute
                          OR s.starts_at_minute < 0 OR s.ends_at_minute > 1440))                 AS work_segment_not_one_day,
  count(*) FILTER (WHERE p.type = 'leave'
                     AND (s.starts_at_minute IS NOT NULL OR s.ends_at_minute IS NOT NULL))        AS leave_segment_with_time,
  count(*) FILTER (WHERE p.type IS DISTINCT FROM 'leave'
                     AND (s.starts_on < a.starts_on
                          OR (s.starts_on = a.starts_on AND s.starts_at_minute < a.starts_at_minute))) AS segment_before_start
FROM scheduling.allocation_segments s
JOIN scheduling.allocations a ON a.id = s.allocation_id
LEFT JOIN projects.projects p ON p.id = a.project_id;

-- 4.3  The layout adds up: a work allocation's segments sum to its estimate, at most one per day;
--      a leave allocation has exactly one segment.
SELECT count(*) AS layout_mismatches FROM (
  SELECT a.id
  FROM scheduling.allocations a
  LEFT JOIN projects.projects p ON p.id = a.project_id
  LEFT JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
  WHERE p.type IS DISTINCT FROM 'leave'
  GROUP BY a.id, a.estimate_minutes
  HAVING coalesce(sum(s.ends_at_minute - s.starts_at_minute), 0) <> a.estimate_minutes
      OR count(s.allocation_id) <> count(DISTINCT s.starts_on)
) m;
SELECT count(*) AS leave_not_one_segment FROM (
  SELECT a.id FROM scheduling.allocations a
  JOIN projects.projects p ON p.id = a.project_id AND p.type = 'leave'
  LEFT JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
  GROUP BY a.id HAVING count(s.allocation_id) <> 1
) l;

-- 4.4  The queue never overlaps: no two work pieces of one person cross on a day.
SELECT count(*) AS overlapping_work_pieces
FROM scheduling.allocation_segments s1
JOIN scheduling.allocations a1 ON a1.id = s1.allocation_id
JOIN scheduling.allocations a2 ON a2.employee_id = a1.employee_id AND a2.id > a1.id
JOIN scheduling.allocation_segments s2 ON s2.allocation_id = a2.id AND s2.starts_on = s1.starts_on
WHERE s1.starts_at_minute IS NOT NULL AND s2.starts_at_minute IS NOT NULL
  AND s1.starts_at_minute < s2.ends_at_minute AND s2.starts_at_minute < s1.ends_at_minute;

-- 4.5  No legacy work snapshot is left in the history. New snapshots are JSON objects; legacy ones
--      are segment arrays, and only leave arrays (no time, or rate 'full-day') may remain.
SELECT count(*) AS legacy_work_snapshots
FROM scheduling.allocation_history
WHERE (jsonb_typeof(before_values) = 'array'
       AND jsonb_path_exists(before_values, '$[*] ? (@.startsAtMinute != null || @.ratePeriod != "full-day")'))
   OR (jsonb_typeof(after_values) = 'array'
       AND jsonb_path_exists(after_values, '$[*] ? (@.startsAtMinute != null || @.ratePeriod != "full-day")'));
```

- [ ] 4.1–4.5 are all 0. Record the result and the date per environment.
- **Run it again after step 5**, on the re-seeded data. Right after step 2 there is no work, so 4.1–4.4 pass trivially.
- A row in 4.3 can be legitimate only for a person whose employee record can never work (incomplete record, no working days): the layout had no time for part of the estimate, and the reads mark that rest needing attention. Fix the record, then change the allocation. Any other mismatch is a defect: stop and report it.

Verified on 2026-11-29 (T23) against a local Postgres 18 database migrated to `0008` and seeded through the real Worker (create with split and ripple, an estimate change, leave over work, a public holiday with reflow, a past create with `confirmPast`): 5 work allocations, 16 segments, history kinds `created`, `split`, `shifted`, `reflowed`, `changed`; every count 0. 4.3 reported 1 after one segment was shortened by hand inside a rolled-back transaction. Steps 0, 1 and 2 were run against a `0007`-shaped database with one work allocation, one leave and their history: the guard refused before step 1 and passed after it, and only the leave history survived.

### Already-migrated databases

Where `0008` is already applied and 4.1 shows `work_without_terms` above 0 (work rows written by the date range model after the migration), delete them and their history as test data:

```sql
BEGIN;

DELETE FROM scheduling.allocation_history
WHERE allocation_id IN (
  SELECT a.id FROM scheduling.allocations a
  JOIN scheduling.allocation_segments s ON s.allocation_id = a.id
  WHERE a.estimate_minutes IS NULL AND s.starts_at_minute IS NOT NULL
);

DELETE FROM scheduling.allocations a
WHERE a.estimate_minutes IS NULL
  AND EXISTS (SELECT 1 FROM scheduling.allocation_segments s
              WHERE s.allocation_id = a.id AND s.starts_at_minute IS NOT NULL);

COMMIT;
```

If 4.5 is not 0 afterwards, delete exactly those entries (the 4.5 condition as a `DELETE FROM scheduling.allocation_history WHERE …`).

## Step 5 — Re-seed demo data

Demo and preview environments only; production gets real plans through the app (and the one-time import). There is no seed script: `@arv/db/testing` holds test fixtures only, and fixtures never go into migrations (`.claude/rules/backend/db.md`).

Book the demo allocations again through the app (allocation dialog, T14): each with a start date and time, an estimate and, where useful, a title. Include one allocation inserted inside another (a split), a chain that ripples when an estimate grows, some leave over planned work (the work moves around it), and one change before today (confirmed in the past-change dialog). The spreadsheet import also takes start date, start time, estimate and title per row (T11), but it can run only once per environment (`scheduling.import_runs`), so use it only where its lock doesn't matter.

- [ ] Demo data re-seeded; the board, day view, timeline and own schedule show it.
- [ ] Step 4 run again on it: all 0.

## If something goes wrong

- **Before step 2:** step 1 is one transaction; roll it back. Nothing else has changed.
- **Step 2 failed:** drizzle-kit applied nothing. Fix the cause and repeat step 2.
- **After step 2:** there is no schema rollback (`.claude/rules/backend/db.md`). Fix forward with a new migration, and redeploy. Rolling the Workers back to a version that writes date range work does not work: a later roll-forward meets those rows as defects (clean them with the [already-migrated variant](#already-migrated-databases)).
- **A save, an allocation's detail or a gesture table answers 500 after the release** (`allocation … is neither start + estimate work nor leave`): run 4.1; a work row without terms survived (the board reads still draw it by its segments, so it can look fine there). Delete it with the [already-migrated variant](#already-migrated-databases).
- **A history read answers 500:** run 4.5; a legacy work snapshot survived. Delete it as described under the variant.

## T30 — joining split parts back (D-20, AC-23)

Two migrations, both additive, applied by `pnpm db:migrate` with the release that ships T30:

| Migration | What it does |
|---|---|
| `0010_scheduling_split_root` (drizzle-generated) | `scheduling.allocations` gains `split_root uuid` (nullable); `scheduling.allocation_history` gains `joined_into uuid` (nullable). |
| `0011_scheduling_split_root_backfill` (custom) | Sets `split_root` on every work allocation that history names as a split part (`allocation_history.split_of`), following `split_of` to the first allocation that was not split off. Touches nothing else; re-runnable (only rows with a null `split_root`). |

No allocation is changed by the release: the next save in a person's chain joins their neighbouring parts (owner ruling 2026-12-09). Lineage the 12-month history purge already removed cannot be recovered: such parts never join. A Worker rollback to a version before T30 keeps working (it ignores both columns), but parts it splits get no `split_root` until the backfill is run again.

## T32 — one allocation per day (D-22, AC-25; overtime D-08)

No migration; the contract change is additive (`AllocationMove.dayPart`, base 0.10.0). Stored allocations that span several days stay as they are until the next save in that person's chain, which cuts them into one allocation per day (parts of one split, history `split` and `created` via split) — the same «on the next save» path T30 used for joins (owner ruling 2026-12-11). A cut moves no time, so it never asks for the past-change confirmation by itself. A Worker rollback to a version before T32 keeps working: it reads per-day parts as ordinary split parts, and its next save in a chain may join same-split neighbours across days again (D-20 as it was).
