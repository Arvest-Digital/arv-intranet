---
status: Draft
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: "S"
ticket: "Owner request 2026-12-04: one hour of lunch in the working day; simplified by the owner ruling of 2026-12-04"
---

# Brief — working-day-lunch

Every working day is **one hour longer than the daily capacity**, for everyone: 40h / 5 days → 09:00–18:00 (was 09:00–17:00); 20h / 5 → 09:00–14:00. The hour is a reserve the person may spend on lunch or on work: nothing is blocked, there is no lunch rule, and the layout fills the longer window back-to-back exactly as it fills the shorter one today. Capacity (the norm) does not change: 40h a week, 8h a day for 40h / 5. So a fully laid-out day holds 9h of work against 8h of capacity. Today the working hours are one continuous span, start + daily capacity ([schedule-daily-view](../schedule-daily-view/BRIEF.md) B-01 decision 4), and the layout fills exactly that span ([schedule-effort-allocations](../schedule-effort-allocations/BRIEF.md) D-02).

The feature keeps its slug; «lunch» is the owner's example of how the reserve hour may be spent, not a modelled thing.

## Governing decision (owner ruling, 2026-12-04)

> «Обед это не что-то обязательное. По сути это час запаса на день, его можно тратить, а можно не тратить. Мы не блокируем это время. Если мы ставим задачу на 9 часов в день, то так и будет. Каких-то специальных условий или логики здесь не нужно добавлять. Только то, что мы к рабочим часам добавляем 1 час в день, но при этом норма остаётся 40 (или сколько указано у конкретного employee).»

Translation: «Lunch is not mandatory. It is in effect an hour of reserve per day, which may be spent or not. We do not block that time. If we schedule a task for 9 hours a day, that is what it will be. No special conditions or logic need to be added here. Only that we add 1 hour a day to the working hours, while the norm stays 40 (or whatever is set for the particular employee).»

This ruling replaces the draft of the same day (a lunch hour counted once per day above half the capacity, work minutes stored per piece, a re-layout at release). Every decision below follows from it.

## 1. Where it lives today

| # | Fact | Where |
|---|---|---|
| F-1 | An employee record stores contract minutes, working days and the working-day start. No end, no break. No database check on the start. | `modules/org/src/infrastructure/schema.ts:43-50`; `packages/migrations/drizzle/0007_org_working_day_start.sql` |
| F-2 | Org derives the end: `workingDayEnd = start + contractMinutes / workingDays`, never stored. The record getter and the presenter expose it as `workingDayEndMinute`. | `modules/org/src/domain/employee-record.ts:91-97`, `:228-230`; `modules/org/src/http/presenter.ts:52`; `packages/contracts/src/org/employee-records.ts:30-34` |
| F-3 | Org refuses a start whose start + daily capacity ends after 24:00 (`WorkingDayEndsAfterMidnight`), skipped while start, contract hours and working days stay as stored. | `modules/org/src/domain/employee-record.ts:110-146` |
| F-4 | The org dialog shows the working hours twice: live while editing (start + weekly ÷ days, computed in the web) and on the record (`workingDayEndMinute − start`, read from the api). | `apps/web/app/features/org/components/employee-record-dialog.tsx:555`, `:640-644`; `apps/web/app/features/org/employee-record.ts:122` |
| F-5 | Scheduling gets only the start from org (`ResourceTerms.workingDayStart`) and builds the window itself in every calendar it makes: the queue, events, the import preview, the timeline, the day view. | `modules/org/src/application/org-api.ts:15-30`, `:133`; `modules/scheduling/src/application/allocations/queue.ts:124-133`; `application/allocations/events.ts:104-110`; `application/import-preview.ts:195-206`; `application/timeline.ts:124`; `application/day-view.ts:158` |
| F-6 | One choke point for layout time: `workingSlotOn` = `{start, start + capacity}` in whole minutes, cut at 24:00. Layout, gesture outcomes and reflow all read it. | `modules/scheduling/src/domain/work-calendar.ts:34-48`; `domain/layout.ts:55-66`; `domain/gesture-outcomes.ts:88-98`; `domain/reflow.ts:293-315` |
| F-7 | A second working-hours function (exact, **not** cut at 24:00) feeds the timeline: the band, leave filling it, and free time = band minus taken spans. | `modules/scheduling/src/domain/working-hours.ts:20-40`; `application/timeline.ts:65-80`, `:124-139` |
| F-8 | A piece is stored as clock minutes; its work is its wall length everywhere (load, reflow, import, trim, redaction). | `modules/scheduling/src/infrastructure/schema.ts:47-67`; `domain/capacity.ts:148-158` |
| F-9 | **Overbooking rule** (one rule for every read): a day is overbooked when allocated > daily capacity; a week when allocated > capacity **or** it holds an overbooked day. A leave day counts its capacity as allocated, so any work on it overbooks it. | `modules/scheduling/src/domain/overbooking.ts:37-82`; `domain/daily-figures.ts:33-44`; `domain/weekly-figures.ts:141-158`; `application/board.ts:210-228`; `application/day-view.ts:108-118` |
| F-10 | **What the web shows for an overbooked day / week**: state «Overbooked» with the warning icon and the overload tint, figure «9/8», note «+1h over», fill capped at 100%; a week over only by its days reads e.g. «40/40 · Over on 4 days»; a week above its total «+5h over». A day at exactly capacity reads «Fully booked». Team totals count every overbooked person. The allocation popover says «… is Nh over capacity in W49 (a/c)» from the week's totals. | `apps/web/app/features/scheduling/day-view.ts:76-128`; `board.ts:320-370`; `components/day-cell.tsx:51-63`; `components/board-cell.tsx:49-77`; `components/allocation-popover.tsx:166-169`; `board.ts:430-437`; `day-view.ts:330-339` |
| F-11 | The timeline, own schedule and own timeline use the same day view: the row-end figure on the timeline, the week and day cells and phone cards of the own schedule. | `components/timeline-grid.tsx:481`, `:600-610`; `components/my-schedule.tsx:395`, `:500-550`, `:808-830`; `components/my-timeline-list.tsx:146-165` |
| F-12 | Free hours and the free list are capacity-based: a day's free = capacity − allocated where above zero; a week's = the sum of its days, zero only when the week's total exceeds its capacity. | `modules/scheduling/src/domain/free-list.ts:30-53` |
| F-13 | Saves never ask to confirm overbooking (schedule-effort-allocations D-16, AC-18), and code and glossary assume the queue never overbooks. | `modules/scheduling/src/application/allocations/create-allocation.ts:45`; `allocations/change-allocation.ts:61`; `application/import-preview.ts:76`; `domain/errors.ts:264`; `CONTEXT.md:43` |
| F-14 | The day view's web code computes the window as start + `capacityMinutes` to place bars and read gestures, and its «New allocation» from selected days takes their capacity as the estimate. | `apps/web/app/features/scheduling/day-view.ts:138-142`, `:164-181`, `:193-222`, `:273-291`; `packages/contracts/src/scheduling/reads.ts:589-599` |
| F-15 | The timeline reads its band from the api (`TimelineRow.workingHours`); the axis is at least 08:00–18:00 and widens to whole hours around every band and block; a block's hours are the sum of its pieces' wall lengths. | `apps/web/app/features/scheduling/timeline.ts:98-123`, `:206-220`; `components/timeline-grid.tsx:518-522`; `components/my-timeline-list.tsx:28-41` |
| F-16 | Reflow judges two neighbours contiguous on the **current** calendar for manual pulls; `recalculate` (a terms, holiday or leave event) lays everything out again from today on. | `modules/scheduling/src/domain/reflow.ts:293-315`, `:388-429`, `:537-576`; `application/schedule-reflow-hook.ts:70-112` |

## 2. Decisions (owner, 2026-12-04)

| # | Question | Decision |
|---|---|---|
| D-01 | Who gets the extra hour? | **Everyone, every working day, no per-person setting.** Working window = working-day start + daily capacity + 60 min: 40h / 5 → 09:00–18:00; 20h / 5 → 09:00–14:00. Part-timers too. |
| D-02 | Is the hour a lunch slot? | **No.** A reserve hour, spent or not. No fixed time, no position, no rule about which piece includes it. |
| D-03 | Capacity? | **Unchanged:** the contract hours on the employee record (40h / week, 8h / day for 40h / 5). Load figures, free hours, the free list and capacity math stay capacity-based. |
| D-04 | How is work laid out? | **Back-to-back over the longer window, exactly as today.** «Mon 09:00 + 10h → Mon 09:00–18:00 (9h), Tue 09:00–10:00 (1h)». A piece's work = its wall length, as today. A fully laid-out day holds 9h against 8h of capacity. |
| D-05 | May work be booked in the extra hour? | **Yes, anywhere in the window.** Nothing is blocked. |
| D-06 | Leave on the timeline? | **Fills the whole window as one block** (09:00–18:00). It still counts as the day's capacity (8h). |
| D-07 | Estimate of a timeline selection? | **Wall-clock**: 09:00–18:00 offers 9h, which lays out as exactly that day. |
| D-08 | Anything else? | **No special conditions or logic** (owner ruling). Gestures, the 15-minute grid, reflow, needs-attention overflow and free spans change only through the longer window. |

Defaults taken without asking. The five tied to open questions 1–5 were confirmed by the owner on 2026-12-04 («ок» to every default, [open-questions.md](./tasks/open-questions.md) «Owner rulings»); the rest stand unless changed here:

- **Overbooking display** (open question 1, ruled C2 by the owner, 2026-12-04). A day is overbooked above its **window** (capacity + 60), not above its capacity, and a week above its capacity + 60 per day with capacity, or when it holds an overbooked day. A 9h day reads «Fully booked · 9/8», fill 100%, no warning; a day above 9h reads «Overbooked» with the hours over the window as its note, the figure still against capacity («10/8 · +1h over»). Work on a leave day stays overbooked. Without this a fully laid-out day reads «Overbooked · 9/8 · +1h over» and every busy person is red on every view (ADR-0001 option C). **Amended by** [overtime](../overtime/BRIEF.md) D-04, D-05: the state reads «Overtime» instead of «Overbooked»; the threshold and the api names (`overbooked`, `overbookedDays`) are unchanged, and work booked by the clock outside the window can now reach it.
- **One owner of the +60** (ADR-0001). Org owns it next to the working-day end; `workingDayEndMinute` means the window end; scheduling reads it through `OrgApi.ResourceTerms`. No module-graph change.
- **The api sends each day's window** (`DayCell.workingHours`), so the day view stops computing it (F-14). The org form's live hint keeps one web helper (it shows unsaved values).
- **Validation** on new or changed hours: start + capacity + 60 ≤ 24:00. Records already past it keep saving unchanged (F-3 skip) and get a window cut at 24:00 (open question 3, ruled by the owner, 2026-12-04).
- **No re-layout at release** (open question 2, ruled by the owner, 2026-12-04; no re-layout task is planned). Existing pieces (inside 09:00–17:00) stay valid. Queues are laid out over the new window when an event or a save next touches them (schedule-effort-allocations D-07, D-08: from today on).
- **No migration, no new column, no contract break.** Pieces stay clock minutes (F-8).
- **Day-view selection** keeps the estimate = the selected days' capacity (open question 4, ruled by the owner, 2026-12-04).
- **Free time on the timeline** is the window minus what is booked, as today: a day booked 09:00–17:00 shows 17:00–18:00 free while the free list shows 0h for that day (open question 5, ruled by the owner, 2026-12-04).

## 3. Acceptance criteria

| AC | Story | Criterion |
|---|---|---|
| AC-01 | window | A 40h / 5 employee starting 09:00 has working hours 09:00–18:00 on the timeline band, the day view cell and the employee record (record and form hint). A 20h / 5 employee: 09:00–14:00. |
| AC-02 | full day | «Mon 09:00 + 10h» lays out Mon 09:00–18:00 and Tue 09:00–10:00. Mon reads 9/8, Tue 1/8. The Mon block on the timeline reads «9h». |
| AC-03 | capacity | Daily and weekly capacity, free hours and the free list are computed from the contract hours as before (8h / day, 40h / week for 40h / 5). |
| AC-04 | overbooking | Per open question 1 (ruled C2, 2026-12-04): a day of 9h / 8h is «Fully booked · 9/8», not overbooked, on the day view, timeline, own schedule and board; a day above its window or any work on a leave day is overbooked; team totals and the popover follow the same rule. |
| AC-05 | leave | A leave day fills the whole window (09:00–18:00) as one block on the timeline and counts 8h. |
| AC-06 | nothing blocked | Work may start, end or run anywhere inside the window; nothing marks a lunch slot. |
| AC-07 | selection | Selecting 09:00–18:00 on the timeline offers a 9h estimate that lays out as that one day. |
| AC-08 | gestures | Move and resize on the day view and the timeline snap to the 15-minute grid across the whole window; an end dragged to 18:00 on a 09:00 day gives 9h on that day. |
| AC-09 | existing work | After release no stored piece changes. A save or an event lays work out from today on over the new window; there is no re-layout at release (open question 2, ruled 2026-12-04). |
| AC-10 | org rules | Saving new or changed working hours whose start + capacity + 60 min ends after 24:00 is refused with the rule `working_day_ends_after_midnight` in `details.rules`. A record already past it and saved unchanged still saves. |
| AC-11 | no new field | The employee record form has no lunch, break or reserve field. |
| AC-12 | visibility | Redaction is unchanged (schedule-effort-allocations AC-21). |

## 4. What this supersedes

| Doc | Item | Status after this feature |
|---|---|---|
| schedule-daily-view | PRD.md:48 non-goal «breaks inside the working day — stage 3 keeps … working hours as one continuous span (BRIEF B-01)» | Still one continuous span, one hour longer than the daily capacity; no break is modelled (pointer added by T01) |
| schedule-daily-view | BRIEF B-01 decision 4 «The end = start + daily capacity (40h / 5 days → 09:00–17:00; 20h / 5 days → 09:00–13:00)» | Superseded: end = start + daily capacity + 60 min (09:00–18:00; 09:00–14:00) (pointer added by T01) |
| schedule-effort-allocations | BRIEF D-02 example «Mon 10:00 + 20 h with a 09:00–17:00 day → Mon 10–17 (7 h), Tue 09–17 (8 h), Wed 09–14 (5 h)» | Superseded: with a 09:00–18:00 window → Mon 10–18 (8h), Tue 09–18 (9h), Wed 09–12 (3h) (pointer added by T01) |
| schedule-effort-allocations | BRIEF AC-13 «the estimate equal to the working hours of the selected days» | Superseded: the estimate is the selected days' capacity (open question 4); working hours are now one hour longer (pointer added by T01) |
| schedule-effort-allocations | ADR-0001:81 «Working hours stay as defined in schedule-daily-view: working-day start … plus daily capacity» | Superseded by [ADR-0001](./adr/0001-widen-the-working-window-by-one-hour-capacity-unchanged.md) (pointer added by T01) |
| CONTEXT.md | «working hours — the one continuous span … to that start plus their daily capacity» | Amended by T01: start + daily capacity + one reserve hour |
| CONTEXT.md | «overbooking — … work laid out in a queue never books more than the working hours» | Amended by T01: a day is overbooked above its window (capacity + one hour), a week above capacity + one hour per working day or when it holds an overbooked day (open question 1, ruled C2) |
| schedule-daily-view | PRD.md:40 goal «One overbooking rule … a day over its daily capacity is overbooked» | Superseded: a day is overbooked above its window, not above its daily capacity; still one rule for every view (pointer added by T01) |
| CONTEXT.md | «daily capacity — … a day whose allocated hours exceed it is overbooked» | Amended by T01: the capacity itself is unchanged; the overbooking clause points to «overbooking» |
