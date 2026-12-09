# Release runbook — working day with a reserve hour

How to release working-day-lunch in one environment: every working day becomes one hour longer than the daily capacity (09:00–18:00 for 40h over 5 days), capacity stays the contract hours, and a 9h day against 8h of capacity reads «Fully booked», not «Overbooked». Run it in **every** environment, previews included.

- Owner: Tech Lead
- Sources: [BRIEF](./BRIEF.md) (governing decision, D-01–D-08, AC-01–AC-12), [ADR-0001](./adr/0001-widen-the-working-window-by-one-hour-capacity-unchanged.md), [open questions and owner rulings of 2026-12-04](./tasks/open-questions.md), «As built» of [T02](./tasks/t02-org-window-end.md)–[T06](./tasks/t06-e2e-working-window.md), [blocker B-2 ruling](./tasks/open-questions.md#blocker-b-2-ruling-2026-12-05)
- Status: draft, waiting for owner review of the [release notes](#release-notes)

## Contents

- [What changes](#what-changes)
- [Before you start](#before-you-start)
- [Step 1 — Deploy api, then web](#step-1--deploy-api-then-web)
- [Step 2 — Count records whose window passes 24:00](#step-2--count-records-whose-window-passes-2400)
- [Step 3 — Smoke check](#step-3--smoke-check)
- [Existing queues after the release](#existing-queues-after-the-release)
- [Known limitation: import preview (B-2)](#known-limitation-import-preview-b-2)
- [If something goes wrong](#if-something-goes-wrong)
- [Release notes](#release-notes)

## What changes

- **No migration, no new column, no data change.** The window is computed: org derives `workingDayEndMinute` = start + daily capacity + `WORKING_DAY_RESERVE_MINUTES` (60), and scheduling reads the reserve from `OrgApi.ResourceTerms.reserveMinutes` and cuts the window at 24:00. Stored pieces stay clock minutes and are not touched.
- **No re-layout at release** (open question 2, ruled 2026-12-04). See [Existing queues after the release](#existing-queues-after-the-release).
- **Contract: additive.** `DayCell` gains the required `workingHours` (the day's window) on the day view, own day view, timeline and own timeline. Same shape, new meaning: `TimelinePersonRow.workingHours` / `freeTime` and org's `EmployeeRecord.workingDayEndMinute` are the window; `state: overbooked`, `overbookedDays` and `DayOver.overMinutes` are judged against the window, not the capacity. Folded into [the base contract](../resource-scheduling/contracts/openapi.yaml) 0.3.0.
- **Org rule.** Saving new or changed working hours (start, contract hours or working days) whose start + daily capacity + 60 min ends after 24:00 answers `org.invalid_employee_record` with `working_day_ends_after_midnight`. A record already past it still saves while those three stay as stored (open question 3).

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration` and `pnpm test:e2e` pass on the commit being released.
2. [ ] `DATABASE_URL=<direct url> pnpm db:status` shows nothing pending, changed or missing. This feature adds no migration; anything pending belongs to another release, so finish that one first (or use the `db-migration-recovery` skill on any other state).
3. [ ] Pick a quiet moment: for the minute between the two deploys the old web draws day-view bars against a 17:00 window (step 1).

## Step 1 — Deploy api, then web

```sh
pnpm --filter @arv/api run deploy
pnpm --filter @arv/web run deploy
```

Use `run`: `pnpm deploy` without it is pnpm's own workspace command. `pnpm run deploy` at the root does both through turbo, api first.

Back to back, api first: the new web places day-view bars by `DayCell.workingHours`, which only the new api sends (without it the web spreads each cell over the whole 24h day). The old web keeps working against the new api (the field is additive), but until the web is out it still computes the day-view window as start + capacity, so work laid out to 18:00 in that gap overruns its day cell, and the org form hint still shows 17:00.

- [ ] Both deployed.

## Step 2 — Count records whose window passes 24:00

Open question 3, ruled 2026-12-04: such a record keeps saving unchanged, and its window is cut at 24:00, so that person gets less than a full reserve hour (capacity unchanged). This step only counts them for the owner; nothing is changed. Read-only: run it on Neon's **direct** URL in `psql` or `pnpm db:studio`, inside the read-only transaction as written.

```sql
BEGIN READ ONLY;

-- 2.1  Records whose window (start + contract ÷ distinct working days + 60) ends after 24:00.
--      Compared in whole minutes × days, as the org domain does, so no rounding decides it.
--      Incomplete records (no contract hours or no working days) have no window and are skipped.
WITH terms AS (
  SELECT id, full_name, employment_end, contract_minutes,
         working_day_start_minute AS start_minute,
         (SELECT count(DISTINCT d) FROM unnest(working_days) AS d) AS days
  FROM org.employee_records
  WHERE contract_minutes IS NOT NULL
)
SELECT
  count(*) FILTER (WHERE start_minute * days + contract_minutes + 60 * days > 1440 * days)  AS window_past_midnight,
  count(*) FILTER (WHERE start_minute * days + contract_minutes + 60 * days > 1440 * days
                     AND (employment_end IS NULL OR employment_end >= current_date))       AS of_them_employed_today,
  count(*) FILTER (WHERE start_minute * days + contract_minutes > 1440 * days)             AS of_them_past_by_capacity_alone
FROM terms
WHERE days > 0;

-- 2.2  The same records, for the owner: who, and where the window would end uncut.
WITH terms AS (
  SELECT id, full_name, employment_end, contract_minutes,
         working_day_start_minute AS start_minute,
         (SELECT count(DISTINCT d) FROM unnest(working_days) AS d) AS days
  FROM org.employee_records
  WHERE contract_minutes IS NOT NULL
)
SELECT id, full_name, employment_end, start_minute, contract_minutes, days,
       start_minute + contract_minutes::numeric / days + 60 AS window_end_minute_uncut
FROM terms
WHERE days > 0 AND start_minute * days + contract_minutes + 60 * days > 1440 * days
ORDER BY full_name;

ROLLBACK;
```

- [ ] Record `window_past_midnight` (and the two breakdown columns) with the date, per environment, and send 2.2 to the owner.
- `of_them_past_by_capacity_alone` were already past 24:00 before this release (stored before the stage 3 check, schedule-daily-view AC-27b); their window was cut at 24:00 then too, so they gain nothing from the reserve hour.
- A planner changing such a person's start, contract hours or working days must now pick hours whose window ends by 24:00; the form says so under the start.

## Step 3 — Smoke check

In the browser, with someone on 40h over 5 days from 09:00 and no plans on the chosen days:

- [ ] Timeline: the working-hours band reads 09:00–18:00; a 20h / 5 person reads 09:00–14:00.
- [ ] Board, day view or allocation dialog: Mon 09:00 + 10h ends **Tue 10:00**. The day view shows Mon «Fully booked · 9/8» with no overload icon, Tue 1/8; the timeline block on Monday reads «9h, 09:00–18:00».
- [ ] Org: the edit dialog hint reads 09:00–18:00 for 40h / 5 and 09:00–14:00 for 20h / 5; there is no lunch, break or reserve field.
- [ ] Remove the test allocation.

## Existing queues after the release

Nothing stored changes at release (AC-09). A person's queue is laid out over the new window only when a save or an event next touches it, and then from today on (schedule-effort-allocations D-07, D-08); history shows `reflowed` or the save as usual. Until then planners see:

| Where | What a stored queue looks like |
|---|---|
| Timeline | Pieces end at 17:00; 17:00–18:00 is shown as free time inside the 09:00–18:00 band, while the free list gives that day 0h (open question 5). New work next to them ends at 18:00. |
| Day view, own schedule | A stored 09:00–17:00 day reads «Fully booked · 8/8» and fills 8/9 of its cell; a new full day reads «Fully booked · 9/8» and fills it. |
| Board, free list | Unchanged: load and free hours are against capacity. |
| Shrinking or removing an allocation | Pulls the rest of the chain back only up to the first stored day end: reflow judges pieces contiguous on the new window, so a piece ending 17:00 and the next starting 09:00 the following day are not contiguous. The pulled part is laid out over 09:00–18:00. |
| Growing an allocation, inserting one, a gesture | The moved part of the queue is laid out over 09:00–18:00; pieces in front of it stay as stored. |
| A holiday, leave or a change of hours for that person | Lays that person's whole queue out again from today on over the new window. |

No one-off re-layout is planned. If the owner wants one, it is a separate task running the existing recalculate path from today for everyone (open question 2, «M task»).

## Known limitation: import preview (B-2)

The one-time import's **preview** still lays queues out without the reserve hour (`PREVIEW_RESERVE_MINUTES = 0` in `modules/scheduling/src/application/import-preview.ts`): the records it would create have no org terms yet, so it has no source for the reserve. The **confirmed** import lays out over org's terms with it. For the same file the preview therefore shows end times earlier than what the import stores (a 10h row from Mon 09:00 previews Tue 11:00, stores Tue 10:00). The stored result is right; only the preview is off. Blocker B-2 was ruled «skip» on 2026-12-05 ([open questions](./tasks/open-questions.md#blocker-b-2-ruling-2026-12-05)): the preview stays as it is and no fix is planned.

## If something goes wrong

- **Day-view bars overrun their cells, or the org hint shows 17:00:** the web is older than the api. Deploy the web.
- **Day-view bars are drawn as if the cell spanned the whole 24h day** (thin, shifted bars on every working day): the api is older than the web and sends no `workingHours`, so the web falls back to the whole day. Deploy the api.
- **Rolling back:** roll back the web first, then the api (the reverse of step 1); nothing in the database needs undoing. Queues saved meanwhile stay laid out to 18:00; the old api reads those 9h days as overbooked (9/8, «+1h over») and judges them against a 17:00 window, so roll forward rather than stay back.

## Release notes

Draft for the owner to review before it goes out.

### For planners

- **Every working day is one hour longer, for everyone.** Working hours now run from the start of the day to the start + daily capacity + 1 hour: 09:00–18:00 for 40h over 5 days, 09:00–14:00 for 20h over 5 days. The extra hour is a reserve: it can go to lunch or to work, nothing blocks it, and there is no lunch slot.
- **Capacity is unchanged.** 40h a week, 8h a day for 40h over 5 days. Load figures, free hours and the free list are still measured against capacity.
- **A full day holds 9h of work.** Allocations are laid out back-to-back over the longer day: Mon 09:00 + 10h now ends Tue 10:00. A 9h day reads «Fully booked · 9/8» and is not overbooked. A day is overbooked only above its working hours (more than 9h for an 8h day, «Overbooked · 10/8 · +1h over») or when it has work on a leave day. An overbooked week names its days («Wed +1h»).
- **Selecting time on the timeline** offers the hours you select (09:00–18:00 → 9h). Selecting days on the day view still offers their capacity (8h a day).
- **Leave** fills the whole working day on the timeline (09:00–18:00) and still counts as the day's capacity (8h) in the figures. Its block is labelled by its length, «9h».
- **Existing plans are not moved at release.** Allocations booked before today keep ending at 17:00 until a change or an event (holiday, leave, changed hours) touches that person's queue; until then the timeline shows 17:00–18:00 as free on those days. See [Existing queues after the release](#existing-queues-after-the-release).
- **Working hours must still end by midnight**, now including the extra hour: a start at 15:15 with 8h a day is refused; 15:00 is the latest. Existing records that already pass midnight keep saving as long as their hours are not changed.
- **Import preview:** the preview of the spreadsheet import still shows end times without the extra hour; the confirmed import lays work out correctly ([known limitation](#known-limitation-import-preview-b-2)).

### For employees

- Your working day on the schedule is one hour longer than your daily hours, for example 09:00–18:00 instead of 09:00–17:00. The extra hour is yours to spend on lunch or on work; nothing is blocked.
- Your weekly hours do not change (40h stays 40h). A day planned to 9h shows as «Fully booked · 9/8», not as overbooked.
- Work planned before the release may still end at 17:00 until it is next changed.
