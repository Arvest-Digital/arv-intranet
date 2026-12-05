# Release runbook — employees edit their own schedule

How to release own-schedule-editing in one environment: every employee may move, resize, create and remove **their own work allocations** on My Schedule, creating only on projects they are a member of, and managers keep project membership on the projects page. Run it in **every** environment, previews included.

- Owner: Tech Lead
- Sources: [BRIEF](./BRIEF.md) (D-01–D-05, AC-01–AC-15), [ADR-0001](./adr/0001-let-employees-write-their-own-work-allocations.md) (owner-or-planner writes), [ADR-0002](./adr/0002-record-project-membership-in-the-projects-module.md) (membership in `projects`), [open questions and owner rulings](./tasks/open-questions.md) (question 8 ruled (a) on 2026-12-05), «As built» of [T04](./tasks/t04-membership-use-cases-and-routes.md)–[T10](./tasks/t10-e2e-own-schedule-editing.md) and [T12](./tasks/t12-board-by-project-lists-members.md)
- Status: draft, waiting for owner review of the [release notes](#release-notes)

## Contents

- [What changes](#what-changes)
- [Before you start](#before-you-start)
- [Step 1 — Migrate](#step-1--migrate)
- [Step 2 — Deploy api, then web](#step-2--deploy-api-then-web)
- [Step 3 — Add members to active projects](#step-3--add-members-to-active-projects)
- [Step 4 — Smoke check](#step-4--smoke-check)
- [If something goes wrong](#if-something-goes-wrong)
- [Release notes](#release-notes)

## What changes

- **One migration, additive.** `0009_projects_members.sql` creates `projects.project_members` (`project_id`, `employee_id`, `added_at`, `added_by`; primary key on the pair, cascade on project delete, an index on `employee_id`). Nothing existing is touched; the table starts **empty** (open question 2: no seeding from existing allocations).
- **Who may write.** Create, change, remove, the layout preview and the gesture outcomes accept a planner (`scheduling:edit-allocations`, as before) **or the owner** of a work allocation: the employee linked to the caller's login (ADR-0001). An owner creates only for themselves and only on a project they are a member of; membership gates creation only, so a former member still changes or removes their own work there. Leave, the import and everyone else's work stay planner-only (`403`).
- **Membership.** Holders of `projects:manage-projects` add and remove members (`/projects/{id}/members*`); planners see the list read-only. `listProjects` items carry `memberIds`, so the board and day view by project list members without work (T12, AC-15).
- **Org employee directory.** `GET /org/employee-directory` (id, name, team; nothing to redact) for holders of manage-employee-records, manage-projects or edit-allocations: the members dialog's picker and names (open question 8, ruling (a)). No new module edge.
- **Own reads.** `getMySchedule`, `getMyDayView` and `getMyTimeline` gain `canEdit` and `projectOptions` (an employee's open member projects, every open work project for a planner). Additive.
- **Web.** My Schedule weeks, day view and the desktop timeline get the board's gestures, details popover and allocation form (person fixed, member projects only); the read-only note is gone on desktop, phones keep «Change your schedule on a larger screen.» (AC-14). The projects page gets «Members».
- **Contract: additive.** Folded into [the base contract](../resource-scheduling/contracts/openapi.yaml) as 0.4.0 (T11).
- **No permission is added or renamed.** Nobody gets new roles: «employee» means any signed-in login linked to an employee record.

## Before you start

1. [ ] `pnpm lint && pnpm typecheck && pnpm test`, `pnpm test:integration` and `pnpm test:e2e` pass on the commit being released.
2. [ ] `DATABASE_URL=<direct url> pnpm db:status` shows `0009_projects_members` as the only pending migration (everything else applied). Anything else pending belongs to another release, so finish that one first; on a Changed, Skipped or Missing file use the `db-migration-recovery` skill.
3. [ ] Use Neon's **direct** (non-pooled) URL for `db:migrate` and `db:status`, never Hyperdrive.
4. [ ] Know who will add members (step 3): at least one person holding `projects:manage-projects`. Until members are added, employees can still move, resize and remove their own work, but «New allocation» on My Schedule offers no project.

## Step 1 — Migrate

```sh
DATABASE_URL=<direct url> pnpm db:migrate
DATABASE_URL=<direct url> pnpm db:status
```

`db:status` now shows nothing pending. The old api runs fine on the new table (it never reads it), so the migration may go out any time before step 2.

## Step 2 — Deploy api, then web

```sh
pnpm --filter @arv/api run deploy
pnpm --filter @arv/web run deploy
```

Api first: the new web reads `canEdit`, `projectOptions`, `memberIds` and the directory, which the old api doesn't send (an old api answers the own reads without them, and the web would fail to decode them). The new api is safe under the old web: every change is additive, and the old web offers no editing on My Schedule. Keep the gap between the two deploys short.

## Step 3 — Add members to active projects

Membership starts empty (ADR-0002, open question 2). A manage-projects holder opens **Schedule → Projects**, then **Members** on each open client, internal, bench or training project, searches each person by name and adds them. Leave projects have no members.

To see which people already have work on which open project (a starting list, not a rule), run this read-only query on the direct URL:

```sql
BEGIN READ ONLY;
SELECT p.name AS project, e.full_name AS employee
FROM scheduling.allocations a
JOIN projects.projects p ON p.id = a.project_id
JOIN org.employee_records e ON e.id = a.employee_id
WHERE p.type <> 'leave'
  AND (p.close_date IS NULL OR p.close_date >= current_date)
GROUP BY p.name, e.full_name
ORDER BY p.name, e.full_name;
ROLLBACK;
```

(It joins three module schemas, which the app never does; it's a one-off operator query, read-only.)

## Step 4 — Smoke check

- [ ] Projects page as a manage-projects holder: «Members» on open projects shows a count; add and remove a person; the count follows. Leave projects have no «Members».
- [ ] Projects page as a planner without manage-projects: «Members» opens a read-only list (no search, no remove).
- [ ] My Schedule as an employee with no access roles who is a member of one project: on a desktop, «New allocation» offers only that project; dragging a bar moves it and says «… now runs …»; Remove asks to confirm and deletes; their leave has no edit control. On a phone, a note says changes are made on a larger screen.
- [ ] Board by project: an open project with members and no work shows the members on empty rows.

## If something goes wrong

- **My Schedule fails to load for everyone after step 2:** the web went out before the api (it can't decode the own reads without `canEdit`). Deploy the api.
- **«New allocation» on My Schedule lists no project:** the employee is a member of no open project. Add them (step 3).
- **A member's name reads «Unknown employee»:** the member id is no employee record (ids aren't checked against org, ADR-0002 option 1), or the directory failed to load (the dialog says so). Remove and add the right person.
- **«Members» is missing for a planner or manager:** they hold neither manage-projects nor edit-allocations, or a permission key was renamed (the directory's readers are spelled out in org, TODO.md: a rename fails closed).
- **Rolling back:** roll back the web first, then the api. The table stays (no down migration): the old api ignores it, and members added meanwhile are kept for the roll forward. Employees lose editing again while rolled back; nothing they saved needs undoing.

## Release notes

Draft for the owner to review before it goes out.

### For managers (manage projects)

- **Projects now have members.** On **Schedule → Projects**, «Members» on a project lists who is on it. Search a person by name to add them; remove anyone with ×. Removing a member keeps their allocations; it only stops new ones.
- **Please add members to every active project now.** The lists start empty, and employees can only create work on projects they are a member of.

### For planners

- **Employees can now change their own schedule.** They move, resize, create and remove their own work allocations on My Schedule, with the same drag, keyboard and form as the board, and the same confirmation when a change touches days before today. Their changes show in the allocation history under their name.
- **They create only on projects they are a member of**, and never book, change or remove leave: leave stays with you, as does the import and everyone else's work.
- **You see project members read-only** on the projects page, and the board and day view grouped by project list each project's members, with empty rows for those without work there.

### For employees

- **You can now change your own schedule on My Schedule** (on a computer): drag a bar to move it, drag its right edge to change the estimate, select days or a time range to create an allocation, and open a bar to edit, see its history or remove it. With the keyboard: focus a bar, press M or E, then the arrow keys, Enter to save, Escape to cancel.
- **You can create work only on projects you are a member of.** If a project is missing from the list, ask a manager to add you to it.
- **Leave stays with your planner**, as before. On a phone the schedule is view only; make changes on a larger screen.
- **Changes to days before today** ask you to confirm what moves, as for planners.
