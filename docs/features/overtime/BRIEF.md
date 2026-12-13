---
status: Draft
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-10"
feature_size: TBD
ticket: "findings S-9 (docs/findings.md); owner request 2026-12-10"
---

# Brief — overtime

Work can be booked **at any time of day**, not only inside the working window, and a day whose work exceeds the window shows **Overtime**. Today the layout puts an estimate only into the working window (working-day start + daily capacity + 60 min, e.g. 09:00–18:00) and carries the rest over to the next working day ([schedule-effort-allocations](../schedule-effort-allocations/BRIEF.md) D-02, [working-day-lunch](../working-day-lunch/BRIEF.md) D-04), so a day can never hold more than its window.

## 1. Raw idea (owner, 2026-12-10)

> «Сейчас нельзя добавить overtime. По сути возможность добавить allocation на день ограничено количеством часов. Но по факту работник может овертаймить (например когда потный релиз), или наоборот кто-то отлучался до обеда и хочет доработать свои 8 часов в день, а возможности нет. Поэтому давай добавим возможность добавлять аллокацию на любое время, но если сумма аллокаций больше рабочего дня (например 8 часов), тогда будем показывать статус overtime.»

Two cases:
- **Crunch:** a release evening (18:00–21:00) or a Saturday on top of a full day.
- **Shifted day:** someone was away in the morning and works 15:00–20:00 instead. The day's total stays within the window, so it isn't overtime, but the hours lie outside it.

## 2. Where it lives today

| # | Fact | Where |
|---|---|---|
| F-1 | Layout fills only the working slot of each day and skips days without one. | `modules/scheduling/src/domain/layout.ts` (`layout`, `workingPartFrom`); `domain/work-calendar.ts` (`workingSlotOn`) |
| F-2 | Reflow (ripple, pull, events) lays every moved allocation out again with the same layout and measures gaps in free working time. | `modules/scheduling/src/domain/reflow.ts` (header «Gap», «Pull») |
| F-3 | An allocation stores start (date + minute), estimate and title; its day pieces go into `allocation_segments`. | `modules/scheduling/src/infrastructure/schema.ts` |
| F-4 | The overbooking rule already covers the case: a day is over when its work exceeds capacity + reserve, and a day without capacity (weekend, holiday) or on leave is over when it holds any work. A week is over above capacity + reserve per day, or when it holds an over day. Since the queue never books outside the window, today only work on leave reaches it. | `modules/scheduling/src/domain/overbooking.ts`; `CONTEXT.md` «overbooking» |
| F-5 | The web shows that state as «Overbooked» with the overload tint and «+Nh over». | `apps/web/app/features/scheduling/board.ts:326`, `components/timeline-grid.tsx:66`, `day-view.ts`, `components/*-cell.tsx`, `my-schedule.tsx` |

## 3. Decisions (owner, 2026-12-10)

| # | Question | Decision |
|---|---|---|
| D-01 | How is an allocation booked at any time? | **A per-allocation layout mode «by the clock»**: the estimate is laid out continuously in clock time from the start, ignoring the working window. The allocation **stays in the person's queue** (schedule-effort-allocations D-04): work never overlaps, and ripple, split, pull and reflow treat it like any other allocation. |
| D-02 | The queue moves a by-clock allocation (A grows, so O at Mon 18:00–21:00 must start Tue 10:00)? | **It is laid out by the clock from its new start**: Tue 10:00–13:00, now inside the window and no longer overtime. If the chain pushes it into the evening, it runs past the window end; whatever would run past 24:00 continues on the next working day from the window start. One layout rule, whoever moved it. |
| D-03 | Which days, and across midnight? | **Any day except leave**, including non-working days and public holidays (a Saturday release). ~~**Not across midnight:** at save, a by-clock allocation must end by 24:00 of its start day.~~ *Midnight part superseded by D-07 (2026-12-10): no midnight limit; what runs past 24:00 goes on over the next working days' window.* Leave stays closed to work. |
| D-04 | When does a day show Overtime? | **Above the working window** (capacity + reserve, 9h for 40h / 5), i.e. the existing threshold (working-day-lunch C2). A 9h day stays «Fully booked · 9/8»; 9¼h is Overtime. On a day without capacity any work is Overtime. |
| D-05 | Overbooked vs Overtime? | **Renamed: the state reads «Overtime»** everywhere it reads «Overbooked» today: day, week, team totals, popover. Same rule (F-4). Work on a leave day reads Overtime too. |
| D-06 | Who may book by the clock? | **Same as any allocation**: planners with edit-allocations, employees on their own schedule (own-schedule-editing). |
| D-07 | Default mode, and the midnight limit? *(«Any time by default» superseded by [planner-tracker](../planner-tracker/BRIEF.md) D-06, and «gestures never change the mode» amended by its D-07, 2026-12-13: a create without a mode is by the clock up to the person's usual window, else over working days; an ordinary bar dropped outside the window turns by-clock)* (owner, 2026-12-10: «Давай сделаем все задачи по умолчанию Any time»; options shown: tick «Any time» automatically by the estimate / always on by default / remove the midnight limit) | **Any time is the default for new work, and there is no midnight limit.** The «Any time» box is ticked on every create path (the button, a day-view selection, a timeline selection); editing opens with the stored mode. The api books a create without `byClock` by the clock, and the layout preview of a create without it previews by the clock; a change without it keeps the mode. A by-clock allocation is laid out by the clock on its start day up to 24:00 and whatever does not fit goes on over the working window of the next working days (the D-02 rule): Mon 09:00 + 20 h → Mon 09:00–24:00 (15 h, Overtime) + Tue 09:00–14:00. A resize may run past 24:00 the same way. Leave is never by the clock; gestures never change the mode. Import stays ordinary (it does not go through the api create). |
| D-08 | Where does a by-clock day end? *(«every later day is its own allocation» superseded by [planner-tracker](../planner-tracker/BRIEF.md) D-01, 2026-12-12)* (owner, 2026-12-11: «резать аллокации, если они вылазят за пределы дня»; options shown: cut at the window end / one allocation per day / both — the owner chose both; shown that cutting at 18:00 broke the shifted day (AC-02), chose a cap of a window's length (9 h); then «лимит на 9 часов в день нам не подходит» — the cap was removed) | **The start day still runs by the clock to 24:00 (D-07); every later day is its own allocation** (schedule-effort-allocations D-22). 15:00 + 5h → 15:00–20:00; 09:00 + 20h → Mon 09:00–24:00 (15 h, Overtime) + Tue 09:00–14:00, two allocations; 22:00 + 3h → Mon 22:00–24:00 + Tue 09:00–10:00, two allocations. No cap on the start day. |
| D-09 | What comes after 24:00 of a by-clock allocation? *(«as its own allocation» superseded by [planner-tracker](../planner-tracker/BRIEF.md) D-01, 2026-12-12: one booking, drawn per day)* (owner, 2026-12-11: «убрать удаление allocations при пересечении полуночи, пусть новая часть создается с 00:00 следующего дня. Если там есть задача, то она сдвигается. Если там есть задача с той же группы алокации, то она клеится») | **Clock time runs on past midnight.** A by-clock allocation goes on from 00:00 of the next open day (not leave, inside the employment), whole days 00:00–24:00, as its own allocation (schedule-effort-allocations D-22). Work already there is pushed by the queue; a part of the same split there joins it (D-20, same day). 22:00 + 3h → Mon 22:00–24:00 + Tue 00:00–01:00; 09:00 + 20h → Mon 09:00–24:00 + Tue 00:00–05:00. Default taken without asking: a non-open day (leave) is skipped to the next open day's 00:00. Supersedes the «next working days' windows» part of D-02, D-07 and D-08. |

Defaults taken without asking (change them here if wrong):

- **Layout of a by-clock allocation:** its start day is open 00:00–24:00 (if not leave), and every later day it reaches is the ordinary working window. If the start day is a leave day, it lays out like ordinary work from the next working time. So D-02, D-03 and D-07 are one rule: the start day by the clock, the rest by the window.
- **Gap before a by-clock allocation** (schedule-effort-allocations D-05) is measured in **clock time**: an evening or Saturday block that doesn't touch the allocation before it stays put when that allocation shrinks. Without this rule a Saturday block would be pulled back into Friday evening, because no working time lies between them. A by-clock allocation that starts exactly at its predecessor's end is contiguous and is pulled with the chain. The gap before an ordinary allocation is still measured in working time.
- **Split** (D-06 of schedule-effort-allocations): a by-clock X inside A splits A as today. A by-clock allocation split by X gives two by-clock parts; the second part is laid out from X's end by the clock.
- **Form:** a checkbox «Any time (outside working hours)» next to start and estimate, ~~ticked by default on every create path~~ *following the estimate until the user chooses (planner-tracker D-06, 2026-12-13)* (D-07; it was ticked only for a timeline selection reaching outside the window). Unticked, the form sends `byClock: false`. The computed end and the Overtime hint show before saving.
- **Gestures** keep their steps (D-13). Moving or resizing a by-clock bar keeps its mode. ~~Moving an ordinary bar into the evening doesn't make it by-clock: it snaps to the next working time, as today.~~ *Amended by planner-tracker D-07 (2026-12-13): an ordinary bar moved on the hour or quarter step to a start outside the working window turns by-clock and starts there.*
- **Bar marker:** a by-clock bar carries a small clock mark, so the reason for the layout is visible.
- **Names in code and api** stay `overbooked` / `overbookedDays`. Only the copy changes to «Overtime», so contracts don't break. The glossary (`CONTEXT.md`) records the new display name.
- **Import:** unchanged. Rows are ordinary allocations (the import runs the domain create itself, not the api create, so the D-07 default does not reach it); by-clock rows are a follow-up.
- **History** records the mode in before/after when it changes.

## 4. Acceptance criteria

| AC | Story | Criterion |
|---|---|---|
| AC-01 | evening | Window 09:00–18:00, A Mon 09:00 + 9h. Book O by the clock, Mon 18:00 + 3h → O Mon 18:00–21:00, nothing moves. Mon reads Overtime, «12/8 · +3h over», and the week reads Overtime naming Monday. |
| AC-02 | shifted day | Nothing on Mon. Book Mon 15:00 + 5h by the clock → Mon 15:00–20:00 (the ordinary layout would give Mon 15–18 + Tue 09–11). Mon reads «5/8», no Overtime. |
| AC-03 | weekend | Book Sat 10:00 + 4h by the clock → Sat 10:00–14:00; Sat reads Overtime. The same on a public holiday. On a leave day the save lays it out from the next working time like ordinary work. |
| AC-04 | past midnight (amended by D-07, D-08) | By the clock, Mon 22:00 + 3h → Mon 22:00–24:00 + Tue 00:00–01:00 (D-09; ~~two allocations, schedule-effort-allocations D-22~~ one allocation since planner-tracker D-01); the form previews «Ends Tue 10:00» and saves. Mon 09:00 + 20h → Mon 09:00–24:00 + Tue 00:00–05:00 (D-09, ~~two allocations~~ one, planner-tracker D-01). ~~Refused at save with «must end by 24:00».~~ |
| AC-05 | pushed | A Mon 09:00 + 9h, O Mon 18:00 + 3h by the clock, B after it. A grows by 1h → A ends Tue 10:00, O is Tue 10:00–13:00, B follows from 13:00. History: A `changed`, O and B `shifted`. |
| AC-06 | pushed into the evening | The chain pushes O (3h, by the clock) to start Tue 17:00 → O Tue 17:00–20:00. Pushed to Tue 23:00 → Tue 23:00–24:00 + Wed 00:00–02:00 (D-09), ~~the Wednesday piece its own allocation (D-22)~~ one allocation (planner-tracker D-01). |
| AC-07 | gap by clock | A Fri 09:00 + 9h, O Sat 10:00 + 4h by the clock. A shrinks to 8h → O stays Sat 10:00–14:00. O starting exactly at A's end (Fri 18:00) is pulled back with A. |
| AC-08 | split | O by the clock inside A splits A into A1 → O → A2 (schedule-effort-allocations AC-03); A2 goes on from O's end. |
| AC-09 | events | A holiday added on O's start day keeps O by the clock. Leave booked on it moves O from the next working time (AC-03). Reflow stays from today on (schedule-effort-allocations D-08). |
| AC-10 | rename | Every view that read «Overbooked» reads «Overtime», with the same tint, figure and note. Team totals count Overtime people. |
| AC-11 | gestures | Moving a by-clock bar on day and timeline views keeps the mode and previews the clock layout and what moves; resizing its right edge changes its estimate by the clock to 24:00 and on over later days' working windows (D-07). Keyboard (M, E) the same. |
| AC-12 | own schedule | An employee may book, move and remove their own by-clock work, as ordinary work (own-schedule-editing). |
| AC-13 | limits | Past the employment end or project close, by-clock pieces are flagged needs attention like any piece (schedule-effort-allocations AC-08). |

## 5. What this changes

| Doc | Item | After this feature |
|---|---|---|
| schedule-effort-allocations | D-02 (layout over working hours only), AC-02 | Amended: an allocation laid out by the clock may book its start day outside the window (D-01–D-03 here). |
| schedule-effort-allocations | D-05 gap rule | Amended: the gap before a by-clock allocation is measured in clock time. |
| working-day-lunch | Overbooking display («Overbooked») | Renamed to «Overtime» (D-05); the threshold is unchanged. |
| `CONTEXT.md` | overbooking; time overlap | Overbooking is shown as Overtime, and work outside the window is possible by the clock. |

## 6. Open questions

1. Payroll or reporting of overtime hours (a total per person per month)? Not in scope; the figures are there to read.
2. Should a manager approve overtime? Assumed no: booking it is the approval.

## 7. As built (2026-12-10)

Commits f05d225 (rename), f36a883 (domain), bc8a1e7 (migration), 1881f24 (contracts), 172915e (api), 2c5601e (web). Decision record: [ADR-0001](./adr/0001-lay-out-by-the-clock-in-the-queue.md); release: [release.md](./release.md).

**Names chosen**

| Concept | Name |
|---|---|
| Layout mode | `byClock` (domain `WorkAllocation.byClock`, `NewWorkTerms` / `WorkChange.byClock?`, contract `AllocationTerms.byClock?`, `AllocationTermsChange.byClock?`, `LayoutPreviewQuery.byClock`); column `scheduling.allocations.by_clock boolean NOT NULL DEFAULT false` (migration `0012_scheduling_by_clock`) |
| Start day open by the clock | `isOpenByClock(calendar, date)` in `domain/work-calendar.ts`: false on leave, before the employment start and after its end |
| Layout | optional last argument `byClock` on `layout`, `layoutPastLimits`, `estimateUntil` (`domain/layout.ts`) |
| Midnight rule (D-03) | ~~rule `ends_after_midnight`, `fitsBeforeMidnight`, preview `endsAfterMidnight`~~ — removed by D-07 (base contract 0.9.0) |
| Create default (D-07; *by the estimate since planner-tracker D-06, `byClockByEstimate`*) | `createAllocation` and the create layout preview default `byClock` to `true` (application `create-allocation.ts`, `layout-preview.ts`); contract `AllocationTerms.byClock` stays optional, documented as default true (OpenAPI `default: true`); the domain `NewWorkTerms.byClock` still defaults to false, so the import stays ordinary |
| Mode change alone | reflow operation `{ kind: 'relayout'; id }`; history records `changed` (switching on shows `afterSpan.byClock: true`) |
| Reads | `byClock` always on `AllocationBar` and `WorkAllocationDetail`; only when true on `AllocationMove` and `HistorySpan` (optional in the schemas) |
| Form | checkbox «Any time (outside working hours)», ticked on every create (D-07); `outsideWindow` and `TimeSelection.byClock` removed |
| Bar marker | lucide `ClockIcon`, `data-mark="by-clock"`, «booked by the clock» in tooltip and accessible name |

**Rulings made while building** (beyond §3; change them here if wrong)

1. A one-day piece with a time counts as allocated on any day, weekends and public holidays included; older multi-day segments still count only on working days. Without it a Saturday booking never reads Overtime (AC-03).
2. ~~The midnight rule …~~ Removed by D-07: no save checks 24:00 any more; a by-clock layout past 24:00 goes on over the next working days' window, whether booked, resized, switched or pushed.
3. A fresh layout (insert, move, push, pull, a split's second part, an event) opens the day it starts from; growing or joining from its own end keeps its stored start day. An event holding an allocation at today while its start lies earlier lays today out over the window.
4. The clock-time gap before a by-clock allocation does not count closed-project blocks.
5. `relayout` starts from the allocation's own start, or from the previous allocation's end if later, and stores that instant as its start; the chain behind is pushed or pulled as for a resize.
6. Gestures on a by-clock bar: a move steps through every hour or quarter of every non-leave day in view, reaching back like an ordinary bar (D-07: a start before the window can now end in it); a resize steps through the start day by the clock, then later days' working time. Since D-07 no position is refused past 24:00; a refused position would still be dropped and the rest numbered again, so one key press is one listed position. On the day view a by-clock move reads the pointer over each day's whole 00:00–24:00, and its preview widens the aimed day's cell to the aimed clock time.
7. Leave: `byClock: true` on a leave change answers `interval_on_leave`; `false` is a no-op.
8. Contract delta folded into the base contract as 0.8.0; the delta file stays as history. D-07 bumps it to 0.9.0.
9. Web: the form shows a static Overtime hint, not a computed one (the preview returns no day loads); timeline blocks keep their «outside working hours» dotting next to the clock mark. (The midnight check from the server preview went with D-07.)
10. D-07 (2026-12-10): the web always sends `byClock` on create as the box says (unticked → `false`), since the api now reads a missing `byClock` as `true`. Test helpers that create through the api and assert the window layout pass `byClock: false`; the db seed helpers (`makeAllocation`) write rows directly with the column default `false`, i.e. ordinary.

**Known gaps** (not blocking)

- The gesture preview panel doesn't name the mode, and its step text still says «working minutes».
- «Use current» in the version-conflict view doesn't reset the checkbox.
- The OpenAPI files were not linted (spectral isn't installed).
- AC-03 on a public holiday, AC-06–AC-09, AC-11 and AC-13 are covered by domain and application tests only, not through HTTP or e2e.
