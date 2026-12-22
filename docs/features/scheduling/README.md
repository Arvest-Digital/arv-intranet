# Scheduling

Scheduling is the intranet's planner and tracker for people's time. Planners book work and leave for every employee; employees see their own schedule, book and move their own work on projects they belong to, and log the time they actually spent. The plan (a start + an estimate, laid out through each person's queue) and the fact (logged time) are kept apart.

It replaced a shared planning spreadsheet, where answering «who is free in the next two weeks» took about an hour of messages. It is the intranet's first business feature: the employee records and projects it introduced are the shared records other features reuse.

The feature spans three modules: `org` (employee records, teams, holidays), `projects` (projects, membership) and `scheduling` (allocations, figures, views, history, import, logged time). See the module catalog in [ARCHITECTURE.md](../../../ARCHITECTURE.md#module-catalog).

## Who uses it

| Who | Typically holds | Does |
|---|---|---|
| Planner | `scheduling:edit-allocations` (often `scheduling:see-leave-reasons`) | Books anyone's work and leave, reads the whole board, the free list and history |
| Viewer (lead, manager) | `scheduling:view-whole-board` | Reads the whole board, the free list and history |
| HR / office | `org:manage-employee-records`, `org:manage-holiday-list` | Keeps employee records, teams and the holiday list |
| Project manager | `projects:manage-projects` | Creates and closes projects, keeps project members |
| Employee | no permission, a login linked to an employee record | Reads their own schedule; changes their own work and books new work on member projects (desktop) |

Permissions and what each one reads and writes: [access.md](access.md).

## Views

Full description: [views.md](views.md).

- **Days** (`/schedule`, the default): one to four weeks, a column per day, person → project rows.
- **Weeks** (`/schedule?zoom=week`): one to twelve weeks, a cell per person and week.
- **Day** (`/schedule/timeline`): one day on a 00:00–24:00 scale, by people or by projects.
- **My schedule** (`/schedule/mine`): the signed-in employee's own weeks, days and day.
- **Free list**: a side panel on the board, «who has at least X free hours in the next N weeks».
- **Projects**, **Employees**, **Teams**, **Holidays**, **Import**: upkeep pages for the records in [org-and-projects.md](org-and-projects.md) and [import-and-history.md](import-and-history.md).

## Doc map

| File | What it holds |
|---|---|
| [rules.md](rules.md) | How allocations behave: start + estimate, layout modes, queue, splits and joins, past changes, Overtime, events, logged time |
| [views.md](views.md) | The UI: weeks board, Days, Day, My schedule, filters, search, the free list, gestures |
| [access.md](access.md) | Permissions per module, who reads and writes what, owner writes, membership, redaction |
| [org-and-projects.md](org-and-projects.md) | Employee records, working window, holidays, teams, capacity, projects and closing, reflow confirmations |
| [import-and-history.md](import-and-history.md) | The one-time spreadsheet import, allocation history and its retention |
| [nfr.md](nfr.md) | Latency and scale targets, accessibility, phones, time zone, concurrency, what is not implemented |
| [decisions.md](decisions.md) | Registry of every decision ID (RS, SDV, SEA, OSE, WDL, OT, PT) and the map of old IDs |
| [data-model.md](data-model.md) | Tables of `org`, `projects` and `scheduling` |
| [backlog.md](backlog.md) | Open questions, open tasks, parked ideas, pending sign-offs |
| [adr/](adr/) | Kept architecture decision records, prefixed by stage |
| [contracts/openapi.yaml](contracts/openapi.yaml) | The HTTP contract of `org`, `projects` and `scheduling` (source of truth for routes; the redaction matrix test reads it) |
| [../../runbooks/scheduling-release.md](../../runbooks/scheduling-release.md) | The pending release of this branch |

Terms (allocation, estimate, layout, queue, ripple, reflow, split, anchor, Overtime…) are defined once in [CONTEXT.md](../../../CONTEXT.md).

## Stage history

The feature was built in seven stages, each with its own brief and decision IDs. The stage folders are gone; their live content is in this folder, and the full documents are in git (`git show ec0d17c:docs/features/<folder>/…`).

| Stage folder | Prefix | Started | What it introduced |
|---|---|---|---|
| `resource-scheduling` | RS | 2026-10-27 | The three modules, the six permissions, employee records, teams, holidays, projects and closing, the weekly board, the free list, allocation history and purge, the one-time import |
| `schedule-daily-view` | SDV | 2026-11-21 | Days and Day views as zooms of the board URL, dedicated day and timeline reads, working-day start, per-day overbooking, drag and keyboard gestures |
| `schedule-effort-allocations` | SEA | 2026-11-28 | Work booked by start + estimate, the stored layout, the per-person queue (ripple, split, reflow, trim), one gesture layer on every view |
| `own-schedule-editing` | OSE | 2026-12-04 | Employees write their own work; project membership; the org employee directory |
| `working-day-lunch` | WDL | 2026-12-04 | The working window = capacity + one reserve hour; the Overtime threshold |
| `overtime` | OT | 2026-12-10 | The «by the clock» layout mode and the Overtime label |
| `planner-tracker` | PT | 2026-12-12 | One booking across days, anchors and «follows», one hour scale, the «now» line, logged time, Day by projects, the project filter |

Later stages override earlier ones; where they disagree, [decisions.md](decisions.md) records which ruling is in force.

## How to read IDs in code comments

Code comments cite decisions and acceptance criteria by ID, often without the stage prefix (`D-12`, `AC-22`, `ADR-0007`, `sad §8`, `T09`).

- Find the stage from the file or the surrounding comment (`planner-tracker D-12`, `own-schedule-editing AC-10`); an ID with no stage near it is usually RS for `AC-xx` and `ADR-00xx` in `org`, `projects` and the older parts of `scheduling`.
- Look the ID up in [decisions.md](decisions.md), which maps every decision and the old AC, ADR and QG numbers to the rule that is in force and the doc that describes it.
- Task numbers (`T09`) and `sad §`/`PRD §` references point at deleted process documents; they carry no rule on their own. Use git history if you need them.
- New docs write IDs with the prefix (`PT D-12`, `SEA AC-23`, `RS ADR-0007`). IDs are never renumbered.
