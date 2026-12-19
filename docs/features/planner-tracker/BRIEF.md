---
status: Draft
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-16"
feature_size: "L"
ticket: "Owner review of the allocation rules (ALLOCATION-RULES.md), 2026-12-12"
---

# Brief — planner-tracker

The schedule becomes a **planner-tracker**. It plans work days and weeks ahead, and it tracks progress in real time. This brief records why the current allocation rules feel implicit, the owner's rulings of 2026-12-12, and the stages that build them. The [tasks](./tasks/_epic.md) cover stage 1. Later stages get their tasks when they start.

## 1. Raw idea (owner, 2026-12-12)

> «Основная идея — Планер-трекер. То есть это дает возможность как планировать работу в долгую (например на несколько недель/дней вперед), так и должно давать возможность отслеживать прогресс в real-time. Сейчас на UI многие вещи работают не явно (например переносы задач, моменты склейки и т. д.).»

Requirements:
1. Work can be booked at any time, whatever the working schedule, and the time scale shows it.
2. Joining is smarter: two parts of an allocation that touch are joined.
3. Moving across 24:00 is intuitive. A booking moved past midnight goes on from 00:00 of the next day and pushes what it runs into. A booking dragged back pulls its after-midnight part back with it.

## 2. Why it feels implicit today

| # | Finding | Where |
|---|---|---|
| F-1 | **A booking is stored as one allocation per day** ([schedule-effort-allocations](../schedule-effort-allocations/BRIEF.md) D-22). A booking over midnight becomes two allocations, each with its own id, estimate and history. This causes «5 other allocations moved», `split` in history instead of a shift, «All N parts» on remove, and `AllocationMove.dayPart`. | `reflow.ts` `cutIntoDays`; `gesture-outcomes.ts` `stepOf`; `routes/board-actions.ts` |
| F-2 | **Parts never join across a day.** `meet` needs one date, and Mon 24:00 and Tue 00:00 are different dates, so the two halves of a booking over midnight stay apart forever. | `reflow.ts:855` |
| F-3 | **Joining depends on invisible state**: whether the time between two parts was free before the save or vacated by it. | `reflow.ts` `meet` |
| F-4 | **Four pull rules**: contiguous in working time, contiguous in clock time for by-clock work, a manual pull never crosses a day, events do cross. A push crosses days, a pull does not. | `reflow.ts` `ripple` |
| F-5 | **Two modes with different geometry.** An ordinary bar dropped at 20:00 snaps to the next morning, a by-clock bar stays at 20:00. On the week view a day cell is the working window, widened per row to the by-clock work in it, so the scale differs between rows and changes during a drag. | `gesture-outcomes.ts`, `day-view.ts` |
| F-6 | **By-clock is the default for every new booking** (overtime D-07), so 20 h from Mon 09:00 runs Mon 09:00–24:00 and Tue 00:00–05:00 without a break. That is useless for planning days or weeks ahead. | `create-allocation.ts`, `allocation-dialog.tsx` |

The requirement-3 scenario on the current code: A by the clock Mon 20:00–23:00 (3 h), B Tue 00:30–02:00. Drag A to 22:00: A becomes Mon 22–24 (2 h) plus a separate A′ Tue 00–01, and B is pushed to 01:00. Drag A back to 21:00: A becomes Mon 21–23 (2 h, not 3), A′ stays on Tuesday, and B stays at 01:00.

## 3. Decisions (owner, 2026-12-12)

| # | Question | Decision |
|---|---|---|
| D-01 | A booking that runs past midnight or onto later days: one record, or one allocation per day? | **One booking, drawn per day.** It is one allocation whose day pieces live in `allocation_segments`, as before schedule-effort-allocations D-22. Dragging any piece moves the whole booking by the same delta. Dragging back shortens or removes the part after 00:00. Remove and history act on the whole booking. **Supersedes** schedule-effort-allocations D-22 and the day rule of D-20 (2026-12-11). |
| D-02 | When do parts join? | *(Amended by D-13, 2026-12-16: on the clock or by following, same mode.)* **When they touch**: two parts of one split (same `split_root`) with no free time between them join, measured in the later part's own time (clock time for by-clock work, working time for ordinary work). Midnight counts as touching (24:00 = 00:00), and so do a night, a weekend or leave between ordinary parts. The kept part takes the whole estimate. Stage 1 keeps the vacated-time case (S-6). Stage 2 replaces it with «follows» (D-05). |
| D-03 | Gestures on a booking with several day pieces | *(Amended by D-11, 2026-12-16: on views with hours a gesture takes its day's run; the explicit detach controls are gone.)* Any piece grabs the whole booking. The right-edge resize sits on the booking's last piece and changes the estimate. **Detach a day** on purpose: Alt-drag of a piece, or «Detach this day» in the popover. That day becomes its own part of the split (D-06), and the pieces before and after it stay where they are. |
| D-04 | Pushed work, when the push goes away (B pushed by A, A dragged back) | **It returns.** Every allocation remembers where it was put (its **anchor**). The queue may push it later, and it returns when the time frees up, never earlier than its anchor. A pushed bar shows «+Nh» and a mark at its anchor. *(stage 2)* |
| D-05 | Work placed right after other work | **Follows it.** An allocation created or dropped exactly at another's end, and the continuation a split creates (A2 after X), follows the one before it both ways (push and pull). A link mark between the bars shows it, and a click on the mark unlinks the allocation, which then anchors at its current start. D-04 and D-05 replace the inferred contiguity rules: schedule-effort-allocations D-05's gap rule, «a manual pull never crosses a day» (D-22) and the vacated-time join (D-20 S-6). *(stage 2)* |
| D-06 | Default layout of a new booking | *(Superseded by D-10, 2026-12-16.)* **By its estimate.** An estimate up to the person's working window (capacity + reserve, 9 h at 40 h / 5) is a block by the clock. A longer one is laid out over working days. The form shows the choice with a preview and can switch it. This is a default, not a limit: a 12 h block by the clock can still be chosen. **Supersedes** overtime D-07 «Any time by default». *(stage 3)* |
| D-07 | Any time on the time scale | *(Mode on a drop superseded by D-12, 2026-12-16.)* Every view shows each day as 00:00–24:00 on **one scale for all rows**: the working window wide, evenings and nights narrower but visible and reachable. No per-row widening. An ordinary bar dropped outside the working window starts where it was dropped and turns by-clock, and the preview says so. **Amends** overtime «gestures never change the mode». *(stage 3)* |
| D-08 | What does real-time tracking start with? | **A «now» line with quick actions.** The booking under «now» shows elapsed of estimate («1h 40m of 3h») and three actions: «Done now» (end = now), «+30m / +1h», «Switch to…» (insert at now, splitting the current one, D-06). All three run existing queue operations. The company time zone is `COMPANY_TIME_ZONE` (`apps/api/src/env.ts`). *(stage 4)* |
| D-09 | Plan and fact | **Kept apart**, after D-08. Logged time is stored separately from the plan: progress = logged / estimate, and the plan stays as the baseline. Once logged time exists, the D-08 actions log fact and leave the plan alone. Until then they change the plan. *(stage 5)* |

Defaults taken without asking (change them here if wrong):

- **Stored data.** Allocations cut by D-22 are contiguous parts of one split, so D-02 joins them on the next save in the person's chain. No data migration.
- **Remove.** Remove takes the whole booking. «All N parts» (schedule-effort-allocations D-21) stays for parts that other work separates (A1 → X → A2).
- **Manual pull in stage 1.** «A manual pull never crosses a day» stays until stage 2 replaces it. Its reason (D-20 refilling a shortened day from the next day's part) is gone, but anchors are the real fix.
- **Contract.** `AllocationMove.dayPart` stays in the schema as optional and is no longer sent. Removing it would break strict clients, so it is deprecated instead.
- **History.** A save that joins old day parts records `joined` on the kept part and `removed` via join on the others (schedule-effort-allocations AC-23).
- **Grid preview.** While a gesture runs, every allocation it would move is drawn at its new place on the grid as an outline marked «+Nh» / «−Nh». The parts that would join are drawn as one outline. The text panel stays. *(stage 1, from the existing outcome table)*

Rulings made while building stage 2 (change them here if wrong):

- **Following ordinary work.** Ordinary work starts «at the end» of other work when no free working time lies between them. So work put at Tue 09:00 follows work that ended Mon 18:00, the same test the old contiguous chain used.
- **Leaving hands the place on.** When work is removed or moved away, the work that followed it takes its anchor and its «follows». This is how A1 → X → A2 joins after X moves away.
- **A move settles first.** The queue closes up behind the moved work before it lands, so whether it lands «at the end» of other work is judged where that work now is. One consequence: dragging A onto the next day where B followed it puts B first and A after it, like reordering a list.
- **Stored data.** Rows without an anchor are anchored at their start. They follow the work before them when no free time lies between, judged on the calendar their layout was made on. They are written with an explicit anchor on their next change.
- **«Already in place» is untouched.** Work whose layout comes out as stored is not written, even if a step of the save moved it and moved it back.

Rulings made while starting stage 3 (change them here if wrong):

- **The window D-06 compares with** is the person's usual one: daily share of the contract hours plus the reserve, whatever the start day. A 6 h booking on a Saturday is by the clock. An incomplete record books by the clock, since an ordinary layout has no working time to take.
- **Which drops turn by-clock (D-07).** Only a move on the hour or quarter step, of ordinary work, to a start outside that day's working window. The weeks board, the right-edge resize and detach keep the mode. By-clock work never turns ordinary by a gesture.
- **The one scale (D-07)** is per grid: its window runs from the earliest working-day start to the latest window end among the rows shown (09:00–18:00 when none has one) and takes 60 % of a day column; the other hours share 40 %. The one-day timeline stays linear 00:00–24:00, which is already one scale. Day columns widen from 72px to at least 160px (the window gets about 96px), because a short bar that follows another must keep room to grab between its link mark and its resize handle.
- **Contract 0.13.0, additive:** `LayoutPreview.byClock` and `GestureStepOutcome.byClock`, the mode the save would use.

Rulings made while starting stage 4 (change them here if wrong):

- **Where «now» comes from.** The api says the moment it answered, on the company-time-zone calendar (`now` on the day view, the timeline and their own-schedule versions; kernel `Today.now`). The browser moves it on by its own clock, so the web needs no time zone. The line appears after the page mounts, never in the server's HTML.
- **Where the line is.** On the timeline and the day grids (week view, 2-week day view, own schedule), on today's column or track. Not on the weeks board, which has no hours.
- **Who sees what.** Everyone who opens the booking under «now» sees «1h 40m of 3h». Only editors see the actions.
- **«Done now»** saves the time laid out before now, to the nearest quarter hour and at least a quarter, as the new estimate (a right-edge drop). **«+30m / +1h»** add to the estimate. **«Switch to…»** opens «New allocation» for the person at now, to the nearest quarter hour; the create splits the booking there (schedule-effort-allocations D-06), and its mode follows its estimate (D-06).
- **Contract 0.14.0, additive:** optional `now` on `DayView`, `MyDayView`, `Timeline` and `MyTimeline`.

Owner rulings on open question 1 (2026-12-13), and rulings made while building stage 5 (change them here if wrong):

- **Form of the fact (owner): a timer and spans.** Logged time is spans of clock time on the company calendar (start–end) per work allocation, entered by hand or by a timer; a running timer is a span without an end. Stored in `scheduling.time_entries`.
- **Who logs (owner): the person and planners**, the same writers as the plan. Everyone who may open the allocation sees its logged time.
- **D-08 with fact (owner): as D-09 says.** Until time is logged, the quick actions change the plan; once any is logged, «Done now» stops the running timer, «+30m / +1h» log that much ending now (stopping the running timer at its start), and the plan stays the baseline.
- **Rules.** Whole minutes; the end after the start (across midnight too); nothing in the future; one person's logged time never overlaps, a running timer counting up to now; one running timer per person, so starting one stops the other at now; a stop under a minute drops the entry.
- **Plan changes keep the fact.** A join moves the later part's logged time to the part that stays. A split leaves it on the allocation it was logged on. ~~Work with logged time is not removed (`scheduling.has_logged_time`): its logged time is removed first.~~ *Changed by the owner 2026-12-17:* removing work deletes its logged time with it, a running timer too, in the same save; the Remove dialog says how much goes. `has_logged_time` is no longer answered (contract 0.18.0).
- **«Switch to…» with fact** opens «New allocation» as before; the running timer keeps running until it is stopped or another starts.
- **Built after stage 5 (2026-12-17, owner picked the recommended options):** «Logged time» changes an entry in place (a running timer only its start), and the views with hours («Days», «Day», my schedule) draw the fact next to the plan: a thin strip in the project's color under the project row's bars, at the hours it was logged, a running timer up to now. Bars carry `loggedPieces` on the day views and timelines (contract 0.17.0, additive). The weeks board draws no fact.
- **Contract 0.15.0, additive:** the time log routes and schemas, `loggedMinutes` and `timerStartedAt` on bars, and four error codes.

Owner rulings of 2026-12-16 (stage 6): one mode at creation, day views edit a day.

| # | Question | Decision |
|---|---|---|
| D-10 | The mode of new work | **Over the working windows, no choice.** The form has no «Any time» checkbox; a create, the import and the form book ordinary work. **Exception: «Switch to…»** starts the new work at now and books it by the clock when now lies outside the person's working window that day. **Supersedes** D-06 (mode by estimate). |
| D-11 | What a gesture in a view with hours takes | **The day it is on.** On the views with hours (the «Days» grid, the «Day» timeline, my schedule), a move or a right-edge resize of a bar acts on its day's piece together with the pieces glued to it through midnight (24:00 = 00:00), the **run**. The booking's other days stay where they are and the run becomes its own part of the split (an automatic detach). A booking that is one run moves and resizes whole. The weeks board still moves the whole booking and keeps its mode. «Detach this day», Alt-drag, the key D, «Follow previous / Unlink» and the click on the link mark are removed; «follows» stays automatic. **Amends** D-01, D-03 and the D-05 controls. |
| D-12 | The mode after a gesture in a view with hours | **The place decides.** The edited run is saved by the clock when its clock span from the drop leaves the working window of a day it is on (start or end: an evening, a night, a weekend, a holiday), and ordinary when it lies inside. A resize may go past the window end. **Supersedes** D-07 «by-clock work never turns ordinary by a gesture» and «a resize keeps the mode». |
| D-13 | When parts of a split join | **When they touch on the clock or one follows the other**, in the same mode: the later part starts where the earlier one ends with no free clock time between (24:00 = 00:00), or it follows it (D-05: a split's continuation, parts stored by D-22). A night, a weekend or leave between parts that do not follow keeps them apart, so a day edited on its own stays apart. **Amends** D-02 (AC-06: ordinary parts over a night join only when the later one follows). |
| D-14 | A create outside working time (owner, 2026-12-17) | **Asked on save.** When ordinary work would start later than asked (a weekend, a public holiday, an evening or a morning before the window), «Create allocation» asks: **book it where asked**, by the clock, or **move it** to the next working time, ordinary. Each choice says where it ends. Not asked when the clock booking would not start there either (leave), nor for «Switch to…», which is by the clock outside the window already. **Amends** D-10 and AC-25. |
| D-15 | The project filter (owner, 2026-12-18) | **It narrows the bookings, not the people.** On the weeks board, the day view and the day timeline a chosen project keeps every person (the team filter still narrows them) and shows under each only that project's row; leave rows too, unless the project is that leave. A person's figures (day and week plaques, the day rail, free time, overtime) stay over all their work. An unknown project, or a leave project the viewer may not filter by, still shows nothing. **Amends** resource-scheduling AC-02. |
| D-16 | The day timeline by project (owner, 2026-12-19) | **«Day» groups by project too**, with the board's «By people / By project» switch; `view=project` is kept between «Weeks», «Days» and «Day», and a day header of the days by project opens «Day» by project. Each project's header row shows, on the axis, when anyone works on it that day (their bookings joined, in its colour) and its hours after the last span; a leave group's shows who is away. Under it, one row per person with only their bars on the project; the name carries the team and the day's working hours (or the day's state). **No day rail and no day figure**: a person's figures are the view by people's. Open projects also list their members with no work that day, on empty rows; a click or selection on a person's row books on that project, leave rows take none. Gestures, the «now» line, logged time and «Collapse all» work as by people. The footer has no «Rail» switch. |

Defaults taken without asking (change them here if wrong):

- **Run.** Pieces on adjacent days where one ends at 24:00 and the next starts at 00:00. Leave between two pieces ends a run.
- **Which grabbed day.** The table of steps and the save name the grabbed day (`date`, `detachDay`). Left out, a move takes the first run and a resize the last. A day the booking no longer has a piece on (a view loaded before another save) takes the whole booking, so the drop meets the version check (AC-17).
- **A follower that changes mode** checks again whether it still follows, in its new mode: ordinary work at the next morning that turns by the clock is anchored where it is, not pulled to the evening end of the work before it.
- **Resize of a run.** The new estimate is the run's clock time from its start to the dropped end. Growing a run pushes the work after it; the booking's other runs stay anchored where they are.
- **Mode on the weeks board** is kept, as before: whole booking, a working day a step.
- **Existing by-clock bookings** keep their mode until a gesture in a view with hours puts them inside the window.
- **The api keeps** `byClock` on a create and a change, `follows` and `detachDay` on a change, and the gesture kind `detach` (an alias of a move with `date`), so no client breaks. The web no longer sends `follows`.
- **The «Booked by the clock» note** in the popover stays, as the only place that names the mode.

## 4. Acceptance criteria — stage 1

| AC | Story | Criterion |
|---|---|---|
| AC-01 | over midnight | By the clock, book A Mon 22:00 + 3h → **one** allocation with pieces Mon 22:00–24:00 and Tue 00:00–01:00. The saved dialog, popover and history name one allocation of 3 h. No other allocation is created. |
| AC-02 | over days | Ordinary work, window 09:00–18:00: A Mon 09:00 + 20h → one allocation with pieces Mon 09–18, Tue 09–18, Wed 09–11 (schedule-effort-allocations AC-01). |
| AC-03 | drag over midnight | A by the clock Mon 20:00–23:00 and B Tue 00:30–02:00. Move A to Mon 22:00 → A Mon 22–24 + Tue 00–01 (one allocation), B Tue 01:00–02:30 (`shifted`). Then move A to Mon 21:00 → A Mon 21:00–24:00, nothing of A on Tuesday. *(B returns to 00:30 in stage 2, AC-10.)* |
| AC-04 | grab any piece | Moving A by its Tuesday piece moves the whole booking by the same delta (the outcome table is per allocation; the grab point only sets the offset). |
| AC-05 | join at midnight | Parts A1 Mon 22:00–24:00 and A2 Tue 00:00–01:00 of one split (stored, e.g. cut by D-22) → the next save in the person's chain joins them into A1: Mon 22–24 + Tue 00–01. History: A1 `joined`, A2 `removed` via join. |
| AC-06 | join over the night | Ordinary parts A1 Mon 09–18 and A2 Tue 09–18 of one split, no free working time between → joined on the next save. A2 starting Tue 10:00, with Tue 09:00–10:00 free → stays apart. |
| AC-07 | free time keeps apart | By-clock parts A1 Mon 20:00–22:00 and A2 Tue 10:00–11:00 (free clock time between) stay two allocations. A1 grown until it touches A2 → joined. |
| AC-08 | detach a day | A Mon 09–18, Tue 09–18, Wed 09–11 (ordinary). Alt-drag the Tuesday piece to Thu 09:00 → A Mon 09–18; A′ (the old Tuesday, 9 h) Thu 09–18; A″ Wed 09–11. A′ and A″ are parts of A's split. Mon and Wed keep their time. The preview shows it before the drop. Keyboard: «Detach this day» in the popover, then M. |
| AC-09 | grid preview | During any move or resize, every allocation the step would move is drawn at its new place as an outline with «+Nh» / «−Nh», and parts that would join are drawn as one outline, on the timeline, the week view and the weeks board. |

Stage 2 ([T06](./tasks/t06-anchor-and-follows-domain.md)):

| AC | Story | Criterion |
|---|---|---|
| AC-10 | pushed returns | B pushed to 01:00 by AC-03 returns to 00:30 when A is dragged back. |
| AC-11 | follows | B created at A's end follows it: A shrinks by 1 h and B starts 1 h earlier, across a night for ordinary work too. |
| AC-12 | continuation | A1 → X → A2, with X moved away: A2 follows A1 and joins it, with no vacated-time rule. |

Stage 3 ([T09](./tasks/t09-mode-by-estimate.md)–[T13](./tasks/t13-e2e-and-docs.md)):

| AC | Story | Criterion |
|---|---|---|
| AC-13 | mode by estimate | 40 h / 5. A create of 3 h at Mon 20:00 without a mode is by the clock: Mon 20:00–23:00. A create of 20 h at Mon 09:00 without a mode is over working days: Mon 09–18, Tue 09–18, Wed 09–11. 9 h is by the clock, 9¼ h is not. An explicit mode wins. |
| AC-14 | form | «New allocation» shows the mode the estimate chose, with the preview, before saving, and can switch it. Once switched, the user's choice is kept when the estimate changes. |
| AC-15 | drop outside the window | Ordinary A Mon 10:00–13:00, window 09:00–18:00. Drag A to Mon 20:00 → A Mon 20:00–23:00 by the clock; the preview says «turns by the clock» before the drop. |
| AC-16 | one scale | Two people with windows 09:00–18:00 and 10:00–14:00 on one week view: 12:00 on a day lies at the same x in both rows, and a by-clock bar Mon 20:00–23:00 lies inside Monday after the window. No row widens. |

Stage 4 ([T14](./tasks/t14-now-from-the-api.md)–[T16](./tasks/t16-now-e2e-and-docs.md)):

| AC | Story | Criterion |
|---|---|---|
| AC-17 | now line | The day grids and the timeline draw a thin line at now on today, moving with the clock. Without `now` from the api, no line. |
| AC-18 | time gone | A booking 13:00–17:00 and on to the next day (6 h), opened at 14:00, says «Now: 1h of 6h». A booking not under now says nothing. |
| AC-19 | quick actions | On it, an editor can press «Done now» (estimate 1h), «+30m» (6.5h), «+1h» (7h) or «Switch to…» («New allocation» for the person at 14:00, splitting it). Each is an ordinary save: past changes ask to confirm, a conflict shows the other values. Viewers see no actions. |

Stage 5 ([T17](./tasks/t17-logged-time-domain-and-storage.md)–[T19](./tasks/t19-logged-time-e2e-and-docs.md)):

| AC | Story | Criterion |
|---|---|---|
| AC-20 | timer | «Start timer» on a booking starts it at now; a timer running on other work of the person stops there. «Stop timer» ends it at now; under a minute nothing is logged. The bar shows a timer mark while it runs. |
| AC-21 | spans | In «Logged time…» an editor logs 23:00–01:00 (across midnight) and removes an entry. A span in the future or sharing time with other logged time is refused with the reason. |
| AC-22 | progress | A booking of 6 h with 1 h logged and a timer running for 30 min says «Logged 1h 30m of 6h estimated». The plan does not change. |
| AC-23 | D-08 with fact | On that booking under now, «Done now» stops the timer and «+30m» logs 30 min ending now; without logged time they change the estimate as in stage 4. |
| AC-24 | plan changes | Parts of a split that join keep all their logged time. Removing work with logged time is refused until its time is removed. |

Stage 6 ([T20](./tasks/t20-day-edits-domain.md)–[T23](./tasks/t23-day-edits-e2e-and-docs.md)), 40 h / 5, window 09:00–18:00:

| AC | Story | Criterion |
|---|---|---|
| AC-25 | create ordinary | «New allocation» has no mode. 3 h at Mon 20:00 asks on save (D-14): «Book at Mon 20:00» books Mon 20:00–23:00 by the clock, «Move to Tue 09:00» books Tue 09:00–12:00, ordinary; 20 h at Mon 09:00 books Mon 09–18, Tue 09–18, Wed 09–11. |
| AC-26 | switch in the evening | «Switch to…» at Mon 20:10 opens «New allocation» at Mon 20:15; saved with 2 h it is Mon 20:15–22:15 by the clock. At Mon 14:00 it books ordinary work from 14:00. |
| AC-27 | move a day | B ordinary Mon 09–18, Tue 09–18, Wed 09–11 (20 h). On the «Days» grid, drag Tuesday's bar to Tue 10:00 → a part of B Tue 10:00–19:00 by the clock (9 h). Mon 09–18 and Wed 09–11 stay where they were and nothing joins. |
| AC-28 | resize a day | Same B: drag Tuesday's end to 20:00 → Tue 09:00–20:00 by the clock (11 h), Mon and Wed stay. Drag it to 16:00 instead → Tue 09–16 ordinary, joined with Monday (it follows it), Wed 09–11 a part of its own. |
| AC-29 | midnight run | A by the clock Mon 22:00–24:00 + Tue 00:00–02:00. Drag the Tuesday piece 1 h later → Mon 23:00–24:00 + Tue 00:00–03:00, one allocation. Drag the Monday piece to Mon 20:00 → Mon 20:00–24:00, nothing on Tuesday. |
| AC-30 | back inside | A by the clock Mon 20:00–23:00, dragged to Tue 10:00 on the «Days» grid → Tue 10:00–13:00, ordinary. |
| AC-31 | weeks board | Dragging B one day later on the weeks board moves the whole booking (Tue, Wed, Thu) and keeps it ordinary. |
| AC-32 | no controls | No «Any time», «Detach this day», «Follow previous» or «Unlink» anywhere; Alt-drag is a plain drag; the link mark is not a button. |

## 5. Stages

| Stage | What | Where |
|---|---|---|
| 1 | One booking over days and midnight, join on contact, detach a day, grid preview (D-01–D-03) | `reflow.ts`, `gesture-outcomes.ts`, gesture layer and grids on the web. No migration. |
| 2 | Anchor and «follows», pushed work returns (D-04, D-05) | reflow core, one additive column, link and «+Nh» marks |
| 3 | Default mode by estimate, one 24 h day scale, start where dropped (D-06, D-07) | mostly web, application create default |
| 4 | «Now» line and quick actions (D-08) | web, api «now» |
| 5 | Plan and fact apart (D-09) | new table, logged-time UI |
| 6 | One mode at creation, day views edit a day, join on the clock (D-10–D-13) | `gesture-outcomes.ts`, `reflow.ts` detach and join, create default; gesture layer, form and popover on the web. No migration. |

## 6. What this changes

| Doc | Item | After this feature |
|---|---|---|
| schedule-effort-allocations | D-22, AC-25 (one allocation per day) | Superseded by D-01: one booking, drawn per day |
| schedule-effort-allocations | D-20 as amended 2026-12-11 (same day only) | Amended by D-02: parts join when they touch, across days and midnight |
| schedule-effort-allocations | D-05 gap rule, D-22 «a manual pull never crosses a day» | Replaced by D-04, D-05 in stage 2 |
| overtime | D-07 «Any time by default» | Superseded by D-06 in stage 3 |
| overtime | «Gestures never change the mode» | Amended by D-07 in stage 3 |
| overtime | D-08 «every later day is its own allocation» | Superseded by D-01 |
| `CONTEXT.md` | split | One booking over days, joined when parts touch |
| planner-tracker | D-06 (mode by estimate) | Superseded by D-10: new work is ordinary; «Switch to…» outside the window is by the clock |
| planner-tracker | D-07 «no gesture turns by-clock work ordinary», «a resize keeps the mode» | Superseded by D-12: in views with hours the place decides the mode |
| planner-tracker | D-01, D-03 (any piece moves the whole booking; detach on purpose) | Amended by D-11: in views with hours a gesture takes its day's run; the weeks board moves the whole booking |
| planner-tracker | D-02, AC-06 (join over a night in working time) | Amended by D-13: join on the clock or by following, same mode |
| schedule-daily-view | AC-21 (the timeline always one row per person) | Amended by D-16: it also groups by project |
| resource-scheduling | AC-02 (a project filter keeps only people with an allocation to it) | Amended by D-15: it keeps everyone and narrows their project rows; figures stay whole |
| planner-tracker | D-05 controls («Follow previous / Unlink», click on the link mark) | Removed by D-11; following stays automatic |

## 7. Open questions

1. ~~Stage 5: is fact logged per day per booking (timesheet), or as clock spans?~~ Ruled 2026-12-13: a timer and spans (§3, stage 5 rulings).
2. Stage 2: does a public holiday or leave that pushes an anchored allocation let it return when it is removed? Assumed yes: the anchor is the plan.
