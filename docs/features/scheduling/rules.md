# Allocation rules

Describes the code as of 2026-12-21; where this page and the code disagree, the code wins. Rulings and their history: [decisions.md](decisions.md). Terms: [CONTEXT.md](../../../CONTEXT.md). The UI that shows these rules: [views.md](views.md).

Paths below are relative to `modules/scheduling/src/` unless they start with `apps/`.

## Basics

Code: `domain/effort-allocation.ts`, `domain/work-calendar.ts`, `application/allocations/queue.ts`.

- An allocation is a start (date and time), an estimate in hours (step 0.25h) and an optional title. The end is not entered or stored: it is the end of the last laid-out piece.
- Input checks (`invalid_allocation` with `details.rules`):
  - the start is on the 15-minute grid (`start_off_quarter_hour`);
  - the estimate is above zero (`estimate_not_positive`) and a multiple of 15 minutes (`estimate_off_quarter_hour`);
  - the title is not blank (`title_blank`) and at most 200 characters (`title_too_long`);
  - work cannot go on a leave project (`work_on_leave_project`), and work takes no `endsOn` (`end_date_on_work`).
  - Only what the user entered is checked. Starts and estimates the system makes (split parts, a part-time employee's day end such as 15:24) are stored in exact minutes.
- A person has one work queue; allocations in it never overlap. Every save takes a per-person lock (`lockEmployee`) inside one transaction; time-entry writes take it too. Gesture and layout previews read without the lock.
- Each allocation carries an optimistic version. A save against a stale version gets `scheduling.version_conflict` with the current values (SEA AC-17).
- Leave is booked in whole days. No work is laid out on leave days; the queue goes around them.
  - Leave goes only on a leave-type project, within employment and not after the project's close date (`not_a_leave_project`, `end_before_start`, `outside_employment_period`, `past_project_close_date`).
  - Saving leave relays the person's work from today. Leave can be removed even after the employment end.
- A project whose close date is before today is closed (on the close date itself it is still open):
  - its allocations are fixed blocks: they do not move, and the queue flows around them and splits work that runs through them;
  - its allocations cannot be created, changed or removed (`scheduling.project_closed`), and no time can be logged on them.

### Limits (SEA D-17)

- A start outside employment (before its start or after its end) or after the project's close date is refused, for a new booking and for a change of start (`scheduling.outside_employment_period`, `scheduling.past_project_close_date`). The check runs only when the start is set, so a resize can carry the end past a limit.
- When a layout (push, move, resize, event) carries work past the employment end or the close date, it does not stop there: it goes on by the person's usual schedule, skipping holidays and leave. The pieces past the limit are flagged «needs attention» and kept. Only viewers who may see the employment end see the flag.
- Setting a limit trims instead (see [Events](#events-reflow-and-trims)): closing a project, or a new or earlier employment end, cuts the estimate at that date.

## Layout modes

Code: `domain/layout.ts`, `domain/work-calendar.ts`, `application/layout-preview.ts`; the D-14 question in `apps/web/app/features/scheduling/components/allocation-dialog.tsx`.

### Ordinary

Work is laid out only inside the working window: from the start of the working day, as long as the day's capacity plus the reserve (`reserveMinutes` from org, 60 for everyone today), so 09:00–18:00 at 40h over 5 days. Nights, weekends, holidays and leave are skipped.

### By the clock

- Work is laid out by the clock from its start on any day except leave, weekends and holidays included. After the employment end it carries on and is flagged (see [Limits](#limits-sea-d-17)); days before the employment start are closed.
- After 24:00 the layout continues at 00:00 of the next open day; leave days are skipped.
- There is no daily hour limit: every open day is taken whole, 00:00–24:00.
- If the start falls on a leave day, the whole booking is laid out as ordinary work from the next working time; its `byClock` flag stays.

### How a booking gets its mode

The form never offers a mode choice. A booking is by the clock only when:

1. a gesture on a view with hours puts it outside the working window (PT D-12, see [Gestures](#gestures-and-mode));
2. «Switch to…» starts it while «now» is outside the person's working window that day (PT D-10); if the view does not know the window, the work is ordinary;
3. on create, the start is outside working time and the user picks «Book at …» (PT D-14);
4. the api gets an explicit `byClock: true` on create or change.

Everything else is ordinary (PT D-10): the form, the import and the api without `byClock`.

- An ordinary booking created outside the window keeps its start and anchor where asked; its pieces begin at the next working time. 3h on Mon 20:00 lands on Tue 09:00–12:00.
- **Start outside working time** (weekend, holiday, evening; PT D-14). On create only, when the ordinary layout would start later than asked and a by-the-clock layout would start exactly there, the form asks: book by the clock where chosen, or move to the nearest working time as ordinary work. Each option shows where the booking ends. On leave it does not ask (by the clock skips leave too), nor for «Switch to…».
- Editing through the form keeps the mode and does not ask the D-14 question. An ordinary booking moved by the form to an evening or a Saturday is laid out from the next working time.
- An incomplete record (capacity unknown) also gets ordinary work. It has no working time, so the estimate is stored with no daily pieces and the booking shows on no view; the person's row reads «Capacity unknown».

### Gestures and mode

Code: `domain/gesture-outcomes.ts`.

- On views with hours («Days», «Day», the editable «My schedule» zooms) the place decides the mode (PT D-12). If the booking laid out by the clock from the drop point leaves its day's working window in any piece (start or end; evening, night, weekend, holiday), it is saved by the clock; if it lies wholly inside the window, it is saved as ordinary. A by-the-clock booking put back inside the window becomes ordinary again. The end can be dragged past the window, up to 24:00 and beyond.
- The weeks board (step: a day) moves and resizes the whole booking and never changes its mode. It moves ordinary work by working days and by-the-clock work by any day except leave.
- A resize changes the estimate (on a view with hours, the run's estimate) and decides the mode again.

## One booking across days and runs (PT D-01, D-11)

Code: `domain/reflow.ts`, `domain/layout.ts`, `domain/gesture-outcomes.ts`.

- A booking that crosses midnight or runs over several days is one allocation. Its daily pieces are rows of `allocation_segments` and are drawn per day.
- A **run** is a day's piece together with the pieces joined to it over midnight (one ends at 24:00, the next starts at 00:00 the following day). Any skipped day (leave, for example) breaks a run. An ordinary booking over several days has one run per day.
- On the weeks board, dragging any piece moves the whole booking.
- On views with hours an edit takes the run (PT D-11). A move or resize acts only on the run that was grabbed; the booking's other days stay put and the run becomes a separate split part (automatic detach). If it is the first run, it keeps the id. The detached tail is anchored where it is and does not follow, so it is pushed when work runs into it. A one-run booking moves and resizes whole: Mon 22:00–24:00 + Tue 00:00–02:00 moves whole whichever day is grabbed.
- If the board is stale and the grabbed day is no longer in the booking (someone moved it), the gesture is computed for the whole booking and the save fails with a version conflict (SEA AC-17). With a matching version and a missing day, the answer is `detach_day_not_in_booking`.
- Removing removes the whole booking, past days included. When the booking has other split parts (same `split_root`, kept apart by other work, a night without «follows», free time or a different mode, e.g. after editing one day on a view with hours), the Remove dialog offers all parts or only this part (SEA D-21, AC-24). «All N parts» requires the parts and versions to match those shown.
- Parts cut per day under SEA D-22 follow each other and join at the person's next save that relays the queue (no migration). A title-only change and time entries do not relay.
- The api still accepts `detachDay`, `follows` (link/unlink) and `byClock`; a `detach` gesture works as a move with `date`. The web does not send `follows`.

## Queue (PT D-04, D-05)

Code: `domain/reflow.ts` (`settle`, `leave`, `insertAt`), `application/allocations/queue.ts`.

- Each piece of work is either **anchored** (it remembers where it was put) or **follows** the one before it.
- After any change the queue is laid out in order: following work from the end of the previous one, anchored work from `max(anchor, end of previous)`. What is already in place is not touched.
- **Push.** Work that something runs into moves later; its anchor stays.
- **Return.** When room frees up, pushed work returns to its anchor, never earlier. The same holds when a holiday or leave that pushed it is removed: it returns, not earlier than the event's floor (the default for PT open question 2; the owner has not confirmed it).
- **Follows.** Work placed exactly at the end of another (for ordinary work, at the next working time after it) follows it both ways, over nights and weekends. A split's continuation follows too. «Follows» is decided on insert and move (and when the mode changes, in the new mode); a resize does not recompute it. It is set only by placement: there is no «Follow previous / Unlink» in the UI (PT D-11).
- **Leaving.** When work is removed or moved away, its place (anchor and «follows») goes to the next work if that work followed it. Next work with its own anchor stays at its anchor. So A1 → X → A2 joins up after X moves, with no special rule.
- **Split.** A start inside another allocation cuts it in two around the new work (SEA D-06); the second part follows the new work.
  - A start exactly at an allocation's start does not cut it: the new work goes before it and pushes it.
  - A start in a non-working gap of a multi-day ordinary booking cuts it.
  - A start inside a fixed block (closed project) is moved past the block.
- **Move settles first.** A move first closes the gap behind the work that left, then places it. If B followed A and A is dragged a day later, B takes A's place and A goes after it. If A's new point falls inside the B that closed up, B is split around A.
- Old records without an anchor: the anchor is their start, and «follows» is read from whether they touch the previous work.

## Joining split parts (PT D-02, D-13)

Code: `domain/reflow.ts` (`joinNeighbours`, `meet`).

- Parts of the same original allocation (`split_root`) in the same mode, next to each other in the queue, join when the later one follows the earlier, or when they touch by the clock with no free clock time between them (24:00 = 00:00) (PT D-13).
- A night, weekend or leave between parts that do not follow keeps them apart: a day edited on its own stays on its own. Parts in different modes never join, even when touching. A fixed block between parts keeps them apart.
- Old per-day cuts (SEA D-22) and a split's continuation follow, so they join over the night.
- Free time between parts is not joined: a part stays put until the one before grows up to it.
- A part's own old place does not join it: a part dragged by hand is not pulled back.
- The part that stays takes the joined part's whole estimate, laid out from its own end; its start, project, title and mode stay. History records `joined` on the part that stays and `removed` with `joinedInto` on the other.
- An event's relayout does not join parts that have days before its floor.

## «Now» and quick actions (PT D-08)

Code: `apps/web/app/features/scheduling/now.ts`, `apps/web/app/features/scheduling/components/allocation-popover.tsx`, `application/time-entries.ts`.

- The api gives «now» in the company time zone (`COMPANY_TIME_ZONE`); the browser then advances it by its own clock.
- A booking under the now line shows «Now: 1h 40m of 3h» (time laid out before now, of the estimate), or «Logged: 1h 30m of 6h» once it has logged time. Everyone who can open the booking sees it.
- An editor gets, while the booking has no logged time (plan changes):
  - «Done now»: estimate = time laid out before now, rounded to 15 minutes, at least 15 minutes. It changes the whole booking's estimate (no detach) and is disabled when the estimate would not change;
  - «+30m» and «+1h»: add to the estimate;
  - «Switch to…»: «New allocation» for this person starting now, rounded to the nearest quarter hour (20:10 → 20:15, 20:07 → 20:00); creating it splits the current booking; by the clock if now is outside the working window, ordinary otherwise (PT D-10).
- Plan changes are ordinary saves: changing the past asks for confirmation, version conflicts show as usual.
- Once the booking has logged time (PT D-09), the actions write time entries and leave the plan alone:
  - «Done now» stops the timer; it is disabled unless a timer runs on this booking;
  - «+30m / +1h» log that much time up to now. The person's running timer, on any booking, stops at that entry's start; a timer that started after that point is dropped;
  - «Switch to…» opens the new booking and the timer keeps running.
  - These writes have no past confirmation and no allocation version.

## Logged time (PT D-09)

Code: `domain/time-entry.ts`, `application/time-entries.ts`; table `scheduling.time_entries`.

- Logged time is clock intervals (start–end) on a specific booking, entered by hand or by a timer. A running timer is an interval with no end. It is stored apart from the plan; the plan (start + estimate) stays the baseline.
- Progress = logged / estimate («Logged 1h 30m of 6h estimated»), counting closed minutes plus the running timer.
- An employee writes on their own bookings, a planner on any; everyone who can open the booking sees it. Time can be logged on any booking regardless of its planned pieces, except on a closed project's work.
- Rules (`scheduling.invalid_time_entry`): whole minutes (`not_whole_minutes`); end after start, across midnight allowed (`end_not_after_start`); nothing in the future (`in_the_future`); one person's entries do not overlap, a timer counting up to now (`overlaps_logged_time`); one timer per person, a new one stops the previous at now; a timer under a minute is not saved when stopped.
- An entry is edited in place in the «Logged time» dialog; for a running timer only the start. The api also accepts an end for a running timer, which closes it.
- When a user's save joins split parts, the joined part's logged time moves to the part that stays. Removing a booking from the Remove dialog deletes its logged time, a running timer included; the dialog says how much time goes.
- Events (holiday, employment record, project close) do the same: a part an event joins into its neighbour hands its logged time to the part that stays; a booking an event trims to nothing loses its logged time and running timer with it. The confirmation counts do not mention the time.

## Past changes and Overtime

Code: `domain/reflow.ts`, `application/allocations/queue.ts`, `domain/overbooking.ts`, `domain/weekly-figures.ts`.

- A change that touches days before today needs confirmation listing everything that moves, the changed allocation first (SEA D-09, `scheduling.past_change_needs_confirmation`). This covers create, a title change on a booking with past days, a join that closes a past gap and changes to past leave days. A manual edit moves the past too (SEA D-10); events never do.
- Overtime (code: `overbooked`) shows for:
  - a day with more work than the window (capacity + reserve, 9h at 8h capacity);
  - a day without capacity (weekend, holiday) or a leave day with any work: the reserve there is zero;
  - a week over capacity + the reserve for each day with capacity (leave excluded), or a week with an Overtime day.
- No Overtime for an incomplete record (capacity unknown) or for days and weeks that need attention (hours outside employment).
- Saving never asks to confirm Overtime (SEA D-16).

## Events: reflow and trims

Code: `application/schedule-reflow-hook.ts`, `application/project-closing-hook.ts`, `application/allocations/events.ts`, `domain/effort-allocation.ts` (`trimAt`).

- **Relayout.** A holiday (added or removed), leave (booked, changed, removed) and a change of terms (hours, working days, start of the working day, employment end) relay the person's queue. The floor is today; for a holiday, its date if that is not before today. A holiday in the past moves nothing. Estimates are kept and history records `reflowed`. Adding a holiday or changing an employee record first answers `org.capacity_confirmation_required` with counts only («N allocations of M people will move», from `ScheduleReflowHook.preview`) and applies on the confirmed re-send; removing a holiday asks nothing. The past-change confirmation never applies to events.
- **Project close.** Pieces after the close date are cut and the estimate shrinks (`trimmed`); an allocation with nothing left is removed (`removed`). Work after it does not close up. A preview (`previewProjectClose`) shows what will change before saving.
- **Employment end** (new or earlier). Work is trimmed at the end date the same way; if the date is in the past, trimming starts today. A schedule-change preview (`previewScheduleChange`) reads «N allocations of M people will move».
- History kinds: `created`, `imported`, `changed`, `split`, `shifted`, `reflowed`, `trimmed`, `joined`, `removed`; kept 12 months (see [import-and-history.md](import-and-history.md)).
