# TODO

## Org and projects name other modules' permission keys as strings

Three list reads accept permissions that another module declares. The owning module can't import the declaring one
(scheduling calls org and projects, so that would be a cycle), so each spells the foreign keys out as strings:

- `GET /org/teams` — `TEAM_LIST_READERS` in `modules/org/src/application/teams/list-teams.ts`:
  `org:manage-employee-records`, `scheduling:view-whole-board` or `scheduling:edit-allocations`.
- `GET /projects` — `PROJECT_LIST_READERS` and `LEAVE_PROJECT_READERS` in
  `modules/projects/src/application/projects/list-projects.ts`: `projects:manage-projects`,
  `scheduling:view-whole-board` or `scheduling:edit-allocations`; leave-type projects only for
  `scheduling:see-leave-reasons`, `scheduling:edit-allocations` or `projects:manage-projects`.
- `GET /org/employee-directory` — `EMPLOYEE_DIRECTORY_READERS` in
  `modules/org/src/application/employee-records/list-employee-directory.ts`: `org:manage-employee-records`,
  `projects:manage-projects` or `scheduling:edit-allocations`.

A renamed or retired key fails closed: its holders silently lose the team list, the project list (or the leave projects
in it), or the members dialog's picker and names. No test checks these keys today.

To check later:
- An api test that every key in these lists is in the host's permission catalog.
- Revisit if more cross-module "any of" reads appear: a host-supplied list of reader permissions (a port wired in
  `composition.ts`) would keep org and projects from naming another module's keys.
- The Security Lead still has to confirm the read matrix for these lists before launch.

## In-memory fakes duplicate adapter logic

Use-case tests run on fakes (`modules/*/src/application/testing.ts`) that re-implement what the Drizzle adapters do in
SQL. Example: «employed in a window» exists in `OrgApiLive.employedIn` and again in scheduling's fake `employedIn`.
If one copy changes and the other doesn't, unit tests stay green and only integration tests (if any cover it)
catch the drift.

To decide: a shared contract test per port (one suite of expectations run against the fake and against the Drizzle
adapter in `apps/api/test/integration/`), starting with the ports whose fakes carry real logic (`listInWindow`,
`employmentTerms`, `employedIn`).

## `OrgApi.employedIn` filters in memory

`employedIn` loads every employee record (or a team's) through `records.list()` / `listByTeam()` and filters
the employment-period overlap in JS. Fine at intranet scale; cost grows linearly with headcount on every board and
free-list request.

Fix when needed (cheap, hours): add `EmployeeRecordRepository.listEmployedIn(window, teamId?)` with the overlap in
`WHERE` (`employment_start IS NULL OR employment_start <= $to`, `employment_end IS NULL OR employment_end >= $from`)
and call it from `OrgApiLive`. The facade signature stays, so scheduling and its tests don't change.

To decide: the threshold that triggers it (e.g. > 1000 employee records, or board latency below).

## Board reads span three modules in separate queries

No `JOIN` across module schemas, so `getBoard` reads org (resources, holidays, own login), scheduling (allocations)
and projects (names, types) as separate queries. Every facade method takes id lists, so this is about five queries
per board regardless of headcount, not N+1. Only the payload grows. Every request's latency is in the request log
(`apps/api/src/middleware/request-log.ts`), so the decision can rest on numbers.

If it becomes too slow, cheapest first:
- Cache rarely changing reference data (public holidays, projects) per request window.
- A read model in scheduling: a copy of the employee fields the board needs, kept current by org events. The clean
  option within the architecture, but needs event infrastructure and handling of lag (days of work + ADR).
- A read-only SQL view across schemas for the board only: fast, but an explicit exception to «no cross-schema links»,
  so it needs an ADR.
