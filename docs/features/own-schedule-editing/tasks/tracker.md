# Tracker — own-schedule-editing

> Status of every task in the epic. States: `todo` · `in_progress` · `blocked` · `review` · `done`. Sizing: S = 2 h, M = half a day, L = one day.

| # | Task | Stage | Layer | Owner | Estimate | Blocked by | Status |
|---|---|---|---|---|---|---|---|
| [T01](./t01-adr-owner-writes-and-membership.md) | Accept ADR-0001 (owner-or-planner writes) and ADR-0002 (project membership in projects); record the ports in ARCHITECTURE.md | S1 | docs | TBD lead | S | — | done |
| [T02](./t02-membership-domain.md) | Project membership in projects/domain: member set per project, add/remove rules, repository port | S1 | domain | TBD lead | S | T01 | done |
| [T03](./t03-migration-project-members.md) | Add projects.project_members (project_id, employee_id, added_at, added_by) through a drizzle-generated migration and its Drizzle adapter | S1 | migration | TBD lead | S | T02 | done |
| [T04](./t04-membership-use-cases-and-routes.md) | Membership use cases, routes and contracts: list / add / remove members (manage-projects), ProjectsApi.isMember and listMemberProjects | S1 | app | TBD lead | M | T03; open question 8 | done |
| [T05](./t05-owner-or-planner-write-policy.md) | requireAllocationWriter: planner or owner of a work allocation on create, change, remove, layout preview and gesture outcomes; owner reads its allocation and history | S1 | app | TBD lead | L | T01 | done |
| [T06](./t06-own-schedule-reads-and-redaction.md) | Own-schedule reads carry the editing capability and the member projects; owner rows in the redaction matrix; integration tests for owner writes | S1 | ports | TBD lead | M | T05 | done |
| [T07](./t07-project-members-ui.md) | Projects page: members list per project with add (employee picker) and remove for manage-projects holders | S2 | ui | TBD lead | M | T04; open question 8 (ruled (a)) | done |
| [T08](./t08-own-weeks-and-day-editing.md) | My Schedule weeks and day view: gesture layer, details popover (Edit, Remove, History), select to create, form with the person fixed and member projects | S2 | ui | TBD lead | L | T06 | done |
| [T09](./t09-own-timeline-editing.md) | My Schedule desktop timeline: drag and resize at 15 minutes and select a time range to create, as on the board timeline | S2 | ui | TBD lead | M | T08 | done |
| [T10](./t10-e2e-own-schedule-editing.md) | E2E: employee edits and creates own work on My Schedule, membership flow, refusals, keyboard and axe | S3 | tests | TBD lead | M | T07, T08, T09 | done |
| [T11](./t11-release-notes-and-doc-folding.md) | Release notes (who adds members first, what employees can now do) and fold the delta into ARCHITECTURE.md and the base openapi | S3 | docs | TBD lead | S | T10, T12 | review |
| [T12](./t12-board-by-project-lists-members.md) | Board and day view by project: list open projects with their members, members without work on empty rows, as By people lists everyone | S2 | ui | TBD lead | M | T04; open question 9 (defaults) | done |
| [T13](./t13-projects-filter-contrast.md) | Projects page: unpressed Type and Status filter choices pass axe color-contrast; T10 audits the fieldsets again | S3 | ui | TBD lead | S | T10 | todo |
