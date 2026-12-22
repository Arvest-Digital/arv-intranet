---
status: Accepted
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-10"
feature_size: M
ticket: "BRIEF D-01–D-07 (see docs/features/scheduling/decisions.md); findings S-9"
---

# 0001 — Lay out an allocation by the clock on its start day, inside the person's queue

- **Status:** in force, amended by OT D-07, OT D-09, PT D-01 and PT D-10: there is no midnight limit (by-clock work goes on from 00:00 of the next open day, in the same booking), and new work is ordinary, its mode decided by where it lies (PT D-12, PT D-14). The «must end by 24:00» rule and the «Any time» checkbox below no longer hold.
- **Date:** 2026-12-10
- **Deciders:** dmitro.b (author / owner), ruling of 2026-12-10 on findings S-9

## Context

Since [schedule-effort-allocations ADR-0001](./sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md) an allocation is a start + estimate laid out back-to-back over the person's working hours, in a per-person queue that never overlaps and ripples, splits, pulls and reflows. Since [working-day-lunch ADR-0001](./wdl-0001-widen-the-working-window-by-one-hour-capacity-unchanged.md) those working hours are a window of capacity + 60 min (09:00–18:00 for 40h / 5). The layout never books outside the window, so a day can never hold more than it (BRIEF §2 F-1, F-2).

The owner wants work booked at any time (BRIEF §1): a release evening or a Saturday on top of a full day (crunch), and a day shifted to 15:00–20:00 (someone away in the morning). A day whose work exceeds the window should read «Overtime». The overbooking rule already judges such a day (F-4); the queue just never produced one, except work on leave.

This ADR fixes how an allocation outside the window is stored and laid out, and how it lives in the queue.

## Decision drivers

- BRIEF D-01: work never overlaps; ripple, split, pull and reflow keep working for every allocation (schedule-effort-allocations D-04–D-08).
- BRIEF D-02, D-03: one layout rule whoever moves the allocation; any day except leave; never across midnight (midnight part amended by D-07, see «Amendment»).
- BRIEF D-04, D-05: the Overtime threshold is the existing window (working-day-lunch C2); the rule and its api names stay.
- The shifted-day case (AC-02) must not read Overtime: the total stays within the window, only the hours lie outside it.
- One additive column, contract changes additive, no new package or module edge.

## Considered options

1. **Fixed block outside the queue.** An evening or weekend booking is a block with a fixed start and end that the queue flows around, like a closed-project allocation today (schedule-effort-allocations ADR-0001, ruling 2). Ripple never moves it; the work in front of it splits around it.
2. **A layout mode «by the clock» in the queue.** A per-allocation flag (`by_clock`). The allocation's start day is open 00:00–24:00 (unless leave), every later day it reaches is the ordinary working window. It stays in the queue: ripple, split, pull and reflow move it and lay it out again from its new start with the same rule. At save it must end by 24:00 of its start day. The gap before it is measured in clock time.
3. **Stretch the day window.** Let a planner widen one person's window on one day (e.g. 15:00–20:00 or 09:00–21:00) as a per-day override in org or scheduling, and keep the layout over the (stretched) window unchanged.

## Decision outcome

**Chosen:** Option 2, by the owner on 2026-12-10 (D-01). It covers both cases with one rule and leaves the queue's guarantees in place: work never overlaps, and every allocation, ordinary or by the clock, moves the same way.

- **Option 1 (fixed block)** was rejected in D-01/D-02. A fixed block does not move when the work before it grows, so A growing by an hour would split around the evening block or run into it, and the planner would have to move the evening by hand. The owner wants the queue to carry it along (AC-05: A grows, O moves to Tue 10:00–13:00, now inside the window and no longer Overtime). A fixed block would also add a second kind of fixed anchor to reflow next to closed projects and leave.
- **Option 3 (stretch the window)** was rejected. A stretched window changes the day's working hours, not one allocation: every ordinary allocation that reflows through that day would also land in the evening, and the threshold for Overtime (the window) would grow with it, so the crunch case would never read Overtime (against D-04). It also needs a new per-day record, its owner (org or scheduling) and its own UI, which a per-allocation flag does not.

### As built (2026-12-10)

- Column `scheduling.allocations.by_clock boolean NOT NULL DEFAULT false` (migration `0012_scheduling_by_clock`, drizzle-generated); a leave row with `by_clock` true is a defect.
- Domain: `isOpenByClock` (`work-calendar.ts`, false on leave and outside the employment), an optional `byClock` argument on `layout`, `layoutPastLimits` and `estimateUntil`, and `fitsBeforeMidnight` (`layout.ts`). Reflow entries carry the mode and keep it; a new operation `relayout` lays one allocation out again when only its mode changes (`reflow.ts`). The midnight rule is `ends_after_midnight` in `AllocationTermsRulesBroken` (`errors.ts`, `effort-allocation.ts`).
- Which day is open by the clock: a fresh layout (insert, move, push, pull, the second part of a split, an event) opens the day it starts from; growing or joining from its own end keeps its stored start day.
- Contract: `byClock` on create, change and the layout preview; on reads it is always sent on bars and the detail, only when true on moves and history spans. Folded into the base contract 0.8.0.

### Amendment — D-07 (owner, 2026-12-10)

The owner ruled «Давай сделаем все задачи по умолчанию Any time» (BRIEF D-07; options shown: tick «Any time» automatically by the estimate, always on by default, remove the midnight limit — the owner chose the default and removing the limit). This changes two parts of the decision above; option 2 itself stands.

- **No midnight limit.** The save no longer refuses a by-clock allocation that runs past 24:00 of its start day: the layout lays it out by the clock to 24:00 and the rest over the working window of the next working days, the same rule a push already used (D-02). Removed: `fitsBeforeMidnight`, the `ends_after_midnight` rule (domain, presenter, contract), the preview's `endsAfterMidnight`, the web's «must end by 24:00» message and held-back save, and the gesture tables' dropping of positions past 24:00. A by-clock move now reaches back before the window like an ordinary one.
- **By the clock is the default for new work.** The form ticks «Any time» on every create path; the api books a create without `byClock` by the clock, and previews a create without it the same way (application default; the contract field stays optional, documented `default: true`). A change without `byClock` keeps the mode; leave is never by the clock. The domain create still defaults to ordinary, so the file import, which runs it directly, books ordinary rows.
- Base contract 0.9.0.

Consequence: the «Negative» bullet on the midnight rule below no longer holds — nothing is refused at 24:00; a long by-clock booking reads Overtime on its start day and fills the following windows.

### Amendment — D-08 (owner, 2026-12-11)

The owner ruled «резать аллокации, если они вылазят за пределы дня» (BRIEF D-08; schedule-effort-allocations D-22). Option 2 and the D-07 layout stand: the start day runs by the clock to 24:00, later days are the working window. **Every later day is its own allocation**: the reflow cuts the layout into one split part per day, each keeping the mode. Two caps on the start day were tried the same day and dropped by the owner: the window's end (it broke the shifted day, AC-02) and a window's length, 9 h («лимит на 9 часов в день нам не подходит»).

### Amendment — D-09 (owner, 2026-12-11)

«Пусть новая часть создается с 00:00 следующего дня» (BRIEF D-09). A by-clock layout now runs in clock time throughout: past 24:00 it goes on from 00:00 of the next open day (leave and days outside the employment skipped), not over the next working window. In code: `layout` and `estimateUntil` take every later open day whole when the start day was open by the clock; `layAround` lays a by-clock entry out by the clock wherever it (re)starts; the gesture resize steps count every open day by the clock. Work already at 00:00 is pushed by the queue; a part of the same split there joins (D-20, same day); each day stays its own allocation (D-22).

## Consequences

**Positive**
- One rule set still answers every write and event: create, change, gestures, ripple, split, pull and reflow lay a by-clock allocation out with `byClock` and keep its mode. The no-overlap property test covers by-clock entries and the `relayout` operation.
- The Overtime state needs no new rule: the overbooking rule (F-4) now sees days over the window because the queue can produce them. The shifted day (AC-02) stays within the window and doesn't read Overtime.
- Additive change: one boolean column with a default, optional contract fields, one new rule value. Existing allocations keep their layout (`by_clock` false).

**Negative**
- A by-clock allocation pushed by the queue may end up inside the window (AC-05) or run into the evening up to 24:00 and then carry over to the next working day (AC-06). The planner sees the result, not a fixed evening; this is the owner's call (D-02).
- The midnight rule applies at save only. Work the queue pushes past 24:00 is carried over, not refused; changing only its title still saves (the rule is checked when the start, estimate or mode changes).
- Capacity reads changed: a one-day piece with a time now counts on any day, including weekends and public holidays, so a Saturday booking reads Overtime (AC-03). Older multi-day segments still count only on working days.
- Gestures on a by-clock bar step through every hour or quarter of every non-leave day in view, and positions refused past 24:00 are dropped, so step numbers can skip.

**Neutral**
- The gap before a by-clock allocation (schedule-effort-allocations D-05) is measured in clock time, not counting closed-project blocks; before an ordinary allocation it is still working time. An evening or Saturday block that doesn't touch its predecessor stays put when that one shrinks (AC-07).
- Names in code and api stay `overbooked` / `overbookedDays`; only the copy reads «Overtime» (D-05, CONTEXT.md «overbooking»).
- Import is unchanged: rows are ordinary allocations.

## Links

- Brief: section references are to `git show ec0d17c:docs/features/overtime/BRIEF.md`; decisions: [OT](../decisions.md#ot-overtime) §2 F-1–F-5; §3 D-01–D-06 and defaults; §4 AC-01–AC-13; §5
- Contract: the stage's delta was folded into the [base contract](../contracts/openapi.yaml) 0.8.0
- Amends: [schedule-effort-allocations](../decisions.md#sea-schedule-effort-allocations) D-02, D-05; [working-day-lunch](../decisions.md#wdl-working-day-lunch) overbooking display
- Related ADR: [schedule-effort-allocations ADR-0001](./sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md), [working-day-lunch ADR-0001](./wdl-0001-widen-the-working-window-by-one-hour-capacity-unchanged.md)
