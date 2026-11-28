# Epic — schedule-effort-allocations

> **Brief (decisions + ACs):** [BRIEF.md](../BRIEF.md) · **Supersedes parts of:** [resource-scheduling](../../resource-scheduling/PRD.md), [schedule-daily-view](../../schedule-daily-view/PRD.md) (BRIEF §5)
> Size **L** · surfaces `[backend-service, web-frontend]` → layers domain · migration · ports · app · ui · tests · docs.

## Goal

The schedule shows each person's load and keeps a history of who worked, works and will work on what. Planners book **start + estimate**. The allocation lays out over the person's working hours, and a person's work forms a queue that ripples on every change. The past can be corrected, with confirmation. Every view has drag (move) and right-edge resize (estimate) at its own step, and shows each person's projects on separate rows.

## Scope

- **In:** `modules/scheduling` (domain, application, http, infrastructure), the org/projects hook ports (`modules/org`, `modules/projects`, host wiring), `@arv/contracts/scheduling`, `apps/web/app/features/scheduling` and the org dialogs, one drizzle migration, e2e specs, a release runbook.
- **Out:** reassignment by drag (onto another person or project), a left-edge resize, part-day leave, tasks and Jira sync (only an optional title now, D-18), conversion of existing allocations (D-19).

**Build order:** S1 backend core (T01 → T03 → T04 → T05 → T06/T08, contracts in parallel) → S2 UI (T13 can start at once) → S3 verify and release.

## Task map

Same DAG as [tasks.json](./tasks.json). Parallel starts: **T01 · T13**. After T01: **T02 · T03 · T07**.

```mermaid
flowchart LR
  subgraph S1["S1 - Backend core"]
    T01["T01 docs: ADR: model + queue"]
    T02["T02 docs: ADR: gestures"]
    T03["T03 domain: layout"]
    T04["T04 domain: reflow"]
    T05["T05 domain: aggregate"]
    T06["T06 migration: migration"]
    T07["T07 ports: contracts"]
    T08["T08 app: saves + lock"]
    T09["T09 app: event hooks"]
    T10["T10 ports: outcome table"]
    T11["T11 app: import"]
    T12["T12 ports: reads: project rows"]
  end
  subgraph S2["S2 - UI"]
    T13["T13 ui: drop bug"]
    T14["T14 ui: dialog"]
    T15["T15 ui: gesture layer"]
    T16["T16 ui: weeks board"]
    T17["T17 ui: day view"]
    T18["T18 ui: timeline"]
    T19["T19 ui: projects view"]
    T20["T20 ui: own schedule"]
    T21["T21 ui: history + notices"]
  end
  subgraph S3["S3 - Verify and release"]
    T22["T22 tests: e2e"]
    T23["T23 docs: runbook + docs"]
  end
  T01 --> T02
  T01 --> T03
  T03 --> T04
  T04 --> T05
  T05 --> T06
  T01 --> T07
  T05 --> T08
  T06 --> T08
  T07 --> T08
  T08 --> T09
  T08 --> T10
  T02 --> T10
  T08 --> T11
  T06 --> T12
  T07 --> T12
  T07 --> T14
  T08 --> T14
  T10 --> T15
  T13 --> T15
  T02 --> T15
  T12 --> T16
  T15 --> T16
  T12 --> T17
  T15 --> T17
  T12 --> T18
  T15 --> T18
  T14 --> T18
  T16 --> T19
  T17 --> T19
  T12 --> T20
  T09 --> T21
  T12 --> T21
  T14 --> T22
  T16 --> T22
  T17 --> T22
  T18 --> T22
  T19 --> T22
  T20 --> T22
  T21 --> T22
  T06 --> T23
  T09 --> T23
  T12 --> T23
```

## Tasks

See [tracker.md](./tracker.md) for status and estimates. Machine contract: [tasks.json](./tasks.json).

| # | Task | Layer | Blocked by | DoD (short) |
|---|---|---|---|---|
| [T01](./t01-adr-effort-allocation-and-queue.md) | Record the effort-allocation model as ADRs: start + estimate laid out over working hours, per-person queue with ripple and split | docs | — | Both ADRs are Accepted, name the rejected alternatives from the interview (recompute on read, overlap with warning, compact queue, shift-by-delta), the superseded ADRs carry a «Superseded by» line, and CONTEXT.md defines the six terms. |
| [T02](./t02-adr-gestures-on-every-view.md) | Revise the gesture ADRs: one gesture layer for all views, step by view scale, outcome table with ripple, right-edge resize = estimate | docs | T01 | ADR-0003 is Accepted with the step per view, the outcome-table shape (sketch) and its size bound per scale (≤ ~200 steps per gesture), and the two older ADRs point to it. |
| [T03](./t03-work-calendar-and-layout-domain.md) | Lay out an estimate over a person's working time: work calendar (hours, non-working days, holidays, leave, employment) and layout/estimateUntil in scheduling/domain | domain | T01 | Rule-table tests pass: AC-01 (Mon 10:00 + 20 h over 09–17 → 7/8/5 h, end Wed 14:00), AC-02 rows skipping weekend, holiday, leave day, non-working weekday and a part-timer's 6 h 24 min day, estimateUntil being the inverse of layout, and snap for day/hour/15-min; lint + typecheck clean. |
| [T04](./t04-queue-reflow-domain.md) | Reflow a person's queue in scheduling/domain: insert with split, move, resize, remove, chain push/pull with gaps, reflow from a floor instant | domain | T03 | Rule-table tests pass for AC-03 (split A1 → X → A2, estimates preserved), AC-04 (chain pushed, gap absorbed, allocation after a large gap unchanged), AC-05 (chain pulled back up to a gap), AC-07 (holiday added: reflow only after the floor, the past part fixed), AC-08 (overflow past employment end flagged, not dropped) and AC-10 (resizeEnd changes estimate and pushes the chain); a property test shows no two work allocations ever overlap after any operation. |
| [T05](./t05-allocation-aggregate-on-estimates.md) | Rewrite the Allocation aggregate on start + estimate + title: create/change/remove through reflow, drop the past freeze, flag past changes, keep leave as dates | domain | T04 | Unit tests show create/change/remove returning the reflowed queue with history kinds, a change starting last month allowed and flagged touchesPast, title ≤ 200 chars validated, a leave booking unchanged in shape, and no reference to changeFromToday/starts_before_today remains; lint + typecheck clean. |
| [T06](./t06-migration-allocation-estimates.md) | Migrate scheduling storage to start + estimate + title with segments as the stored layout; guard and drop test work allocations | migration | T05 | The generated migration (with the guard prepended) applies on arv_test, `pnpm db:generate` reports no changes and `pnpm db:status` is clean, the repository round-trips start/estimate/title and multi-day layouts, the snapshot decoder reads old leave snapshots and new ones, and `pnpm test:integration` passes. |
| [T07](./t07-contracts-estimates-and-shifts.md) | Reshape @arv/contracts/scheduling: terms by start + estimate + title, save result with shifted allocations, past-change confirmation, project rows in reads | ports | T01 | Contract schema tests decode the openapi examples for the new terms, change, save result, PastChangeNeedsConfirmation, person rows with project rows and the gesture outcome; `pnpm typecheck` shows every consumer that must change (expected to fail until T08/T12/T14 land — do it on the feature branch). |
| [T08](./t08-save-use-cases-with-reflow.md) | Run create/change/remove and leave through the per-person reflow in one unit of work, with a per-employee lock and the past confirmation | app | T05, T06, T07 | Integration tests show AC-03 split, AC-04/AC-05 chain moves persisted with `shifted` history, AC-06 409 confirmation listing the past neighbours then saved with confirmPast, AC-17 two concurrent saves for one person serialized with no lost update and a stale version refused with current values, leave booked over work reflowing it, and no overbooking prompt on any work save (AC-18). |
| [T09](./t09-event-reflow-hooks.md) | Reflow on events: holidays and employee terms through a host-wired org hook, project close and employment end trimming estimates, needs-attention overflow | app | T08 | Integration tests through the real composition root show a holiday added next Tuesday reflowing every affected person from that day with past parts unchanged, a working-day start change reflowing from today, closing a project trimming estimates at the close date, an employment end trimming, and a reflow overflowing a close date marked needs attention; `pnpm check:modules` passes. |
| [T10](./t10-gesture-outcomes-with-ripple.md) | Serve the gesture outcome table with ripple per view scale: GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter | ports | T08, T02 | Integration tests return tables for the three scales (week: working days, day: hours, quarter: 15 min) with shifted neighbours on a fixture of A → B → gap → C, touchesPast set for steps before today, 403/404 for viewers/unknown ids, and the table for a 4-week window computed in ≤ 150 ms locally. |
| [T11](./t11-import-start-and-estimate.md) | Accept start date, start time, estimate and optional title per import row; refuse range and interval rows | app | T08 | Preview and commit tests accept start/estimate/title rows, show the laid-out end per row, refuse range and interval rows with an explanation, and the integration test reads the stored layout. |
| [T12](./t12-reads-with-project-rows.md) | Serve board, day view, timeline and own schedule as person → project rows with allocation bars (start, end, estimate, title, needs attention) | ports | T06, T07 | Integration tests show a person with two projects on different days returned as two project rows (AC-14) on weeks, week and day, the own schedule with the same rows (AC-15), titles on bars (AC-16), overflow marked needs attention (AC-08), and the redaction matrix passing for every new field (AC-21). |
| [T13](./t13-investigate-drop-bug.md) | Reproduce and root-cause the «drag up to make the drop apply» bug on the current gesture island; add a failing e2e | ui | — | A horizontal-only drag e2e fails on main before the fix (or a written proof it can't be reproduced, with the trace), the root cause is written down with the file:line, and if fixed in place the e2e passes. |
| [T14](./t14-allocation-dialog-estimates.md) | Rework the allocation dialog: start date + time, estimate in hours, optional title, computed end, past-change confirmation listing what moves | ui | T07, T08 | Component tests show the AC-01 entry saving with the end «Wed 14:00» shown, title validation, no interval/rate/overbooking UI for work, the past confirmation listing affected allocations then saving with confirmPast, and cancel leaving nothing changed. |
| [T15](./t15-shared-gesture-layer.md) | Build the shared gesture layer: time scale per view, move and right-edge resize, live ripple preview from the outcome table, drop, past confirm, keyboard | ui | T10, T13, T02 | Component tests on a stub scale show the table fetched once per gesture, each step updating the bar and shifted neighbours, right-edge resize changing the estimate, no left-edge handle, a horizontal drag + release saving at the pointer's step (AC-11), the past confirmation, revert on conflict (AC-17), and the keyboard path with Escape (AC-19); no island at 390 px. |
| [T16](./t16-weeks-board-project-rows-and-dnd.md) | Rebuild the weeks board as person summary + project rows + leave row with bars across weeks, and wire drag/resize at a working-day step | ui | T12, T15 | Component tests render a person with two projects as two project rows plus a leave row (AC-14), a bar spanning Wed–Tue of the next week, drag moving by working days and resize changing the estimate through the layer (AC-09/AC-10), overflow marked (AC-08), and redacted leave for an unentitled viewer (AC-21). |
| [T17](./t17-day-view-project-rows-dnd-create.md) | Day view (week): replace lane packing with project rows, drag/resize at an hour step, select days to create with start + estimate | ui | T12, T15 | Component tests show two projects on different days in two rows (AC-14), a bar ending at 14:00 drawn to that hour, drag by hour and resize changing the estimate (AC-09/AC-10), and selecting Tue–Thu opening the dialog with start Tue 09:00 and estimate 24 h for an 8 h day (AC-13). |
| [T18](./t18-timeline-project-rows-dnd-create.md) | Timeline (day): project rows, drag/resize at 15 minutes, and select a time range to create an allocation | ui | T12, T15, T14 | Component tests show project rows (AC-14), a block moved by 15 minutes and resized changing the estimate (AC-09/AC-10), and selecting 13:00–16:30 opening the dialog with start 13:00 and estimate 3.5 h (AC-12); view-only users get no selection. |
| [T19](./t19-projects-view-dnd.md) | Projects view: same bars and gestures on the board grouped by project (weeks and week zoom) | ui | T16, T17 | Component tests show drag and resize on the project grouping in weeks and week zoom saving through the same action, and the «away» group redacted for unentitled viewers (AC-21). |
| [T20](./t20-own-schedule-project-rows.md) | Own schedule (week and day): project rows and titles, read-only | ui | T12 | Component tests show project rows with titles and no edit affordance (AC-15, AC-16), and the 390 px vertical list keeping project grouping. |
| [T21](./t21-history-and-reflow-notices.md) | Show the new history kinds and estimates, and replace overbooking warnings in employee-record and holiday dialogs with «what will move» | ui | T09, T12 | Component tests show each new kind with its sentence and before/after spans, and the org dialogs showing the reflow preview from the action instead of overbooked weeks. |
| [T22](./t22-e2e-effort-allocations.md) | E2E for the new model on every view, keyboard and axe; retire the obsolete overbooking/overlap specs; keep the 300 ms preview perf test | tests | T14, T16, T17, T18, T19, T20, T21 | `pnpm test:e2e` passes the new spec with expectNoAxeViolations on each view, the perf spec asserts ≤ 300 ms per step on a 100-person × 4-week board, and no spec asserts an overbooking or time-overlap confirmation for work. |
| [T23](./t23-release-runbook-and-doc-folding.md) | Write the release runbook (guard, drop test allocations, migrate, re-seed with estimates) and fold the delta into base docs | docs | T06, T09, T12 | The runbook lists steps 0–5 with SQL, the count check returns 0 mismatches on a seeded arv_test, the base openapi matches @arv/contracts, and every superseded AC in both PRDs carries a pointer to this BRIEF. |

## AC coverage

| AC | Tasks |
|---|---|
| AC-01 | T01, T03, T05, T06, T07, T08, T14, T22, T23 |
| AC-02 | T01, T03 |
| AC-03 | T01, T04, T08, T22 |
| AC-04 | T01, T04, T08, T22 |
| AC-05 | T01, T04, T08, T22 |
| AC-06 | T05, T07, T08, T10, T14, T15, T22 |
| AC-07 | T01, T04, T09, T21, T22 |
| AC-08 | T01, T04, T09, T10, T12, T16, T21 |
| AC-09 | T02, T07, T10, T15, T16, T17, T18, T19, T22 |
| AC-10 | T02, T04, T10, T15, T16, T17, T18, T19, T22 |
| AC-11 | T02, T13, T15, T22 |
| AC-12 | T18, T22 |
| AC-13 | T17, T22 |
| AC-14 | T07, T12, T16, T17, T18, T22 |
| AC-15 | T12, T20 |
| AC-16 | T05, T06, T07, T12, T14, T20, T21 |
| AC-17 | T08, T15 |
| AC-18 | T07, T08, T14 |
| AC-19 | T02, T15, T22 |
| AC-20 | T05, T08 |
| AC-21 | T12, T16, T19 |
| AC-22 | T11 |

## Risks / hard rules

- **Write side is the real change.** The owner expected mostly frontend work. The reads are reusable (stored layout in `allocation_segments`), but the aggregate, the reflow and the event hooks are new backend logic (BRIEF §2 «Scope verdict»). T04 is the riskiest task, and its property test (no overlaps after any operation) is the safety net.
- **Event fan-out:** a holiday reflows up to ~100 people in one transaction (T09). Measure it, and batch writes.
- **Concurrency:** ripple writes several allocations per save. Use a per-employee lock plus the version on the edited allocation (T08, AC-17).
- **Module boundaries:** no new module edge. org/projects reach scheduling only through host-wired ports (resource-scheduling ADR-0007). Update ARCHITECTURE.md in T09.
- **Migrations are drizzle-generated.** T06 uses `pnpm db:generate` plus a prepended guard, never hand-written SQL files.
- **Non-additive contract change** is allowed only because there is no production data (D-19). api and web ship together (T23).
- **No new package:** gestures stay on native Pointer Events (T02).
- **Redaction (QG-2):** every changed read (T10, T12) extends the response-body redaction matrix in the same PR.
