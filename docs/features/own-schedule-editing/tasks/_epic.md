# Epic — own-schedule-editing

> **Brief (decisions + ACs):** [BRIEF.md](../BRIEF.md) · **ADRs:** [0001 owner-or-planner writes](../adr/0001-let-employees-write-their-own-work-allocations.md), [0002 project membership](../adr/0002-record-project-membership-in-the-projects-module.md) · **Supersedes:** schedule-effort-allocations AC-15
> Size **L** · surfaces `[backend-service, web-frontend]` → layers docs · domain · migration · app · ports · ui · tests.

## Goal

Every employee moves, resizes, retitles, creates and removes their own work allocations on My Schedule, with the board's gestures, form and past confirmation. They can create only on projects they are a member of, and project managers maintain membership in the projects UI. Planners and redaction behave as before.

## Scope

- **In:** `modules/projects` (membership domain, table, use cases, facade, routes), `modules/scheduling` (write policy, own-schedule reads), `@arv/contracts/projects` and `@arv/contracts/scheduling`, `apps/web/app/features/projects` (members dialog), `apps/web/app/features/scheduling` (own schedule editing; board and day view by project list project members, T12), one drizzle migration, e2e, release notes.
- **Out:** leave editing by employees, phone gestures, import by employees, dated membership, membership backfill, notifying planners of employee changes (see [open questions](./open-questions.md)).
- **Module graph:** unchanged (`scheduling → projects` already exists; ADR-0002 adds no `projects → org`).

**Build order:** S1 backend: after T01, T02 → T03 → T04 and T05 → T06 run in parallel → S2 UI (T07 and T12 can start after T04; T08 → T09 after T06) → S3 e2e and release. T04 and T07 also wait on open question 8.

## Task map

Same DAG as [tasks.json](./tasks.json).

```mermaid
flowchart LR
  subgraph S1["S1 - Backend"]
    T01["T01 docs: ADRs"]
    T02["T02 domain: membership"]
    T03["T03 migration: project_members"]
    T04["T04 app: membership + facade"]
    T05["T05 app: write policy"]
    T06["T06 ports: own reads + redaction"]
  end
  subgraph S2["S2 - UI"]
    T07["T07 ui: project members"]
    T08["T08 ui: own weeks + day"]
    T09["T09 ui: own timeline"]
    T12["T12 ui: by project lists members"]
  end
  subgraph S3["S3 - Verify and release"]
    T10["T10 tests: e2e"]
    T11["T11 docs: release"]
  end
  T01 --> T02 --> T03 --> T04
  T01 --> T05
  T05 --> T06
  T04 --> T07
  T06 --> T08 --> T09
  T07 --> T10
  T08 --> T10
  T09 --> T10
  T10 --> T11
  T04 --> T12 --> T11
```

## Risks

| Risk | Mitigation |
|---|---|
| An owner learns the employment end from where a ripple stops or what is marked needs attention in a preview | T06 adds owner rows to the redaction matrix for preview, outcomes and save results (AC-10) |
| A non-owner probes allocation ids | `PermissionDenied` for foreign and missing ids alike, before version or rules checks (AC-07) |
| Employees can't create on day one because membership starts empty | Release step in T11; open question 2 |
| The gesture layer assumes the board's editing context (person rows, any project) | T08 passes a fixed person and the member project list through the same context; no fork of the layer |
