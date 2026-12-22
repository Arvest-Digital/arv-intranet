# Scheduling decisions

The registry of every decision ID that the scheduling stages produced. Code comments and tests cite these IDs
(`planner-tracker D-11`, `schedule-effort-allocations ADR-0003`, `AC-17`), so each one must stay resolvable
here. The rules themselves live in [rules.md](./rules.md), [views.md](./views.md), [access.md](./access.md) and
[org-and-projects.md](./org-and-projects.md). This file says only what each ID decided and whether it still holds.

## How to read an ID

| Prefix | Stage (old folder name, as cited in code) | Dates |
|---|---|---|
| RS | `resource-scheduling`: board, free list, records, projects, import, history | 2026-10 |
| SDV | `schedule-daily-view`: day view, one-day timeline, first gestures | 2026-11 |
| SEA | `schedule-effort-allocations`: start + estimate, per-person queue | 2026-11-28 |
| OSE | `own-schedule-editing`: employees edit their own work | 2026-12-04 |
| WDL | `working-day-lunch`: window = capacity + 1 h reserve | 2026-12-04 |
| OT | `overtime`: layout by the clock, «Overtime» | 2026-12-10 |
| PT | `planner-tracker`: one booking, anchors, «now», logged time, day edits | 2026-12-12…19 |

- New docs write the prefix: `PT D-12`, `SEA AC-23`, `RS ADR-0007`. IDs are never renumbered.
- A bare `D-xx` in code belongs to the stage named in the same comment or in the file's header comment. If
  none is named, it is the stage whose rule the code implements (`domain/reflow.ts` → SEA/PT,
  `modules/org` window code → WDL). Identity has its own `D-xx` IDs; see [identity](../identity/README.md).
- Later stages win: when two rows disagree, the one marked `in force` is the rule.

Status values:

- `in force`: holds now, as worded in the row.
- `amended by X`: holds with the change X made; the row gives the current wording.
- `superseded by X`: no longer holds; X replaced it.
- `removed`: dropped with no replacement.
- `one-off, done`: a one-time action (a data reset, a release step) that was carried out; nothing to enforce.
- `open`: not settled; the default in the row applies. Tracked in [backlog.md](./backlog.md).

## RS (resource-scheduling)

RS recorded its choices as ADRs (see [ADRs](#adrs)) and PRD open questions. Its acceptance criteria are
listed under [Acceptance criteria IDs](#acceptance-criteria-ids).

| ID | Decision | Status |
|---|---|---|
| PRD §8: roles/permissions | Scheduling waits for a roles/permissions feature. Identity's access roles provide it. | one-off, done |
| PRD §8: effective dates | Employee terms are not effective-dated. A change to contract hours, working days or working-day start reflows work from today on (SEA D-07, D-08). | in force |
| PRD §8: login matching | Logins are linked to employee records by hand only; no matching by email. | open |
| PRD §8: employee record module | The employee record lives in its own module, `org` (RS ADR-0003). | in force |
| PRD §8: spreadsheet format | The import reads an assumed CSV format; the PM's sample is still owed. | open |
| PRD §8: day-level view | Built as SDV, with overbooking judged per day. | superseded by SDV |
| PRD §8: tracker project import | No import of the tracker's project list; revisit if planners report double entry. | open |

## SDV (schedule-daily-view)

SDV recorded the time-of-day decisions in its brief (B-01, decisions 1–11, 2026-11-21) and the rest as ADRs.
Most were replaced by SEA nine days later.

| ID | Decision | Status |
|---|---|---|
| B-01 #1 | Every allocation has a time of day. | superseded by SEA D-01 |
| B-01 #2 | The rate maps to one daily interval repeated on every working day. | superseded by SEA D-01, D-02 |
| B-01 #3 | The weekly rate is removed and converted to hours per day. | superseded by SEA D-01, SEA D-19 |
| B-01 #4 | The working-day start is stored on the employee record (default 09:00). The window ends at start + daily capacity + 60 min. | amended by WDL D-01 |
| B-01 #5 | A time overlap within capacity warns and saves after confirmation. | superseded by SEA D-04, D-16 |
| B-01 #6 | Migrated allocations all start at the working-day start. | superseded by SDV ADR-0003, SEA D-19 |
| B-01 #7 | No part-day leave: leave stays whole days and fills the working window. | in force |
| B-01 #8 | Times move in 15-minute steps. | in force |
| B-01 #9 | An allocation outside working hours is allowed silently. | superseded by SEA D-02, OT D-01, PT D-12, PT D-14 |
| B-01 #10 | All dates and times use one company time zone (`COMPANY_TIME_ZONE`). | in force |
| B-01 #11 | Times of day are visible to the board's audience (view-whole-board or edit-allocations) and to the person; no new permissions. | in force |
| PRD §8: undo | No undo action; the change history is enough. | open |
| PRD §8: drag-and-drop support | Native Pointer Events and our own keyboard handling, no package (SDV ADR-0006, carried into SEA ADR-0003). | in force |
| PRD §8: timeline dragging | Blocks drag on the timeline in 15-minute steps. | in force |
| PRD §8: import times | Import takes a start and an end time per row. | superseded by SEA «Other rulings» (start + estimate) |
| PRD §8: notices, rounding, evidence | Release notices for newly overbooked weeks and migration overlaps, rounding of converted rates, evidence for the time-of-day scope. | removed |

## SEA (schedule-effort-allocations)

| ID | Decision | Status |
|---|---|---|
| SEA D-01 | A booking is a start (15-minute step), an estimate (0.25 h step) and an optional title. The end is computed. | in force |
| SEA D-02 | The estimate is laid out back-to-back over the person's working window, skipping non-working time, non-working days, public holidays and leave. New work is always laid out this way (PT D-10); work by the clock follows OT D-01, D-09. | amended by WDL D-01/D-04, OT D-01, PT D-10 |
| SEA D-03 | The layout is stored when saved (per-day pieces in `allocation_segments`) and recalculated on events. | in force |
| SEA D-04 | A person's work forms a queue that never overlaps; work booked on taken time moves the rest (by anchors and «follows», PT D-04, D-05). | in force |
| SEA D-05 | The contiguous chain behind a change moves; gaps absorb growth; shrinking pulls the chain back. | superseded by PT D-04, D-05 |
| SEA D-06 | A start inside another allocation splits it into A1 → X → A2; the parts keep project and title, and the total estimate is kept. | in force |
| SEA D-07 | Events that recalculate layouts: public holiday added or removed; leave booked, changed or removed; contract hours, working days or working-day start changed; employment end set; project closed. | in force |
| SEA D-08 | Events recalculate from today on; the part before today never moves automatically. | in force |
| SEA D-09 | A change touching days before today is allowed after a confirmation listing every allocation it moves. | in force |
| SEA D-10 | A manual edit in the past ripples in the past too; D-09's confirmation lists it. | in force |
| SEA D-11 | Leave stays a whole-day date range and a fixed anchor that work flows around; it drags by whole days. | in force |
| SEA D-12 | Drag-and-drop works on every view (weeks, days, day, by project) and changes time only, never person or project. Employees drag their own work (OSE D-01); «Day» also groups by project (PT D-16). | amended by OSE D-01, PT D-16 |
| SEA D-13 | Step by view: weeks board → one working day; days → one hour; day timeline → 15 minutes. On the views with hours the steps run through the clock time of every open day, not only working time (PT D-11, D-12). | amended by PT D-11, PT D-12 |
| SEA D-14 | Resize by the right edge only; it changes the estimate. On the views with hours the edge sits on the grabbed day's run (PT D-11). | amended by PT D-11 |
| SEA D-15 | Under each person: a summary row, one row per project with work in the window, then a leave row. Rows can be collapsed, and a project filter keeps only that project's row (PT D-15); see [views.md](./views.md). | amended by PT D-15 and owner edits 2026-12-17…19 |
| SEA D-16 | Work saves never ask about overbooking or time overlap. Drag and resize preview what moves; only past changes confirm (D-09). | in force |
| SEA D-17 | Work pushed past the employment end or a project close date is saved and its part past the limit marked needs attention. Setting an employment end or closing a project trims the estimate at that date (history `trimmed`). | in force |
| SEA D-18 | An optional title (≤ 200 characters), shown on the bar and shared by split parts. No task id yet. | in force |
| SEA D-19 | Existing allocations were test data: deleted and re-seeded, no conversion, guarded in migration `0008`. | one-off, done |
| SEA D-20 | Parts of one split join automatically when they become neighbours; the earlier part keeps the summed estimate (history `joined` / `removed` via join). When parts join is now PT D-13. Review rulings that still hold: an edited allocation that also absorbs a part gets one `joined` entry; parts whose split history was purged never join; joining across a past gap asks for the past-change confirmation. | amended by PT D-13 |
| SEA D-21 | Removing a split part offers «All N parts» (default) or «Only this part». The save carries the listed parts with their versions (`scope=split` requires `parts`); a changed set or version answers `scheduling.version_conflict`. Parts an owner may not see (after a hidden employment end) are neither listed nor removed. | in force |
| SEA D-22 | Every work allocation lies on one day; a manual pull never crosses a day. | superseded by PT D-01, PT D-05 |

### SEA other rulings

- Create from «Days»: selecting days sets the start to the first day's working-day start and the estimate to
  the selected days' capacity (WDL OQ4). Create from the timeline: the selection's start and length.
- Import takes a start date, start time, estimate and optional title per row; rows with a date range or an
  interval are refused. Imported work is ordinary.
- History kinds include `split`, `shifted` (moved by someone else's change) and `reflowed` (moved by an event),
  each attributed to the user whose action caused it. `trimmed` and `joined` came later.
- Saves for one person are serialized by an advisory lock per employee inside the unit of work; a drop sends the
  version the bar showed.
- Completed allocations keep Edit and Remove; a selection may start in the past; weekends stay visible; every
  person has a leave row; the legend has no «Booked twice».

## OSE (own-schedule-editing)

| ID | Decision | Status |
|---|---|---|
| OSE D-01 | Every employee edits their own work allocations; planners (edit-allocations) edit everyone's, on My Schedule too. | in force |
| OSE D-02 | All four actions (move, change estimate and title, create, remove), with the board's gestures, keyboard and form. | in force |
| OSE D-03 | An owner's change touching the past takes the same confirmation as a planner's (SEA D-09). | in force |
| OSE D-04 | An employee creates work only on projects they are a member of. | in force |
| OSE D-05 | Project membership lives in the `projects` module (`project_members`), managed in the projects UI (OSE ADR-0002). | in force |
| OSE OQ8 | Org serves a light employee directory (id, name, team) to manage-projects and edit-allocations holders, for the member picker and names. No `projects → org` edge. | in force |

### OSE other rulings

- Ownership: the allocation's employee is the record linked to the actor's login. Team and manager grant nothing.
- Work only: leave stays planner-only.
- Membership gates creation only: a former member still changes or removes their own work; it never limits planners.
- Phone views stay read-only.
- Import stays planner-only.
- Members are managed by `projects:manage-projects` holders; planners see the list read-only.
- Membership started empty (no backfill); managers add members.
- `projects` stores member ids without checking `org`; an unknown id grants nothing.
- `listProjects` carries `memberIds` for everyone who may list projects, view-whole-board alone included.
- Accepted risk: the directory lists former employees, without dates.
- OQ1–7 and OQ9 (who manages members, no backfill, leave planner-only, no notifications, no reason for past
  changes, former members keep editing, no `projects → org`, which projects get a group by project) stand as
  the brief's defaults; the owner confirmed only OQ8 explicitly.

## WDL (working-day-lunch)

| ID | Decision | Status |
|---|---|---|
| WDL D-01 | Everyone gets the window working-day start + daily capacity + 60 min (40 h / 5 → 09:00–18:00). | in force |
| WDL D-02 | The extra hour is a reserve, not a lunch slot; nothing is blocked. | in force |
| WDL D-03 | Capacity is unchanged: load, free hours and the free list stay capacity-based. | in force |
| WDL D-04 | Work is laid out back-to-back over the longer window; a full day holds 9 h against 8 h capacity. | in force |
| WDL D-05 | Work may be booked anywhere in the window. | in force |
| WDL D-06 | Leave fills the whole window on the timeline and counts as the day's capacity. | in force |
| WDL D-07 | A timeline selection's estimate is its wall-clock length. | in force |
| WDL D-08 | No other special logic. | in force |
| WDL C2 | A day is overbooked («Overtime», OT D-05) above its window; a week above capacity + 60 per day with capacity, or when it holds such a day. | in force |
| WDL B1 | `org` owns the +60 (`workingDayEndMinute` is the window end); scheduling reads it through `ResourceTerms`. | in force |
| WDL D1 | The api sends each day's window (`DayCell.workingHours`). | in force |
| WDL OQ2 | No re-layout at release; queues take the new window when next touched. | one-off, done |
| WDL OQ3 | New or changed hours must keep start + capacity + 60 ≤ 24:00; older records keep saving and their window is cut at 24:00. | in force |
| WDL OQ4 | A «Days» selection's estimate is the selected days' capacity. | in force |
| WDL OQ5 | Free time on the timeline is the window minus what is booked (the free list stays capacity-based). | in force |
| WDL B-2 | The import preview ignores the reserve (known limitation). | in force |

## OT (overtime)

| ID | Decision | Status |
|---|---|---|
| OT D-01 | A per-allocation layout mode «by the clock»: the estimate runs continuously in clock time from the start, and the allocation stays in the person's queue. | in force |
| OT D-02 | Moved by the queue, by-clock work is laid out by the clock from its new start; past 24:00 it follows D-09. | amended by OT D-09 |
| OT D-03 | By-clock work may lie on any day except leave, holidays and non-working days included. No midnight limit. | in force |
| OT D-04 | A day shows Overtime above its working window (WDL C2); on a day without capacity any work is Overtime. | in force |
| OT D-05 | The state reads «Overtime» wherever it read «Overbooked». | in force |
| OT D-06 | Whoever may book may book by the clock. There is no mode control: where the work lies decides (PT D-10, D-12, D-14). | in force |
| OT D-07 | «Any time» is the default for new work. | superseded by PT D-06, then PT D-10 (its «no midnight limit» stays) |
| OT D-08 | Each later day of by-clock work is its own allocation. | superseded by PT D-01, OT D-09 |
| OT D-09 | By-clock work goes on past 24:00 from 00:00 of the next open day (not leave, inside the employment), whole days 00:00–24:00, in the same booking. | in force (its «own allocation» part superseded by PT D-01) |
| OT OQ1 | Payroll or reporting of overtime hours: out of scope; the figures are for reading. | open |
| OT OQ2 | Manager approval of overtime: assumed not needed (booking is the approval). | open |

### OT other rulings

- Split parts of by-clock work are by the clock; the second part is laid out from X's end.
- A by-clock bar carries a clock mark.
- Code and api names stay `overbooked` / `overbookedDays`; only the copy reads «Overtime».
- Import stays ordinary.
- History records the mode in before/after when it changes.
- A one-day piece with a time counts as allocated on any day, weekends and public holidays included.
- A fresh layout opens the day it starts from (`clockDayFrom`).
- A mode change alone is the reflow operation `relayout`.
- `byClock: true` on a leave change answers `interval_on_leave`.
- Superseded: the gap measured in clock time (gaps are gone, PT D-04/D-05), the form checkbox (removed, PT D-10),
  «gestures keep the mode» (PT D-12), the web always sending `byClock` (PT D-10).

## PT (planner-tracker)

| ID | Decision | Status |
|---|---|---|
| PT D-01 | A booking over midnight or several days is one allocation drawn per day; remove and history act on the whole booking. On the views with hours a gesture takes one day's run (D-11). | amended by PT D-11 |
| PT D-02 | Parts of one split join when no free time lies between them. | amended by PT D-13 |
| PT D-03 | Any piece grabs the whole booking; days detach on purpose (Alt-drag, «Detach this day»). | superseded by PT D-11 (the weeks board still moves the whole booking) |
| PT D-04 | Every allocation has an anchor; the queue may push it later, and it returns when time frees up, never earlier than the anchor. A pushed bar shows «+Nh». | in force |
| PT D-05 | Work created or dropped exactly at another's end, and a split's continuation, follows it both ways. Following is automatic; the unlink controls are gone (D-11). | amended by PT D-11 |
| PT D-06 | New work's mode follows its estimate. | superseded by PT D-10 |
| PT D-07 | Every view with hours draws each day 00:00–24:00 on one scale for all rows. | amended by PT D-12 (mode on a drop) |
| PT D-08 | A «now» line with quick actions on the booking under it: elapsed of estimate, «Done now», «+30m / +1h», «Switch to…». | amended by PT D-09, PT D-10 |
| PT D-09 | Plan and fact are kept apart: logged time is stored separately; once logged time exists, the quick actions log fact and leave the plan alone. | in force |
| PT D-10 | New work (form, create, import) is ordinary, with no mode choice. «Switch to…» books by the clock when now lies outside the person's window that day. | in force |
| PT D-11 | On the views with hours a move or resize takes the grabbed day's run (pieces glued through midnight); other days stay and the run becomes its own split part. The weeks board moves the whole booking and keeps its mode. | in force |
| PT D-12 | After a gesture on a view with hours, the place decides the mode: by the clock when the run leaves the working window of a day it lies on, ordinary inside it. | in force |
| PT D-13 | Split parts of the same mode join when they touch on the clock (24:00 = 00:00) or one follows the other. | in force |
| PT D-14 | A create that would start later than asked (weekend, holiday, outside the window) asks on save: book it where asked (by the clock) or move it to the next working time. | in force |
| PT D-15 | The project filter narrows the bookings, not the people; figures stay over all work. | in force |
| PT D-16 | «Day» groups by project too, with `view=project` kept across zooms; members with no work show on empty rows; no day rail or figure by project. | in force |
| PT OQ1 | Fact is a timer and clock spans (ruled 2026-12-13). | in force |
| PT OQ2 | Work pushed by a holiday or leave returns to its anchor when that is removed. Assumed yes; the code does so. | open |

### PT other rulings

- Old day-cut parts join on the next save through «follows»; no data migration.
- Remove takes the whole booking; «All N parts» (SEA D-21) stays for parts that other work separates.
- `AllocationMove.dayPart` is deprecated (optional, no longer sent).
- A gesture's grid preview draws every allocation it would move as an outline marked «+Nh» / «−Nh».
- Ordinary work follows other work when no free working time lies between them.
- Leaving hands the place on: the follower takes the leaver's anchor and «follows».
- A move settles the queue before it lands.
- Rows without a stored anchor are anchored at their start.
- Work whose layout comes out as stored is not written.
- One scale per grid: the window band takes 60 % of a day column; day columns are at least 160 px.
- «Now» comes from the api on the company calendar; the line appears after mount, on the views with hours only.
- Everyone who opens the booking sees elapsed of estimate; only editors see the actions.
- «Done now» saves the time laid out before now (to a quarter hour, at least a quarter) as the estimate.
- Logged time rules: whole minutes; end after start; nothing in the future; no overlap per person; one running
  timer per person; a stop under a minute drops the entry. The person and planners log.
- A join moves the later part's logged time to the kept part; removing work deletes its logged time in the same
  save (owner, 2026-12-17; `has_logged_time` is no longer answered).
- Logged entries can be changed in place; the views with hours draw a fact strip under the plan.
- A run is pieces on adjacent days joined at 24:00/00:00; leave ends a run. The save names the grabbed day
  (`date`, `detachDay`); without it a move takes the first run and a resize the last.
- A follower that changes mode re-checks whether it still follows.
- Existing by-clock bookings keep their mode until a gesture puts them inside the window.
- The api still accepts `byClock`, `follows`, `detachDay` and the gesture kind `detach` (alias of a move with `date`).
- The popover's «Booked by the clock» note is the only place that names the mode.
- Superseded: the stage-1 manual-pull day rule, stage-3 rulings on D-06's window and on which drops turn by-clock,
  and «removing work with logged time is refused».

## ADRs

The kept ADRs are in [adr/](./adr/), named with the stage prefix and the original number.

| ADR | Decision | Status |
|---|---|---|
| RS ADR-0001 | Two surfaces: the private `api` Worker (with the monthly history-purge cron) and the `web` Worker. File removed; [ARCHITECTURE.md](../../../ARCHITECTURE.md) «Runtime topology» describes the result. | in force |
| [RS ADR-0002](./adr/rs-0002-render-board-ssr-with-week-window-in-url.md) | Board rendered server-side, window and filters in the URL. | amended by SDV ADR-0001, ADR-0005 |
| [RS ADR-0003](./adr/rs-0003-split-into-org-projects-scheduling-modules.md) | Modules `org`, `projects`, `scheduling`. | amended (edge `scheduling → identity`; membership in `projects`) |
| [RS ADR-0004](./adr/rs-0004-resolve-permissions-into-actor-per-request.md) | Permissions resolved per request onto `Actor`. | in force, implemented by identity |
| [RS ADR-0005](./adr/rs-0005-compute-capacity-and-availability-on-read.md) | Figures computed on read in pure functions. | amended by SEA ADR-0001 (layout stored) |
| [RS ADR-0006](./adr/rs-0006-implement-unit-of-work-without-outbox.md) | `UnitOfWork` now, no outbox. | in force |
| [RS ADR-0007](./adr/rs-0007-invert-capacity-and-close-checks-through-host-wired-ports.md) | Cross-module checks through host-wired ports. | amended (capacity port is now `ScheduleReflowHook`) |
| RS ADR-0008 | Allocation as effective-dated segments with a frozen past. File removed. Dead functions of the model remain in `domain/allocation.ts`. | superseded by SEA ADR-0001 |
| [RS ADR-0009](./adr/rs-0009-store-minutes-and-compute-in-1-420-minute-ticks.md) | Integer minutes, 1/420-minute ticks. | amended (web rounds for display) |
| [RS ADR-0010](./adr/rs-0010-confirm-by-resubmitting-with-typed-confirmation-errors.md) | Confirm by re-submitting; typed confirmation errors. | amended (no overbooking confirmations; `confirmPast`) |
| [SDV ADR-0001](./adr/sdv-0001-render-day-view-and-timeline-as-ssr-zooms-of-the-board-url.md) | Day view and timeline as SSR zooms of the board URL. | amended (board opens on «Days»; «Day» by project) |
| SDV ADR-0002 | A daily time interval stored as minutes on segments; the rate dropped. The interval model went with SEA ADR-0001. Its storage choice (minutes from midnight, 1440 = 24:00, not Postgres `time`) holds and is described in [data-model.md](./data-model.md). | superseded by SEA ADR-0001 |
| SDV ADR-0003 | Replace the rate without converting allocations, allowed only while production holds no scheduling data (migration `0006` guard). Repeated by SEA ADR-0002. | one-off, done |
| SDV ADR-0004 | Gesture outcomes precomputed once per gesture on the server; each step is a local lookup; the drop is an ordinary save with the version the bar showed. A dry run per step was rejected (two hops and a read per step break the 300 ms budget). | superseded by SEA ADR-0003, which keeps this core |
| [SDV ADR-0005](./adr/sdv-0005-serve-day-view-and-timeline-through-dedicated-reads.md) | Dedicated reads for the day view and timeline. | in force |
| SDV ADR-0006 | Native Pointer Events and own keyboard handling, no drag-and-drop package. | superseded by SEA ADR-0003, which keeps this core; reasons below |
| [SEA ADR-0001](./adr/sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md) | Start + estimate laid out in a per-person queue that ripples and splits. | amended by WDL ADR-0001, OT ADR-0001, PT D-04/D-05 |
| SEA ADR-0002 | Delete test allocations and re-seed, no conversion; migration `0008` refuses to run if real work exists. Any environment still at migration `0007` or earlier must hold no real work. | one-off, done |
| [SEA ADR-0003](./adr/sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md) | One time-scaled gesture layer on every view, one outcome table per gesture. | amended by PT D-11, D-12, OSE ADR-0001 |
| [OSE ADR-0001](./adr/ose-0001-let-employees-write-their-own-work-allocations.md) | Owner-or-planner write policy in scheduling's use cases. | in force |
| [OSE ADR-0002](./adr/ose-0002-record-project-membership-in-the-projects-module.md) | Membership as plain employee ids in `projects`. | in force |
| [WDL ADR-0001](./adr/wdl-0001-widen-the-working-window-by-one-hour-capacity-unchanged.md) | Window + 1 h, capacity unchanged (B1, C2, D1). | in force |
| [OT ADR-0001](./adr/ot-0001-lay-out-by-the-clock-in-the-queue.md) | By-clock layout inside the queue. | amended by OT D-07/D-09, PT D-01, PT D-10 |

Why no drag-and-drop package (SDV ADR-0006, checked 2026-11-27 against `@dnd-kit/react` 0.5.3,
`@dnd-kit/core` 6.3.1 and react-aria `useMove`):

- Their snapping is in pixels; our steps come from the server's outcome table and are not a fixed width.
- Their keyboard models have no mode; we need M / E, arrows by the view's step, Enter to save, Escape to cancel.
- Their announcements would be rewritten anyway to state the domain result.
- `@dnd-kit/react` is pre-1.0 with churn, `@dnd-kit/core` is legacy, and react-aria would add a second headless UI
  system. We own the pointer edge cases instead (`pointercancel`, lost capture, a second pointer), tested in
  Playwright. A future need for drop targets (another person's row) would be a new ADR.

## Acceptance criteria IDs

`AC-xx` labels in code and tests come from the stage briefs and PRDs. Numbers repeat across stages: `AC-17`
in an SEA test is not `AC-17` in an RS test. Tell which one from the comment's prefix or stage name, then from
the test file's header comment or `describe` title, then from the feature the file covers (redaction matrix and
record/project tests → RS; day view and timeline reads → SDV; queue, split, gestures → SEA; owner writes and
members → OSE; window → WDL; by-clock → OT; one booking, anchors, «now», logged time, runs → PT).
`QG-n` (quality goals) come from the RS and SDV SADs.

The criteria were removed with the stage docs. Read the full tables from git:

| Prefix | IDs | Command |
|---|---|---|
| RS | AC-01…AC-33, QG-1…QG-3 | `git show ec0d17c:docs/features/resource-scheduling/PRD.md` (§5), `…/resource-scheduling/sad.md` (§10) |
| SDV | AC-01…AC-30, QG-1…QG-4 | `git show ec0d17c:docs/features/schedule-daily-view/PRD.md` (§5), `…/schedule-daily-view/sad.md` (§10) |
| SEA | AC-01…AC-25 | `git show ec0d17c:docs/features/schedule-effort-allocations/BRIEF.md` (§4) |
| OSE | AC-01…AC-15 | `git show ec0d17c:docs/features/own-schedule-editing/BRIEF.md` (§3) |
| WDL | AC-01…AC-12 | `git show ec0d17c:docs/features/working-day-lunch/BRIEF.md` (§3) |
| OT | AC-01…AC-13 | `git show ec0d17c:docs/features/overtime/BRIEF.md` (§4) |
| PT | AC-01…AC-32 | `git show ec0d17c:docs/features/planner-tracker/BRIEF.md` (§4 and the stage sections) |

Criteria later replaced: RS AC-07…AC-10, AC-09b, AC-13, AC-15, AC-19c, AC-21, AC-21b, AC-27, AC-30, AC-31
(rate and weekly overbooking, by SEA); SDV AC-06, AC-08, AC-13–AC-15, AC-19, AC-20, AC-23–AC-26, AC-28 (by SEA);
SEA AC-13 (by WDL OQ4), AC-15 (by OSE D-01), AC-25 (by PT D-01); PT AC-08, AC-13, AC-14 (by PT D-10, D-11) and
AC-24 (removing work with logged time now deletes it, owner 2026-12-17). The current rules are in [rules.md](./rules.md).

## Open questions

Tracked in [backlog.md](./backlog.md):

| ID | Question |
|---|---|
| RS PRD §8: login matching, spreadsheet format, tracker project import | see backlog |
| SDV PRD §8: undo | see backlog |
| OSE OQ1–7, OQ9 | defaults not confirmed by the owner; see backlog |
| OT OQ1, OQ2 | overtime reporting and approval; see backlog |
| PT OQ2 | return to anchor after a holiday or leave is removed; see backlog |
