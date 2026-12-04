# Epic — working-day-lunch

> **Brief (decisions + ACs):** [BRIEF.md](../BRIEF.md) · **ADR:** [0001 window + lunch, work minutes per piece](../adr/0001-widen-the-working-window-by-a-lunch-hour-and-store-work-minutes-per-piece.md) · **Supersedes:** schedule-daily-view B-01 decision 4 and PRD non-goal «breaks inside the working day»; schedule-effort-allocations D-02 example, ADR-0001 «Working hours stay as defined»
> Size **M** · surfaces `[backend-service, web-frontend]` → layers docs · domain · migration · ports · app · ui · tests.

## Goal

Every working day holds one hour of flexible lunch: the window ends one hour later (09:00–18:00 for 40h / 5, 09:00–14:00 for 20h / 5), a full day of work fills it and counts as the daily capacity, and load, free hours and the free list keep their numbers. Work booked before release keeps its load; from today on it is laid out over the new window.

## Scope

- **In:** `modules/org` (lunch length, derived end, midnight check, `ResourceTerms.lunchMinutes`), `modules/scheduling` (work calendar, layout, reflow, gesture outcomes, figures, timeline free time, redacted estimate), `scheduling.allocation_segments.work_minutes` (one drizzle-generated column + backfill), `@arv/contracts/scheduling` (additive), `apps/web/app/features/scheduling` (day view cells, timeline hours), `apps/web/app/features/org` (working hours text), a one-off re-layout from today, e2e, release.
- **Out:** a per-person lunch or break field (D-08), a fixed lunch time or a blocked lunch slot (D-02, D-05), lunch subtracted from a timeline selection (D-07), part-day leave, moving past pieces.
- **Module graph:** unchanged (`scheduling → org` already exists; ADR-0001 A1).

**Build order:** S1 backend: after T01, T02 and T03 run in parallel; T03 → T04 and T05 in parallel; T06 waits on T02, T04 and T05 → S2 (T07 and T08 in parallel after T06) → S3 e2e and release. T01 waits on open question 1; T07 on open question 4.

## Task map

Same DAG as [tasks.json](./tasks.json).

```mermaid
flowchart LR
  subgraph S1["S1 - Backend"]
    T01["T01 docs: ADR + pointers"]
    T02["T02 domain: org window"]
    T03["T03 domain: lunch rule + layout"]
    T04["T04 domain: work minutes in reflow"]
    T05["T05 migration: work_minutes"]
    T06["T06 ports: reads, writes, contracts"]
  end
  subgraph S2["S2 - Re-layout and UI"]
    T07["T07 app: re-layout from today"]
    T08["T08 ui: day view, timeline, org"]
  end
  subgraph S3["S3 - Verify and release"]
    T09["T09 tests: e2e"]
    T10["T10 docs: release"]
  end
  T01 --> T02
  T01 --> T03
  T03 --> T04
  T03 --> T05
  T02 --> T06
  T04 --> T06
  T05 --> T06
  T06 --> T07
  T06 --> T08
  T07 --> T09
  T08 --> T09
  T09 --> T10
```

## Risks

| Risk | Mitigation |
|---|---|
| Two pieces on one day hold more than the capacity (per-piece reading of the rule) | ADR-0001 C1: lunch counted once per day; T03 tests two pieces a day |
| Reflow cuts misread a lunch piece's work | Stored `work_minutes` (T05); T04 recomputes cut pieces by the T03 rule and tests ripple and split across a lunch piece |
| Past load changes after the release | Backfill = wall length (T05); readers fall back to wall length on null; the re-layout starts today (T07) |
| A cut bar leaks estimate past a hidden employment end | T06 switches board and history to work minutes; redaction matrix row |
| The web keeps a third copy of the formula | T06 sends `DayCell.workingHours` and `LayoutPiece.minutes`; T08 removes the web formula |
| A resize across the half feels stuck for an hour | Accepted in ADR-0001; open question 6 |
