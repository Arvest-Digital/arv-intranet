---
status: Accepted
owner: "dmitro.b"
reviewers: ["Tech Lead"]
updated_at: "2026-12-04"
feature_size: L
ticket: "BRIEF D-01–D-04 (see docs/features/scheduling/decisions.md)"
---

# 0001 — Let employees write their own work allocations: edit-allocations or owner, checked in the scheduling use cases

- **Status:** in force. The owner-or-planner policy holds as written; leave and import stay planner-only.
- **Date:** 2026-12-04
- **Deciders:** dmitro.b (author / owner), accepted when commissioning T01 on 2026-12-04

## Context

Every scheduling write, the layout preview and the gesture-outcome read start with `requirePermission(EDIT_ALLOCATIONS)` (BRIEF F-2). Reading one allocation and its history needs view-whole-board or edit-allocations (F-3). The owner wants every employee to move, resize, retitle, create and remove **their own** work allocations on My Schedule, past ones included after confirmation (D-01–D-03), and to create only on projects they are a member of (D-04).

A person's work is a queue that only that person's saves reflow (F-6). So an owner's change can't move anyone else's work, and "own" needs nothing more than "the allocation's employee is me".

## Decision drivers

- Authorization stays in the application layer of the module that owns the data (repo rule: no business logic in `apps/api`, the `projects` facade does no permission checks).
- No new permission key: the BRIEF says every employee can edit their own work.
- Answers to a non-owner must not reveal whether an allocation exists (AC-07).
- Redaction stays as it is (schedule-effort-allocations AC-21). Previews and outcomes go through the same viewer policy as reads (AC-10).
- One check point per use case, so the policy can't drift between create, change, remove, preview and outcomes.

## Considered options

1. **Owner-or-planner policy in scheduling's application layer.** Add `requireAllocationWriter` next to `requireBoardViewer` in `application/viewer.ts`. It resolves the actor's linked employee through `OrgApi.employeeByLogin` (as `getMySchedule` does) and answers `Planner` (edit-allocations) or `Owner { employeeId }`. Anything else gets `PermissionDenied`. Each use case then checks the target:
   - change, remove, gesture outcomes: the allocation must be work and belong to `employeeId`. Otherwise, including when it doesn't exist, the answer is `PermissionDenied`, before any version or rules check.
   - create and layout preview: `employeeId` must be theirs, the kind must be work, and `ProjectsApi.isMember(projectId, employeeId)` must be true.
   - get-allocation and history: also allowed for the owner of the allocation.
2. **A new permission `scheduling:edit-own-allocations`** granted to every role. Same checks as option 1, plus a key to grant and revoke.
3. **A separate `/scheduling/my-allocations/*` route family** with its own use cases that always write as the signed-in employee.

## Decision outcome

**Chosen: Option 1.** It is the smallest change that keeps one write path: the same use cases, contract, reflow, lock and past confirmation for planners and owners. The policy is a single function, tested once in the domain and once per use case.

Option 2 adds a key that every role would get, so it restricts nothing today. If the owner later wants to switch self-editing off for some roles, it is a one-line change in `requireAllocationWriter`. Option 3 duplicates create, change and remove and their contract shapes for a difference that is only *who* may write, and the web would need a second client for the same gestures.

## Consequences

**Positive**
- The web reuses the board's gesture layer, popover and form on My Schedule unchanged. Only the editing context differs: the person is fixed and the project list holds the member projects.
- Planners see no behavior change (AC-12).

**Negative**
- Writes from employees now look up their employee record (`employeeByLogin`) on every write. That is one indexed read; planners skip it.
- `scheduling` calls `ProjectsApi.isMember` on create. That is a new facade method, not a new edge: scheduling → projects already exists.
- The redaction matrix (`apps/api/test/integration/redaction/matrix.test.ts`) gains rows for the owner on the preview, outcome and save results. An owner without manage-employee-records must not learn the employment end from where a ripple stops.

**Neutral**
- Leave stays planner-only (BRIEF defaults). `requireAllocationWriter` refuses leave for owners, so leave requests can come later through a `requests` module without touching this rule.

## Links

- Brief: section references are to `git show ec0d17c:docs/features/own-schedule-editing/BRIEF.md`; decisions: [OSE](../decisions.md#ose-own-schedule-editing) D-01–D-04, AC-01–AC-10, AC-12
- Related: [ADR-0002](./ose-0002-record-project-membership-in-the-projects-module.md); schedule-effort-allocations [ADR-0001](./sea-0001-lay-out-allocations-from-start-and-estimate-in-a-per-person-queue.md), [ADR-0003](./sea-0003-drive-gestures-on-every-view-from-one-time-scaled-layer.md)
