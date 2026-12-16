# Release runbook — planner-tracker, stage 1

A booking over midnight or several days is one allocation again, parts of a split join when they touch across days, and a day of a booking can be detached ([BRIEF](./BRIEF.md) D-01–D-03, AC-01–AC-09).

- Owner: Tech Lead
- Status: draft

## What changes

- **No migration.** Allocations that schedule-effort-allocations D-22 cut into one allocation per day are contiguous parts of one split. The next save in a person's chain joins them (history: kept part `joined`, the others `removed` via join). Nothing changes until then.
- **Contract 0.11.0, additive.** `AllocationTermsChange.detachDay`, `GestureStepKind` `detach` with the `date` query parameter on `getGestureOutcomes`, and the rule `detach_day_not_in_booking`. `AllocationMove.dayPart` is deprecated and never sent.
- **Deploy order:** api, then web. The old web ignores a missing `dayPart`, so it keeps working against the new api.

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration` and the scheduling e2e pass on the commit being released.

## Smoke check

1. Book by the clock Mon 22:00 + 3h. One bar pair, one allocation of 3 h.
2. Drag it to 21:00. Nothing of it stays on Tuesday.
3. Alt-drag one day of a three-day booking to another day. The other days stay put.

## Release notes

- A booking that runs past midnight or over several days is one booking again: drag any of its days to move it all.
- Alt-drag (or «Detach this day») moves a single day of a booking.
- Split parts that meet again join automatically, also across midnight and over the night.
- While you drag, the board outlines where everything else would move.

---

# Stage 2 — anchor and «follows»

## What changes

- **One migration, additive.** `0013_scheduling_anchor.sql` (drizzle-generated) adds the nullable columns `anchor_on`, `anchor_at_minute` and `follows` to `scheduling.allocations`. Existing rows keep NULL: their start counts as the anchor, and «follows» is inferred from contact with the work before them until they are next written.
- **Contract 0.12.0, additive.** `follows` and `pushedMinutes` on bars and the detail, and `follows` on a change.
- **Behaviour:** pushed work returns to where it was put. Work placed right after other work follows it both ways, across the night too. The old rule «a manual pull never crosses a day» is gone.

## Steps

1. `DATABASE_URL=<direct url> pnpm db:migrate`, then `pnpm db:status` shows nothing pending. The old api ignores the new columns.
2. Deploy api, then web.
3. Smoke check: move A over B so B is pushed, then move A back. B returns to its place.

---

# Stage 3 — mode by estimate, one day scale, drop outside the window

## What changes

- **No migration.**
- **Contract 0.13.0, additive.** `byClock` on `LayoutPreview` and `GestureStepOutcome` (the mode the save would store). `AllocationTerms.byClock` left out now means «by the estimate» instead of «by the clock».
- **Behaviour:**
  - a create without a mode is booked by the clock when its estimate fits the person's usual window (9 h at 40 h / 5), otherwise over working days;
  - the week view, the 2-week day view and the own schedule draw every day 00:00–24:00 on one scale for all rows;
  - an ordinary bar dropped outside the working window turns by-clock and starts where it was dropped.
- **Deploy order:** api, then web. The old web always sends `byClock` on create, so it keeps its old behaviour against the new api; the new web leaves it out until the user chooses.
- **Load:** the hour-step move table of ordinary work now lists every hour of every open day (about 4× the positions). The 4-week worst case (a 40-allocation chain) stays within the 150 ms budget after memoising date arithmetic.

## Steps

1. Deploy api, then web.
2. Smoke check:
   1. New allocation of 3 h: «Any time» is ticked and says «Chosen by the estimate». 20 h: unticked, spread over working days.
   2. On the week view, 12:00 lines up in every row; an evening bar sits after the shaded window.
   3. Drag an ordinary bar to 20:00: the preview says it turns by the clock, and after the drop it runs 20:00 on.

## Release notes

- New work chooses its layout by its length: up to a working day it is booked as one block by the clock, longer work is spread over working days. You can still switch it.
- Every day on the week view runs from midnight to midnight on the same scale for everyone; evenings and nights are narrower and shaded, but you can drop work there.
- Dropping a bar in the evening, at night or on a weekend books it right there, by the clock.

---

# Stage 4 — the «now» line and quick actions

## What changes

- **No migration.**
- **Contract 0.14.0, additive.** Optional `now` on `DayView`, `MyDayView`, `Timeline` and `MyTimeline`: the moment the api answered in `COMPANY_TIME_ZONE`.
- **Kernel:** `Today` gains `now` (date and minute). Every Layer that fakes `Today` provides it.
- **Deploy order:** api, then web. The old web ignores `now`; the new web draws no line without it.

## Steps

1. Deploy api, then web.
2. Smoke check: on the week view and today's timeline a thin line sits at the current time. Open the booking under it: «Now: … of …». «+30m» adds half an hour; «Done now» ends it at now.

## Release notes

- A thin line shows the current time on the week view and the timeline.
- The booking you are on says how much of it has gone, and lets you finish it now, add 30 minutes or an hour, or switch to something else from now.

---

# Stage 5 — logged time, kept apart from the plan

## What changes

- **One migration, additive.** `0014_scheduling_time_entries.sql` (drizzle-generated) creates `scheduling.time_entries` with two indexes and a foreign key to `allocations` (no cascade). Nothing is backfilled.
- **Contract 0.15.0, additive.** Routes `GET|POST /scheduling/allocations/{id}/time-entries`, `POST …/time-entries/until-now`, `POST …/timer/start`, `POST …/timer/stop`, `PATCH|DELETE /scheduling/time-entries/{id}`; schemas `TimeLog`, `TimeEntry`; `loggedMinutes` and `timerStartedAt` on bars; codes `scheduling.invalid_time_entry`, `time_entry_not_found`, `time_on_leave`, `has_logged_time`.
- **Behaviour:** removing work with logged time is refused until its time is removed.

## Steps

1. `DATABASE_URL=<direct url> pnpm db:migrate`, then `pnpm db:status` shows nothing pending. The old api ignores the new table.
2. Deploy api, then web.
3. Smoke check: start a timer on a booking, see the timer mark; stop it after a few minutes; «Logged time…» lists the span and the booking says «Logged … of …».

## Release notes

- Log the time you actually spend, kept apart from the plan: start and stop a timer on a booking, or add a span in «Logged time…».
- A booking shows how much of its estimate is logged. Once time is logged, «Done now» stops your timer and «+30m / +1h» log that time instead of changing the plan.

---

# Stage 6 — one mode at creation, day views edit a day

## What changes

- **No migration.** Existing by-clock bookings keep their mode until a gesture on a view with hours puts them inside the working window.
- **Contract 0.16.0, schemas unchanged, defaults changed.**
  - `AllocationTerms.byClock` and the preview's `byClock` left out now mean ordinary work.
  - `getGestureOutcomes` takes `date` for `move` and `end` on the `day` and `quarter` steps: the gesture takes the grabbed day's run, and each step's `byClock` is the mode its place gives. `detach` is an alias of `move` with `date`.
  - `detachDay` on a change goes with `estimateMinutes` and `byClock`, takes the run, and on a booking of one run is a plain change.
- **Behaviour.**
  - Parts of a split join only in the same mode, when they touch on the clock or the later one follows the earlier.
  - Work that changes mode checks again whether it still follows the work before it.

## Steps

1. Deploy api, then web. The old web keeps working against the new api, but it books short work ordinary.
2. Smoke check on the «Days» grid:
   - book 20 h from Monday 09:00 and drag Tuesday's bar to 10:00: Tuesday becomes 10:00–19:00 by the clock, and Monday and Wednesday stay;
   - drag Tuesday's end to 16:00: it rejoins Monday.

## Release notes

- New work is booked over working hours. The «Any time» checkbox is gone.
- On the day views you edit the day you grab: drag a day's bar or its end, and the booking's other days stay where they are. Put it outside working hours and it keeps its place by the clock; put it back inside and it is ordinary again.
- «Switch to…» in the evening starts the new work right now.
- «Detach this day», «Follow previous» and «Unlink» are gone: the place you put work decides.
