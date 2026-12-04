---
status: Proposed
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: L
ticket: "BRIEF D-04, D-05 (docs/features/own-schedule-editing/BRIEF.md)"
---

# 0002 — Record project membership in the projects module, as a plain set of employee ids

- **Status:** Proposed
- **Date:** 2026-12-04
- **Deciders:** dmitro.b (author / owner)

## Context

An employee may create allocations only on projects they are a member of (BRIEF D-04). Nothing records membership today: a project is only id, name, type and close date (F-5). The owner chose to add membership to `projects` (D-05) rather than infer it from existing allocations.

The module graph is `projects → (none)` and `scheduling → identity, org, projects`. A member is an employee, whose record lives in `org`.

## Decision drivers

- `projects` owns what a project is, and who works on it is part of that. Scheduling only asks.
- Repo ADR 0001: no foreign keys or queries across module schemas.
- Don't add a module edge without the owner's approval (CLAUDE.md). `projects → org` would be new.
- Membership must be cheap to check on every create (one indexed lookup) and to list for the form (AC-03).

## Considered options

1. **`projects.project_members (project_id, employee_id, added_at, added_by)`, primary key `(project_id, employee_id)`, no edge to org.** `ProjectsApi` gains `isMember(projectId, employeeId)` and `listMemberProjects(employeeId)`. The manage-projects use cases add and remove members by `EmployeeId`. The web picks employees from the org list it already loads. `projects` doesn't check that the id exists: an unknown id never matches an actor, so it grants nothing.
2. **Same table, plus `projects → org`** to refuse unknown or ended employees when adding them.
3. **Membership in scheduling** (`scheduling.project_members`), managed from the board.
4. **Infer membership** from "has a work allocation on the project" (no new table).

## Decision outcome

**Chosen: Option 1.** It puts membership where the owner put it (D-05) and keeps the module graph unchanged. The integrity check of option 2 only guards against a stale picker, and the price is a new edge that every future `projects` change must respect. If unknown ids become a real problem, option 2 is an additive change.

Option 3 puts project facts into the module that consumes them, and the next consumer (tasks, D-18 of schedule-effort-allocations) would have to depend on scheduling for them. Option 4 was offered and declined: it gives a new joiner no way to start, and a planner's booking would silently grant self-booking rights.

No dates on membership: a member is a member until removed (BRIEF defaults). A dated membership can extend the row later.

## Consequences

**Positive**
- One drizzle-generated migration adding one table in the `projects` schema. No data migration, no backfill (BRIEF defaults).
- Scheduling gets its answer through the facade it already depends on.

**Negative**
- Ids of employees who were deleted or never existed can stay as members until someone removes them. They grant nothing, but the members list must show «Unknown employee» for an id the org list doesn't contain.
- Membership starts empty, so employees can't create until a manager adds them (BRIEF open question 2).

**Neutral**
- Closing a project leaves its members as they are. Creating work on a closed project is refused anyway.

## Links

- Brief: [../BRIEF.md](../BRIEF.md) D-04, D-05, AC-03, AC-04, AC-11
- Related: [ADR-0001](./0001-let-employees-write-their-own-work-allocations.md); [ARCHITECTURE.md](../../../../ARCHITECTURE.md) module graph
