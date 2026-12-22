# Access

Who may read and write what in scheduling, and what each viewer is not shown. Permissions are granted through identity's access roles; how a request gets its actor and how `requirePermission` works is in [ARCHITECTURE.md › Authentication and permissions](../../../ARCHITECTURE.md#authentication-and-permissions). Everything is denied by default, and every check runs on each request, never once at sign-in (RS AC-14).

## Permissions

Six permissions, declared by the module that checks them (RS ADR-0003, identity ADR-0004). Keys are never renamed; a rename retires the old key.

| Module | Key | Grants |
|---|---|---|
| `org` | `org:manage-employee-records` | Create and change employee records, link logins, keep teams; also shows employment end dates |
| `org` | `org:manage-holiday-list` | Add and remove public holidays |
| `projects` | `projects:manage-projects` | Create projects of every type, close them, keep project members |
| `scheduling` | `scheduling:view-whole-board` | Read every person's schedule: the board, the free list, allocation history |
| `scheduling` | `scheduling:edit-allocations` | Create, change and remove anyone's allocations and book leave; includes everything view-whole-board allows (RS AC-12b) |
| `scheduling` | `scheduling:see-leave-reasons` | See a leave's type instead of «away» for every person |

Code: `modules/org/src/permissions.ts`, `modules/projects/src/permissions.ts`, `modules/scheduling/src/permissions.ts`. The rule «edit includes view» lives in one place, `canViewBoard` in `modules/scheduling/src/domain/visibility.ts`.

`org` and `projects` cannot import `scheduling`, so where they accept a scheduling key they spell it out (`Permission.make('scheduling:…')`). A renamed key there fails closed: its holders silently lose the list. No test checks these spelled-out keys against the catalog (see [backlog.md](backlog.md)).

## Who reads what

| Read | Needs | Code |
|---|---|---|
| Board (weeks, Days, Day), free list | view-whole-board or edit-allocations | `requireBoardViewer`, `application/viewer.ts` |
| An allocation, its history and its logged time | view-whole-board or edit-allocations, or the allocation's own person | `requireBoardViewerOrOwner`, `application/viewer.ts` |
| My schedule (weeks, days, day) | only a login linked to an employee record; none → `NotSetUpAsResource` | `application/my-schedule.ts` |
| Employee records | manage-employee-records | `org/src/application/employee-records/` |
| Employee directory (id, name, team) | manage-employee-records, manage-projects or edit-allocations | `list-employee-directory.ts` |
| Teams | manage-employee-records, view-whole-board or edit-allocations | `teams/list-teams.ts` |
| Public holidays | any signed-in user | `holidays/list-public-holidays.ts` |
| Projects (with `memberIds`) | manage-projects, view-whole-board or edit-allocations | `projects/list-projects.ts` |
| Leave-type projects in that list | see-leave-reasons, edit-allocations or manage-projects (a planner picks the leave type when booking) | `LEAVE_PROJECT_READERS` |
| Project members | manage-projects or edit-allocations (planners read-only) | `members/list-members.ts` |

A user without board permissions who opens the board is offered their own Days view instead, or «no schedule» when their login is not linked to a record. The Day and Days views and times of day have the same audience as the board; they add no permission (SDV BRIEF decision 11).

## Who writes what

The write policy for allocations (one function, `requireAllocationWriter`, planner or owner) is described in [ARCHITECTURE.md › Scheduling writes](../../../ARCHITECTURE.md#module-catalog) and decided in [OSE ADR-0001](adr/ose-0001-let-employees-write-their-own-work-allocations.md). In short: a planner writes anyone's work and leave; an owner writes only their own work, creates only on member projects; leave and the import stay planner-only. What that paragraph does not say:

- **Logged time** follows the same policy: a planner, or the person on their own work, on an open project (`application/time-entries.ts`).
- **Phones are read-only** for everyone: the gesture layer is off on a phone (`useIsPhone`), and My schedule shows «Change your schedule on a larger screen.» (OSE AC-14).
- **A former member** keeps changing and removing their own work on that project; membership gates creation only (OSE open question 6, default).
- **A user with only view permissions** sees allocation details read-only; selecting days does nothing (SDV AC-11).
- **The permission is checked when the change is saved**, including at the end of a drag, not when the view was opened (SDV AC-18).
- **No notification** goes to planners when an employee changes their own schedule; history names who changed what (OSE open question 4, default).
- **The import** needs all three of edit-allocations, manage-employee-records and manage-projects; a refusal names every missing one (RS AC-33). See [import-and-history.md](import-and-history.md).
- **Upkeep writes** each need their module's permission: employee records and teams → manage-employee-records; holidays → manage-holiday-list; projects, closing and members → manage-projects.

Why owners write through the same routes instead of a new permission or a `/my-allocations` route family: [OSE ADR-0001](adr/ose-0001-let-employees-write-their-own-work-allocations.md).

## Project membership

Decided in [OSE ADR-0002](adr/ose-0002-record-project-membership-in-the-projects-module.md); stored in `projects.project_members`.

- A member is an employee id on a project, with who added them and when. No dates: a member stays until removed. Adding an existing member changes nothing.
- The id is not checked against `org` (no `projects → org` edge, OSE open question 7, default): an unknown id never matches an actor, so it grants nothing.
- Membership gates only an owner's **create**; it never limits planners, and it does not limit changing or removing existing work.
- Membership starts empty; it is not seeded from existing allocations (OSE open question 2, default). Members must be added before employees can create work (see the [release runbook](../../runbooks/scheduling-release.md)).
- Leave projects have no members.
- `listProjects` carries `memberIds` for every project list reader, so the board by projects lists members without work (OSE AC-15).
- Accepted risk: the employee directory, which the members dialog uses, lists every record, including people who have left.

## Visibility and redaction

The policy is in `modules/scheduling/src/domain/visibility.ts` and is applied in the presenters before any DTO is built, on every read and on owner write results.

**Leave type** (RS AC-29).
- Shown to holders of see-leave-reasons and to the person themselves. Everyone else sees «away».
- «Away» carries no project id: each leave type is its own project, so the id would reveal the type.
- The board's project filter offers leave projects only to see-leave-reasons holders, with no own-person exception (the filter spans everyone).
- Sick leave is health data; scheduling data as a whole is classified confidential.

**Employment end** (RS AC-21, AC-22).
- The end date, the allocations after it and their «needs attention» marks are shown only to holders of manage-employee-records or edit-allocations. **The person themselves does not see their own end date** without one of these.
- Everyone else sees zero capacity after the end: no allocations, no marks, no Overtime. They cannot tell a hidden end from no end.
- History cuts values at a hidden end and leaves out changes that touched only the days after it.
- An owner who may not see their end gets the same cut on previews, gesture positions, save results, the past-change confirmation and period refusals (OSE AC-10; `failuresSeenBy`, `shiftedSeenBy`).
- Org's reflow confirmations carry counts only («N allocations of M people will move»), so they reveal no end date.

Accepted residual privacy risks (SDV PRD §6.1): days of absence are visible to board viewers; the first zero-capacity day after an employment end is visible; working hours allow some profiling of when a person works.

Names of projects, teams and people, and spreadsheet cells, are stored and shown as plain text.

## Redaction matrix (QG-2)

`apps/api/test/integration/redaction/matrix.test.ts` checks that no response leaks a leave type, a leave project, an employment end or anything after it, through the real Worker: every read operation × every combination of the permissions reads depend on × the viewer's own person and someone else's, plus owner rows for previews, gesture outcomes and save results. Its expectations restate the contract's «Redaction» and «Requires …» text, independently of `visibility.ts`.

- The test reads [contracts/openapi.yaml](contracts/openapi.yaml) and fails when any GET operation in it has no matrix row. A new read endpoint is added to the matrix in the same change.
- Run it with `pnpm test:integration` (needs docker).
