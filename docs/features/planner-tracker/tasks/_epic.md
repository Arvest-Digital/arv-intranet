# Epic — planner-tracker, stage 1

> **Brief (decisions + ACs):** [BRIEF.md](../BRIEF.md) · **Supersedes:** schedule-effort-allocations D-22 / AC-25, the day rule of D-20, overtime D-08 (BRIEF §6)
> Stage 1 of 5 (BRIEF §5) · surfaces `[backend-service, web-frontend]` → layers domain · ports · app · ui · tests · docs. No migration.

## Goal

A booking that runs past midnight or onto later days is **one allocation drawn per day** (D-01). Parts of a split join when they touch, across days and midnight (D-02). Any piece grabs the whole booking, and a day is detached only on purpose (D-03). During a gesture, the grid shows where everything would go (AC-09).

## Scope

- **In:** `modules/scheduling` (domain reflow, gesture outcomes, the change command, http presenter), `@arv/contracts/scheduling` (an additive gesture kind and change field for detach, `dayPart` deprecated), `apps/web/app/features/scheduling` (gesture layer, grids, popover), e2e specs, docs.
- **Out:** anchors and «follows» (stage 2), the default mode by estimate and the one-scale day (stage 3), «now» and tracking (stages 4–5).

## Task map

```mermaid
flowchart LR
  T01["T01 domain: one booking + join on contact"]
  T02["T02 domain/app/ports: detach a day"]
  T03["T03 ui: detach gesture + popover"]
  T04["T04 ui: grid preview outlines"]
  T05["T05 tests/docs: e2e, glossary, rules"]
  T01 --> T02 --> T03 --> T05
  T01 --> T04 --> T05
```

Build order: T01 first (it changes every save), then T02 and T04 in parallel, then T03, then T05.

## Stage 3 (D-06, D-07)

[T09](./t09-mode-by-estimate.md) → [T10](./t10-drop-outside-window.md) → [T12](./t12-form-and-gesture-ui.md) → [T13](./t13-e2e-and-docs.md), with [T11](./t11-one-day-scale.md) in parallel. AC-13–AC-16 in the [BRIEF](../BRIEF.md).

## Stage 4 (D-08)

[T14](./t14-now-from-the-api.md) → [T15](./t15-now-line-and-actions.md) → [T16](./t16-now-e2e-and-docs.md). AC-17–AC-19 in the [BRIEF](../BRIEF.md).

## Stage 5 (D-09)

[T17](./t17-logged-time-domain-and-storage.md) → [T18](./t18-logged-time-ui.md) → [T19](./t19-logged-time-e2e-and-docs.md). AC-20–AC-24 in the [BRIEF](../BRIEF.md).
