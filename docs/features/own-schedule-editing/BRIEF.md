---
status: Draft
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: "L"
ticket: "Owner request 2026-12-04: edit allocations on My Schedule"
---

# Brief — own-schedule-editing

Employees edit **their own work allocations** on My Schedule: move, change the estimate and title, create, and remove. Today the own schedule is read-only ([schedule-effort-allocations](../schedule-effort-allocations/BRIEF.md) AC-15), and every scheduling write needs `scheduling:edit-allocations`, which only planners hold. An employee may create an allocation only on a project they are a **member** of. Project membership doesn't exist yet, so this feature adds it to the `projects` module.

## 1. Where it lives today

| # | Fact | Where |
|---|---|---|
| F-1 | The own schedule is read-only, with the note «Your schedule is read-only. Ask a planner to change an allocation.» | `apps/web/app/features/scheduling/components/my-schedule.tsx` (`READ_ONLY_NOTE`), schedule-effort-allocations AC-15, T20 |
| F-2 | Create, change and remove, the layout preview and the gesture-outcome read all start with `requirePermission(EDIT_ALLOCATIONS)`. | `modules/scheduling/src/application/allocations/*.ts`, `layout-preview.ts`, `gesture-outcomes.ts` |
| F-3 | An allocation and its history need view-whole-board or edit-allocations (`requireBoardViewer`). | `modules/scheduling/src/application/viewer.ts`, `history.ts`, `get-allocation.ts` |
| F-4 | The own schedule finds the signed-in employee through `OrgApi.employeeByLogin`. A login linked to no employee gets `NotSetUpAsResource`. | `modules/scheduling/src/application/my-schedule.ts` |
| F-5 | A project is only id, name, type and close date. Nothing records who works on it. | `modules/projects/src/infrastructure/schema.ts`, `ProjectsApi` |
| F-6 | A person's work forms a queue. A save reflows only that person's queue, so an employee's change can't move anyone else's work. | schedule-effort-allocations ADR-0001, D-04, D-05 |

## 2. Decisions (owner, 2026-12-04)

| # | Question | Decision |
|---|---|---|
| D-01 | Who edits on My Schedule? | **Every employee, their own allocations.** Planners (edit-allocations) keep editing everyone's, on My Schedule too. |
| D-02 | Which actions? | **All four:** move the start, change the estimate and the title, create, remove. Same gestures, keyboard and form as the board (schedule-effort-allocations AC-09, AC-10, AC-19). |
| D-03 | Changes touching days before today? | **Same as a planner:** allowed after the confirmation listing everything that moves (schedule-effort-allocations D-09, AC-06). |
| D-04 | On which projects can an employee create? | **Only projects they are a member of.** |
| D-05 | Where does membership come from? | **New: project membership in the `projects` module**, managed in the projects UI. See [ADR-0002](./adr/0002-record-project-membership-in-the-projects-module.md). |

Defaults taken without asking (change them here if wrong):

- **Ownership** means the allocation's `employeeId` equals the employee record linked to the actor's login. Nothing else grants access: not the team, not the manager.
- **Work only.** Leave stays planner-only: an employee doesn't book, move or remove their own leave here. Leave reflows everyone's work, and a leave request flow belongs to a future `requests` module.
- **Membership gates creation only.** An employee may still change or remove their own allocation after leaving the project's members. Membership never limits planners.
- **Same rules otherwise:** a closed project refuses work as it does for planners, needs-attention overflow is saved and marked, history attributes the change to the employee, and saves for one person stay serialized (schedule-effort-allocations AC-08, AC-17).
- **Phone views stay read-only.** The 390 px day cards and the vertical timeline list have no gestures on the board either.
- **Import stays planner-only.**
- **Membership managers:** holders of `projects:manage-projects`. No new permission.
- **No backfill.** Membership starts empty; whoever manages projects adds the members.
- **No new module edge.** `projects` stores a member's `EmployeeId` without asking `org` whether it exists. An unknown id never matches an actor, so it grants nothing.

Accepted on review of the redaction matrix (owner, 2026-12-09):

- **Members are visible to board viewers.** `listProjects` carries `memberIds` for everyone who may list projects, `scheduling:view-whole-board` alone included, so the board by project can draw members (T12). Who added a member and when stays in `listProjectMembers` (manage-projects or edit-allocations).
- **Residual risk: the directory lists former employees.** `listEmployeeDirectory` includes people whose employment has ended, without dates, for holders of manage-employee-records, manage-projects or edit-allocations. Comparing it with the board can tell that someone has left. Accepted: no end date or reason is shown.

## 3. Acceptance criteria

| AC | Story | Criterion |
|---|---|---|
| AC-01 | move own | An employee without edit-allocations drags their own work bar on My Schedule (weeks, day view, desktop timeline) or presses M with the arrow keys. The start moves at the view's step, with the same preview of what moves. Only their own queue moves. |
| AC-02 | estimate and title | The same employee resizes the right edge (or presses E), or edits the estimate and title in the form. The change saves and ripples in their own queue only. |
| AC-03 | create own | On My Schedule, selecting days or a time range, or «New allocation», opens the form with the person fixed to the employee. The project list offers only projects they are a member of that are open on the start date. |
| AC-04 | create refused | A create request from an employee without edit-allocations for another person, or for a project they aren't a member of, is refused with `PermissionDenied` and nothing is written. |
| AC-05 | remove own | The employee removes their own work allocation from its popover. The chain behind it is pulled back (schedule-effort-allocations AC-05). |
| AC-06 | past | A change by the employee that touches days before today asks for the same confirmation as a planner's (schedule-effort-allocations AC-06). Nothing changes if they cancel. |
| AC-07 | not theirs | An employee without edit-allocations who changes, removes, previews or asks gesture outcomes for an allocation that isn't theirs, or that doesn't exist, gets `PermissionDenied`. The answer doesn't reveal whether the allocation exists. |
| AC-08 | leave | An employee without edit-allocations can't create, change or remove leave, their own included (`PermissionDenied`). Their leave row shows no edit affordance. |
| AC-09 | history | The employee opens History on their own allocation. Entries for their own changes name them as the changer. |
| AC-10 | visibility | Redaction is unchanged (schedule-effort-allocations AC-21). Previews, gesture outcomes and save results shown to an employee without manage-employee-records or edit-allocations reveal no employment end and no allocation after it. |
| AC-11 | membership | A holder of manage-projects adds and removes members on a project. Removing a member leaves their allocations as they are. Without manage-projects, the members list is read-only or hidden. |
| AC-12 | planners | A planner on their own My Schedule can do everything AC-01–AC-05 describe, on any project. Board, day view, timeline and projects view behave as before. |
| AC-13 | not set up | A login linked to no employee record still gets the «not set up» state, with no edit affordance. |
| AC-14 | copy | The read-only note is gone from the desktop own schedule. The phone views keep a note saying changes are made on a larger screen. |
| AC-15 | by project | On the board and the day view grouped by project, every project open in the window with a member or an allocation gets a group, and each of its members the viewer may see on the board gets a row, with 0h and free cells when they have no work there. With nothing allocated, By projects lists these groups as By people lists everyone; with no group at all it shows the same «No allocations …» line, never an empty table. (Owner request 2026-12-04, T12.) |

## 4. What this supersedes

| Doc | Item | Status after this feature |
|---|---|---|
| schedule-effort-allocations | AC-15 «own schedule … read-only» | Superseded by D-01, AC-01–AC-05 (project rows stay; pointer added by T01) |
| schedule-effort-allocations | T24 note «the own schedule … really read-only» | Superseded for desktop; phone unchanged (AC-14) |
| resource-scheduling | Writes require `scheduling:edit-allocations` | Narrowed: edit-allocations **or** owner of a work allocation ([ADR-0001](./adr/0001-let-employees-write-their-own-work-allocations.md)) |
| resource-scheduling | AC-02b «for each resource on it» (board by project) | Extended by AC-15: members without work on the project get a row too (T12) |
| schedule-daily-view | AC-01b, the same for the day view | Extended by AC-15 (T12) |
