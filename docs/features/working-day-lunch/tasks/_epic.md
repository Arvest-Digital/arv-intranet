# Epic — working-day-lunch

> **Brief (decisions + ACs):** [BRIEF.md](../BRIEF.md) · **ADR:** [0001 window + one hour, capacity unchanged](../adr/0001-widen-the-working-window-by-one-hour-capacity-unchanged.md) · **Supersedes:** schedule-daily-view B-01 decision 4 and PRD non-goal «breaks inside the working day»; schedule-effort-allocations D-02 example, ADR-0001 «Working hours stay as defined»
> Size **S** · surfaces `[backend-service, web-frontend]` → layers docs · domain · app · ui · tests.

## Goal

Every working day is one hour longer than the daily capacity, for everyone (09:00–18:00 for 40h / 5, 09:00–14:00 for 20h / 5). Work is laid out back-to-back over the longer window exactly as today, nothing is blocked, and capacity, load figures and the free list stay as they are (owner ruling 2026-12-04).

## Scope

- **In:** `modules/org` (reserve hour, derived end, midnight check, `ResourceTerms.reserveMinutes`), `modules/scheduling` (work calendar, working hours, every calendar builder, the overbooking threshold, open question 1 ruled C2), `@arv/contracts/scheduling` (`DayCell.workingHours`, additive), `apps/web/app/features/scheduling` (day view window, overbooking texts), `apps/web/app/features/org` (working hours hint), e2e, release notes.
- **Out:** a lunch rule or lunch slot (D-02, ADR-0001 option A), stored work minutes, any migration, a per-person reserve field (D-01), a re-layout at release (open question 2, ruled 2026-12-04), changes to capacity, free hours or the free list (D-03).
- **Module graph:** unchanged (`scheduling → org` already exists; ADR-0001 B1).

**Build order:** S1 backend: T01, then T02; after T02, T03 and T04 run in parallel → S2 T05 → S3 T06 then T07. Open questions 1–5 were ruled by the owner on 2026-12-04 as their defaults; nothing waits on them.

## Task map

Same DAG as [tasks.json](./tasks.json).

```mermaid
flowchart LR
  subgraph S1["S1 - Backend"]
    T01["T01 docs: ADR + pointers"]
    T02["T02 domain: org window end"]
    T03["T03 app: window in scheduling + DayCell.workingHours"]
    T04["T04 domain: overbooking above the window"]
  end
  subgraph S2["S2 - UI"]
    T05["T05 ui: day view, org hint, overbooking texts"]
  end
  subgraph S3["S3 - Verify and release"]
    T06["T06 tests: e2e"]
    T07["T07 docs: release"]
  end
  T01 --> T02
  T02 --> T03
  T02 --> T04
  T03 --> T05
  T04 --> T05
  T05 --> T06
  T06 --> T07
```

## Risks

| Risk | Mitigation |
|---|---|
| Every fully laid-out day reads «Overbooked · +1h over» | Open question 1 ruled C2 (overbooked above the window), T04 |
| Org, scheduling and web disagree on the end | Org owns the +60 (T02); scheduling reads `reserveMinutes` (T03); the day view reads `DayCell.workingHours` (T05) |
| Stored queues end at 17:00 next to new ones ending at 18:00, and pulls stop at stored day ends | Accepted (open question 2, ruled: no re-layout); the release notes say so (T07) |
| A record whose start + capacity ends after 23:00 gets less than a full reserve hour | Window cut at 24:00 (T03); the release counts such records (T07, open question 3, ruled) |
| Free time 17:00–18:00 on the timeline next to 0h in the free list | Kept (open question 5, ruled); release notes explain the reserve hour |
