# Employee records, holidays, teams and projects

The records scheduling lays work out over. `org` owns employee records, teams and the holiday list; `projects` owns projects and membership (membership is in [access.md](access.md#project-membership)). Neither module knows about allocations: when one of their changes moves scheduled work, they call a port that scheduling implements ([RS ADR-0007](adr/rs-0007-invert-capacity-and-close-checks-through-host-wired-ports.md)). What the moved work then does is in [rules.md › Events](rules.md#events-reflow-and-trims).

## Employee records

Code: `modules/org/src/domain/employee-record.ts`, `modules/org/src/application/employee-records/`.

- A record holds full name (up to 200 characters), team, contract hours, working days, working-day start, employment start and end, and an optional login link.
- **Contract hours** are hours per week, stored as whole minutes, above 0 and at most 60 hours (RS AC-20).
- **Working days**: at least one; Monday–Friday when not given.
- **Employment end** is not before the start.
- Every broken rule is reported at once (`InvalidEmployeeRecord`).
- **Incomplete record**: no contract hours or no employment start. Capacity is then unknown: the person shows «incomplete record» on the board and is listed apart on the free list (RS AC-06). Working days and team never make a record incomplete; a person without a team is in the «no team» group.
- **Login link**: one login, one record. Linking a login that is already linked fails with `LoginAlreadyLinked`, naming the record it is linked to (RS AC-19b). The link is set by hand; there is no automatic match by email (see [backlog.md](backlog.md)).
- **Concurrency**: records carry a `version`; saving over an older version fails with the current values and who changed them.
- **Terms are not effective-dated**: a change rewrites capacity for every week, past ones included in the figures. Scheduled work is moved from today only (see [Reflow confirmations](#reflow-confirmations)).

## Working-day start and the working window

- The **working-day start** is stored on the record (`working_day_start_minute`, minutes from midnight), 09:00 by default, on a 15-minute step from 00:00 to 23:45 (SDV AC-27b).
- The **working window** is start + daily capacity + one reserve hour (`WORKING_DAY_RESERVE_MINUTES = 60`): 09:00–18:00 for 40 hours over five days. Capacity stays the contract hours; the reserve is not booked time (WDL D-01, [WDL ADR-0001](adr/wdl-0001-widen-the-working-window-by-one-hour-capacity-unchanged.md)). Org owns the reserve and passes it to scheduling with the terms (`OrgApi.ResourceTerms.reserveMinutes`).
- The window must end by 24:00, reserve included. The check runs on new records and on edits that change the start, contract hours or working days; records saved before the rule keep their window and scheduling cuts it at 24:00.
- A part-time end is exact: 09:00 + 6 h 24 min = 15:24, plus the reserve hour.
- A day with no capacity (not a working day, a holiday, outside employment) has no window and no reserve.

How work uses the window (ordinary vs by the clock, Overtime above capacity + reserve): [rules.md](rules.md).

## Capacity and availability

Code: `modules/scheduling/src/domain/capacity.ts`, `daily-figures.ts`, `weekly-figures.ts`, `free-list.ts`; computed on read ([RS ADR-0005](adr/rs-0005-compute-capacity-and-availability-on-read.md)).

- **Daily capacity** = contract hours ÷ working days, on each working day that is not a public holiday and lies within the employment period; zero on other days; unknown for an incomplete record.
- Leave days count as away: work is never laid out on them.
- Hours are stored as minutes and computed in ticks of 1/420 minute, so contract ÷ days never rounds ([RS ADR-0009](adr/rs-0009-store-minutes-and-compute-in-1-420-minute-ticks.md)). The api returns exact minutes; the web rounds to half hours for display, so rounded days may not add up to the rounded week.
- **Free hours** of a week are the sum over its days of capacity − booked, never below zero per day. A week counts as zero when its total is above capacity or it needs attention. Figures, fill and free hours are against **capacity**, not the window: a 9-hour day at 8 hours capacity reads «Fully booked · 9/8» and is not Overtime. The free list and the weekly cell states are in [views.md](views.md).

## Public holidays

Code: `modules/org/src/domain/public-holiday.ts`, `application/holidays/`.

- One company-wide list; one holiday per date (`DuplicateHolidayDate`); a name of up to 100 characters.
- A holiday takes the day out of capacity for everyone whose working day it is.
- Any signed-in user reads the list; manage-holiday-list adds and removes. Removal is a hard delete.

## Teams

Code: `modules/org/src/domain/team.ts`, `application/teams/`.

- A name of up to 100 characters, unique ignoring case and surrounding spaces.
- A team lead is an existing employee record. Only teams created by the import may have no lead.
- A team with members cannot be deleted; the refusal names how many members remain.
- Teams filter the board.

## Projects

Code: `modules/projects/src/domain/project.ts`, `application/projects/`.

- Types: client, internal, bench, training, leave. Each leave type (sick leave, vacation…) is its own leave-type project.
- A name of up to 200 characters, unique among **open** projects by `lower(trim(name))` (RS AC-24).
- Projects are never deleted.

### Closing a project

- **The close date** is the last bookable day: a project is open through the end of it and closed from the next day (RS AC-25).
- The close date is today or later (`CloseDateInPast`).
- A project closed before today cannot be closed again or reopened (`ProjectClosed`); the close date can never be cleared.
- **Closing previews first.** Without `confirm`, a close that would cut or remove work answers `projects.closing_confirmation_required` with the allocations whose estimate ends at the close date and those removed. The confirmed request recomputes everything; the close and the trims commit together. Trims are recorded in history as `trimmed` / `removed` by the user who closed the project.
- **Moving the close date.** While the project is still open, the close date can be set again, earlier or later. An earlier date trims again from the new date. A later date restores nothing: work already trimmed or removed by the first close stays as it is (the hook only trims, `project-closing-hook.ts`).
- Booking a closed project is refused; work a later reflow pushes past a close date is saved and marked «needs attention» on read.

## Reflow confirmations

Org changes that move scheduled work call org's `ScheduleReflowHook` (`modules/org/src/application/ports.ts`), implemented by scheduling (`application/schedule-reflow-hook.ts`). Projects calls `ProjectClosingHook` the same way (above). Each port has a no-op default in its own module and is replaced only in `apps/api/src/composition.ts`; integration tests in `apps/api/test/integration/composition/` and `scheduling/event-reflow.test.ts` prove the real one is wired.

| Change | Asks first? | Then, in the same unit of work |
|---|---|---|
| Add a holiday | Yes, if work moves: `org.capacity_confirmation_required`, «N allocations of M people will move» | Everyone with work on or after the date is laid out again from that date (never before today) |
| Remove a holiday | No (it only adds working time) | The same relayout from that date |
| Change contract hours, working days, working-day start or employment period | Yes, if work moves (same counts) | The person's work is laid out again from today, estimates kept; a new or earlier employment end then trims the estimates past it |
| Close a project | Yes, if work is cut (the list of allocations) | Work past the close date is trimmed or removed |

- The confirmations carry counts only, so they reveal no employment end.
- Each moved allocation is recorded `reflowed` by the user who made the change.
- The people are locked in one statement, in id order, so a holiday over about 100 people stays one short transaction.
