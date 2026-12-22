# Release runbook — scheduling (branch `fix/owner-findings`)

How to release the scheduling work on this branch to one environment. It replaces the per-stage release notes of SEA (joins and per-day parts), OT and PT, which described intermediate states that never shipped and contradict the final code.

- Owner: Tech Lead
- Status: pending; not run in any environment yet.
- What ships: split parts joined back and «remove all parts» (SEA), work by the clock and Overtime (OT), one booking across days, anchors and «follows», the hour scale, the «now» line, logged time, Day by projects and the project filter (PT). Rules: [scheduling/rules.md](../features/scheduling/rules.md); views: [scheduling/views.md](../features/scheduling/views.md).

## What changes

`main` ends at migration `0009_projects_members`. This branch adds five migrations, all additive, applied by `pnpm db:migrate`:

| Migration | Change |
|---|---|
| `0010_scheduling_split_root` | `allocations.split_root uuid`, `allocation_history.joined_into uuid` (nullable) |
| `0011_scheduling_split_root_backfill` | Custom SQL: sets `split_root` on work allocations that history names as split parts (follows `allocation_history.split_of` to the first unsplit allocation). Changes nothing else; re-runnable (only rows with a null `split_root`) |
| `0012_scheduling_by_clock` | `allocations.by_clock boolean NOT NULL DEFAULT false` |
| `0013_scheduling_anchor` | `allocations.anchor_on date`, `anchor_at_minute integer`, `follows boolean` (nullable) |
| `0014_scheduling_time_entries` | New table `scheduling.time_entries` (logged time), foreign key to `allocations.id` with no cascade |

The contract changes are additive: a request without `byClock` books ordinary work, so the old web keeps working against the new api. No permission is added or renamed. No stored allocation is laid out again at release: parts are joined and the new rules apply on the next save or event in that person's chain.

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration` and `pnpm test:e2e` pass on the commit being released.
2. [ ] Use Neon's **direct** (non-pooled) URL for `db:status`, `db:migrate` and any SQL, never Hyperdrive.
3. [ ] Check where the environment stands:

   ```sh
   DATABASE_URL=<direct url> pnpm db:status
   ```

   - Pending are exactly `0010`–`0014`: go to step 1.
   - `0009_projects_members` is pending too: own-schedule-editing has not reached this environment. Follow every step, including step 3.
   - `0006`, `0007` or `0008` is pending: see [Environments at 0007 or earlier](#environments-at-0007-or-earlier) first.
   - Changed, Skipped or Missing file: stop and use the `db-migration-recovery` skill.
4. [ ] `COMPANY_TIME_ZONE` is set in `apps/api/wrangler.jsonc` (`Europe/Kyiv`); «today», weeks and the «now» line are taken in it. Nothing to do unless the company moves, but confirm a deploy does not override it.
5. [ ] If step 3 applies, know who will add project members: at least one holder of `projects:manage-projects`.

## Step 1 — Migrate

```sh
DATABASE_URL=<direct url> pnpm db:migrate
DATABASE_URL=<direct url> pnpm db:status   # nothing pending
```

The running api ignores the new columns and table, so the migration can go out any time before step 2.

## Step 2 — Deploy api, then web

```sh
pnpm --filter @arv/api run deploy
pnpm --filter @arv/web run deploy
```

Api first: the new web reads fields the old api does not send. The new api is safe under the old web. Keep the gap short.

## Step 3 — Add project members (only if `0009` was pending)

Project membership starts empty, and an employee can create work only on projects they are a member of ([access.md](../features/scheduling/access.md#project-membership)). Until members are added, employees can still move, resize and remove their own work, but «New allocation» on My schedule offers no project.

A manage-projects holder opens **Schedule → Projects**, then **Members** on each open client, internal, bench or training project, and adds people. Leave projects have no members. A starting list of who already has work where (read-only; it joins three module schemas, which the app never does):

```sql
BEGIN READ ONLY;
SELECT p.name AS project, e.full_name AS employee
FROM scheduling.allocations a
JOIN projects.projects p ON p.id = a.project_id
JOIN org.employee_records e ON e.id = a.employee_id
WHERE p.type <> 'leave'
  AND (p.close_date IS NULL OR p.close_date >= current_date)
GROUP BY p.name, e.full_name
ORDER BY p.name, e.full_name;
ROLLBACK;
```

## Step 4 — Smoke check

As a planner, on the Days view:

1. [ ] Book work Monday 10:00 with a 20 h estimate: one booking, laid out over the working window (09:00–18:00 at 40 h / 5 days) across several days.
2. [ ] Drag it into the evening on Days or Day: it is saved by the clock and labelled so; drag it back inside the window: ordinary again.
3. [ ] Book more work on the same day: the queue moves the later work; the toast names what moved.
4. [ ] On Day, the «now» line shows on today; start the timer on a booking, stop it, and see the logged time.
5. [ ] Day by projects (`view=project`) and the project filter work.
6. [ ] As an employee (no permissions, linked login) on desktop: create work on a member project; on a phone the views are read-only.

## Rollback

- There is no schema rollback; fix forward with a new migration.
- The Workers can be rolled back: every column is nullable or defaulted, and an older api ignores `time_entries`. Caveat: an older api does not delete logged time, so removing an allocation that has logged time fails on the foreign key until the new api is back.
- After a rollback of the api to a version before split lineage, parts it splits get no `split_root`. When rolling forward again, re-run the backfill by hand (drizzle will not re-apply it; it only fills rows with a null `split_root`):

  ```sh
  psql "<direct url>" -f packages/migrations/drizzle/0011_scheduling_split_root_backfill.sql
  ```

- Lineage the monthly history purge already removed cannot be recovered; such parts never join.

## Environments at 0007 or earlier

Only relevant for an environment whose database holds scheduling data and is behind `main`.

- **At `0006` or `0007` with work allocations** (`0008` pending). Migration `0008` has a guard that refuses to run while any work allocation of the old date-range model exists, because work is not converted to start + estimate (SEA ADR-0002). Check:

  ```sql
  SELECT count(*) AS old_work_allocations
  FROM scheduling.allocation_segments
  WHERE starts_at_minute IS NOT NULL;
  ```

  If it is not 0, a person decides whether all of it is test data, then deletes it with steps 0–1 of the SEA runbook: `git show ec0d17c:docs/features/schedule-effort-allocations/release.md`. In production, any real work allocation stops the release. Then come back to step 1 here; `db:migrate` applies `0008`–`0014` in one go.

- **At `0005` with data** (`0006` pending). First the steps of the stage-3 runbook through its step 4 (`git show ec0d17c:docs/features/schedule-daily-view/release-stage-3.md`), then the SEA check above. The stage-3 steps apply only to such an environment.

- **An empty database** at any migration needs none of this: `pnpm db:migrate` runs everything.
