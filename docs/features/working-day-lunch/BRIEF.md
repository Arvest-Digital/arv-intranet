---
status: Draft
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: "M"
ticket: "Owner request 2026-12-04: one hour of lunch in the working day"
---

# Brief — working-day-lunch

Every working day gets **one hour of lunch**. The working window ends one hour later than today (40h / 5 days: 09:00–18:00 instead of 09:00–17:00), while the daily capacity, load, free hours and the free list stay as they are. A full day of work fills the window and counts as the daily capacity. Lunch has no fixed clock time and blocks nothing. Today the working hours are one continuous span, start + daily capacity ([schedule-daily-view](../schedule-daily-view/BRIEF.md) B-01 decision 4), and the layout fills exactly that span ([schedule-effort-allocations](../schedule-effort-allocations/BRIEF.md) D-02).

## 1. Where it lives today

| # | Fact | Where |
|---|---|---|
| F-1 | An employee record stores contract minutes, working days and the working-day start. No end, no break. | `modules/org/src/infrastructure/schema.ts:43-50` |
| F-2 | Org derives the end: `workingDayEnd = start + contractMinutes / workingDays`, never stored. The record getter and the presenter expose it as `workingDayEndMinute`. | `modules/org/src/domain/employee-record.ts:91-97`, `:228-230`; `modules/org/src/http/presenter.ts:52`; `packages/contracts/src/org/employee-records.ts:34` |
| F-3 | Org refuses a start whose start + daily capacity ends after 24:00 (`WorkingDayEndsAfterMidnight`), skipped while start, contract hours and working days stay as stored. | `modules/org/src/domain/employee-record.ts:121-146` |
| F-4 | The org dialog shows the working hours twice from the same rule: live while editing (start + weekly ÷ days) and on the record (`workingDayEndMinute − start`). | `apps/web/app/features/org/components/employee-record-dialog.tsx:555`, `:640-644`; `apps/web/app/features/org/employee-record.ts:122` |
| F-5 | Scheduling gets only the start from org (`ResourceTerms.workingDayStart`) and computes the end itself. | `modules/org/src/application/org-api.ts:25-29`; `modules/scheduling/src/application/allocations/queue.ts:127` |
| F-6 | One choke point for working time: `workingSlotOn` = `{start, start + capacity}` (whole minutes, cut at 24:00). Layout, gesture outcomes and reflow all read it. | `modules/scheduling/src/domain/work-calendar.ts:39-48` |
| F-7 | Layout fills each day's slot back-to-back, at most one piece per day; a piece's minutes are its wall length. `estimateUntil` is its inverse over the same slots. | `modules/scheduling/src/domain/layout.ts:31`, `:55-66`, `:85-97`, `:159-175` |
| F-8 | Every reader takes a work piece's minutes as `endsAtMinute − startsAtMinute`: load (`allocatedOn`), reflow cuts, the import queue, the employment-end trim, the board's and history's redacted estimate. | `modules/scheduling/src/domain/capacity.ts:151-157`; `domain/reflow.ts:120-121`, `:136-145`; `domain/import-queue.ts:253-254`; `domain/effort-allocation.ts:633`; `application/board.ts:303`, `:323`; `application/history.ts:71` |
| F-9 | Gesture outcomes count slot minutes as wall length (`slotsOf`); reflow's «any free time left» walks free wall spans of the slot. | `modules/scheduling/src/domain/gesture-outcomes.ts:88-98`; `domain/reflow.ts:293-315` |
| F-10 | A second working-hours function (exact, not cut) feeds the timeline: the band, leave filling it, and free time = band minus taken spans. | `modules/scheduling/src/domain/working-hours.ts:21-41`; `application/timeline.ts:71-79`, `:124-139` |
| F-11 | Free hours and the free list are capacity-based: capacity − allocated. | `modules/scheduling/src/domain/free-list.ts:30-35` |
| F-12 | Pieces are stored as clock minutes, null for leave. No work-minutes column. | `modules/scheduling/src/infrastructure/schema.ts:47-67` (`starts_at_minute`, `ends_at_minute`) |
| F-13 | The wire piece is date + start + end only; the web sums wall lengths for a block's hours. | `packages/contracts/src/scheduling/reads.ts:457`; `apps/web/app/features/scheduling/timeline.ts:206-220`; `components/timeline-block.tsx:124` |
| F-14 | The day view draws a cell as start + `capacityMinutes` in the web, the same rule a third time. | `apps/web/app/features/scheduling/day-view.ts:141-142`, `:169-181`, `:214-218` |
| F-15 | The timeline axis is at least 08:00–18:00 and widens to whole hours around every band and block. An 18:00 end fits the default. | `apps/web/app/features/scheduling/timeline.ts:98-100`, `:113-123`; `components/timeline-grid.tsx:162`, `:518-522`; `components/my-timeline-list.tsx:31-34` |

## 2. Decisions (owner, 2026-12-04)

| # | Question | Decision |
|---|---|---|
| D-01 | Who gets lunch? | **Everyone, every working day, regardless of their schedule.** The working window ends one hour later: 40h / 5 → 09:00–18:00 (was 09:00–17:00); 20h / 5 → 09:00–14:00. Part-timers get it too. |
| D-02 | When is lunch? | **Flexible: no fixed clock time.** |
| D-03 | Capacity? | **Unchanged:** 8h a day for 40h / 5. Load, free hours and the free list stay capacity-based. |
| D-04 | A full day of work? | **Laid out up to the window end, counted as the daily capacity.** «Mon 09:00 + 10h → Mon 09:00–18:00 (8h of work + lunch), Tue 09:00–11:00 (2h)»; Mon load 8h / 8h = 100%. |
| D-05 | May work be booked over lunch? | **Yes.** No blocked time. |
| D-06 | Leave on the timeline? | **Fills the whole window as one block** (09:00–18:00). |
| D-07 | Estimate of a timeline selection? | **Wall-clock.** Lunch is not subtracted. |
| D-08 | Per person? | **No.** No new field on the employee record (the owner simplified a per-person break to «cut one hour later for everyone»). |

Defaults taken without asking (change them here if wrong):

- **Lunch inclusion rule** (open question 1). Lunch (60 min) is included in a day's piece when that piece holds more than half the person's daily capacity. Work minutes of a piece = wall-clock − lunch if included. For 8h / day: 3h from 09:00 → 09:00–12:00; 6h from 09:00 → 09:00–16:00 (6h + lunch); 8h → 09:00–18:00; Mon 10:00 + 10h → Mon 10:00–18:00 (7h + lunch), Tue 09:00–12:00 (3h). For 4h / day: a full day is 09:00–14:00. ADR-0001 counts it once per day, so two pieces on one day never hold more than the capacity.
- **One rule owner.** Org owns the window (start + capacity + lunch) and the lunch length; scheduling reads both through `OrgApi`. No module-graph change.
- **Work minutes are stored per piece** (ADR-0001). Existing pieces keep their wall length as work, so nothing already booked changes its load.
- **Existing layouts are laid out again from today on** at release (D-08 of schedule-effort-allocations: never the past). Open question 4.
- **Org shows the window** (09:00–18:00) as the record's working hours. Open question 5.
- **Validation** on new or changed hours: start + capacity + 60 ≤ 24:00. Records already past it keep saving (F-3 rule) and get a window cut at 24:00 (open question 2).
- **Free time on the timeline** is trimmed to the free capacity, so a fully booked day shows none.
- **No redaction change in policy**; the redacted estimate must count work minutes, not wall length (ADR-0001 consequences).

## 3. Acceptance criteria

| AC | Story | Criterion |
|---|---|---|
| AC-01 | window | A 40h / 5 employee starting 09:00 has working hours 09:00–18:00 on the timeline band, the day view cell and the employee record. A 20h / 5 employee: 09:00–14:00. |
| AC-02 | full day | «Mon 09:00 + 10h» lays out Mon 09:00–18:00 and Tue 09:00–11:00. Mon shows 8h / 8h (100%), Tue 2h. The Mon block reads «8h». |
| AC-03 | part day | For 8h / day: 3h from 09:00 → 09:00–12:00; 6h from 09:00 → 09:00–16:00; Mon 10:00 + 10h → Mon 10:00–18:00 (7h), Tue 09:00–12:00 (3h). For 4h / day: 4h → 09:00–14:00. |
| AC-04 | two pieces a day | A 4h allocation from 09:00 and the next one in the queue fill 09:00–13:00 and 13:00–18:00 (4h + lunch). The day holds 8h, never more. |
| AC-05 | capacity | Load, free hours, week figures and the free list give the same numbers as before for the same work. |
| AC-06 | free time | A fully booked day shows no free time on the timeline. A day booked 09:00–13:00 (4h) shows 4h of free time. |
| AC-07 | leave | A leave day fills the whole window (09:00–18:00) as one block on the timeline. |
| AC-08 | no blocked time | Work may start, end or run anywhere inside the window, the lunch hour included. Nothing marks a lunch slot. |
| AC-09 | selection | Selecting 09:00–13:00 on the timeline offers a 4h estimate; 09:00–18:00 offers 9h (wall-clock, D-07), which lays out as Mon 8h and 1h on the next working day. |
| AC-10 | resize | Resizing a right edge across the half-capacity point changes the estimate in 15-minute steps; an edge dropped inside the hour after the half (13:00–14:00 on a 09:00 day) gives the half (4h). The gesture outcome table and the save agree. |
| AC-11 | existing work | After release, allocation pieces before today are unchanged. From today on, work is laid out over the new window with estimates kept (open question 4). |
| AC-12 | org rules | Saving new or changed working hours whose start + capacity + 60 min ends after 24:00 is refused with the rule `working_day_ends_after_midnight` in `details.rules`, as today for start + capacity. |
| AC-13 | no new field | The employee record form has no lunch or break field. |
| AC-14 | visibility | Redaction is unchanged (schedule-effort-allocations AC-21). A cut bar's estimate never exceeds the work minutes visible before a hidden employment end. |

## 4. What this supersedes

| Doc | Item | Status after this feature |
|---|---|---|
| schedule-daily-view | PRD.md:47 non-goal «breaks inside the working day — stage 3 keeps … working hours as one continuous span (BRIEF B-01)» | Superseded by D-01, D-02: the window is still one span, but holds a flexible lunch hour (pointer added by T01) |
| schedule-daily-view | BRIEF B-01 decision 4 «The end = start + daily capacity (40h / 5 days → 09:00–17:00; 20h / 5 days → 09:00–13:00)» | Superseded: end = start + daily capacity + 60 min (09:00–18:00; 09:00–14:00) |
| schedule-effort-allocations | BRIEF D-02 example «Mon 10:00 + 20 h with a 09:00–17:00 day → Mon 10–17 (7 h), Tue 09–17 (8 h), Wed 09–14 (5 h)» | Superseded: with a 09:00–18:00 window → Mon 10–18 (7h), Tue 09–18 (8h), Wed 09–15 (5h + lunch) |
| schedule-effort-allocations | BRIEF D-07, D-08 (events recalculate stored layouts, from today on) | Applied once at release to lay out existing work over the new window (open question 4); rules unchanged |
| schedule-effort-allocations | ADR-0001:81 «Working hours stay as defined in schedule-daily-view: working-day start … plus daily capacity» | Superseded by [ADR-0001](./adr/0001-widen-the-working-window-by-a-lunch-hour-and-store-work-minutes-per-piece.md) |
| CONTEXT.md | «working hours — the one continuous span … to that start plus their daily capacity» | Amended by T01: start + daily capacity + one hour of lunch |
