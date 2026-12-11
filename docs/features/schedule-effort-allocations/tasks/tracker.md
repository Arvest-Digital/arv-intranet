# Tracker — schedule-effort-allocations

> Status of every task in the epic. `implement-tasks` updates `done` as it commits each task.
> States: `todo` · `in_progress` · `blocked` · `review` · `done`. Sizing: S = 2 h, M = half a day, L = one day.

| # | Task | Stage | Layer | Owner | Estimate | Blocked by | Status |
|---|---|---|---|---|---|---|---|
| [T01](./t01-adr-effort-allocation-and-queue.md) | Record the effort-allocation model as ADRs: start + estimate laid out over working hours, per-person queue with ripple and split | S1 | docs | TBD lead | S | — | done |
| [T02](./t02-adr-gestures-on-every-view.md) | Revise the gesture ADRs: one gesture layer for all views, step by view scale, outcome table with ripple, right-edge resize = estimate | S1 | docs | TBD lead | S | T01 | done |
| [T03](./t03-work-calendar-and-layout-domain.md) | Lay out an estimate over a person's working time: work calendar (hours, non-working days, holidays, leave, employment) and layout/estimateUntil in scheduling/domain | S1 | domain | TBD lead | M | T01 | done |
| [T04](./t04-queue-reflow-domain.md) | Reflow a person's queue in scheduling/domain: insert with split, move, resize, remove, chain push/pull with gaps, reflow from a floor instant | S1 | domain | TBD lead | L | T03 | done |
| [T05](./t05-allocation-aggregate-on-estimates.md) | Rewrite the Allocation aggregate on start + estimate + title: create/change/remove through reflow, drop the past freeze, flag past changes, keep leave as dates | S1 | domain | TBD lead | M | T04 | done |
| [T06](./t06-migration-allocation-estimates.md) | Migrate scheduling storage to start + estimate + title with segments as the stored layout; guard and drop test work allocations | S1 | migration | TBD lead | L | T05 | done |
| [T07](./t07-contracts-estimates-and-shifts.md) | Reshape @arv/contracts/scheduling: terms by start + estimate + title, save result with shifted allocations, past-change confirmation, project rows in reads | S1 | ports | TBD lead | M | T01 | done |
| [T08](./t08-save-use-cases-with-reflow.md) | Run create/change/remove and leave through the per-person reflow in one unit of work, with a per-employee lock and the past confirmation | S1 | app | TBD lead | L | T05, T06, T07 | done |
| [T09](./t09-event-reflow-hooks.md) | Reflow on events: holidays and employee terms through a host-wired org hook, project close and employment end trimming estimates, needs-attention overflow | S1 | app | TBD lead | L | T08 | done |
| [T10](./t10-gesture-outcomes-with-ripple.md) | Serve the gesture outcome table with ripple per view scale: GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter | S1 | ports | TBD lead | M | T08, T02 | done |
| [T11](./t11-import-start-and-estimate.md) | Accept start date, start time, estimate and optional title per import row; refuse range and interval rows | S1 | app | TBD lead | S | T08 | done |
| [T12](./t12-reads-with-project-rows.md) | Serve board, day view, timeline and own schedule as person → project rows with allocation bars (start, end, estimate, title, needs attention) | S1 | ports | TBD lead | M | T06, T07 | done |
| [T13](./t13-investigate-drop-bug.md) | Reproduce and root-cause the «drag up to make the drop apply» bug on the current gesture island; add a failing e2e | S2 | ui | TBD lead | S | — | done |
| [T14](./t14-allocation-dialog-estimates.md) | Rework the allocation dialog: start date + time, estimate in hours, optional title, computed end, past-change confirmation listing what moves | S2 | ui | TBD lead | M | T07, T08 | done |
| [T15](./t15-shared-gesture-layer.md) | Build the shared gesture layer: time scale per view, move and right-edge resize, live ripple preview from the outcome table, drop, past confirm, keyboard | S2 | ui | TBD lead | L | T10, T13, T02 | done |
| [T16](./t16-weeks-board-project-rows-and-dnd.md) | Rebuild the weeks board as person summary + project rows + leave row with bars across weeks, and wire drag/resize at a working-day step | S2 | ui | TBD lead | L | T12, T15 | done |
| [T17](./t17-day-view-project-rows-dnd-create.md) | Day view (week): replace lane packing with project rows, drag/resize at an hour step, select days to create with start + estimate | S2 | ui | TBD lead | M | T12, T15 | done |
| [T18](./t18-timeline-project-rows-dnd-create.md) | Timeline (day): project rows, drag/resize at 15 minutes, and select a time range to create an allocation | S2 | ui | TBD lead | M | T12, T15, T14 | done |
| [T19](./t19-projects-view-dnd.md) | Projects view: same bars and gestures on the board grouped by project (weeks and week zoom) | S2 | ui | TBD lead | M | T16, T17 | done |
| [T20](./t20-own-schedule-project-rows.md) | Own schedule (week and day): project rows and titles, read-only | S2 | ui | TBD lead | S | T12 | done |
| [T21](./t21-history-and-reflow-notices.md) | Show the new history kinds and estimates, and replace overbooking warnings in employee-record and holiday dialogs with «what will move» | S2 | ui | TBD lead | M | T09, T12 | done |
| [T22](./t22-e2e-effort-allocations.md) | E2E for the new model on every view, keyboard and axe; retire the obsolete overbooking/overlap specs; keep the 300 ms preview perf test | S3 | tests | TBD lead | L | T14, T16, T17, T18, T19, T20, T21 | done |
| [T23](./t23-release-runbook-and-doc-folding.md) | Write the release runbook (guard, drop test allocations, migrate, re-seed with estimates) and fold the delta into base docs | S3 | docs | TBD lead | S | T06, T09, T12 | done |
| [T24](./t24-release-copy-and-small-fixes.md) | Release fixes, copy and small UI: drop «view only» for the past, show Edit on ended allocations, honest working-day hint, slimmer 1-week summary, housekeeping | S4 | ui | TBD lead | M | T22 | done |
| [T25](./t25-timeline-preview-leave-drag-viewer-history.md) | Timeline: fix the drag preview offset for a bar continuing from an earlier day, drag leave by whole days, History for viewers | S4 | ui | TBD lead | L | T22 | done |
| [T26](./t26-day-view-popover-and-drag-before-window.md) | Day view: a click on a bar opens the details popover like the weeks board; pointer drag reaches days before the window's first day | S4 | ui | TBD lead | M | T22 | done |
| [T27](./t27-computed-end-before-save.md) | Show the computed end in the allocation form before saving: a layout preview endpoint in scheduling and the dialog asking it as the fields change | S4 | ports | TBD lead | M | T22 | done |
| [T28](./t28-visual-check-and-full-test-run.md) | Before the PR: visual check of the day view, timeline and projects view in both themes at 1280 and 1920 px, then integration and e2e on the merged branch | S4 | tests | TBD lead | S | T24, T25, T26, T27 | done |
| [T29](./t29-remove-ended-past-start-legend.md) | After the rulings of 2026-12-04: Remove on ended allocations, a past start from a selection, no stale day-view legend items | S4 | ui | TBD lead | S | T28 | done |
| [T30](./t30-join-split-parts.md) | Join split parts back when they become neighbours in the chain again (D-20, AC-23; finding S-6) | S4 | domain | TBD lead | L | T29 | review |
| [T31](./t31-remove-split-as-whole.md) | Remove a split allocation as a whole: «All N parts» in the Remove dialog, with the past-change confirmation (D-21, AC-24; finding S-8) | S4 | app | TBD lead | M | T30 | review |
| [T32](./t32-one-allocation-per-day.md) | One allocation per day: cut what runs past a day into split parts (D-22, AC-25; overtime D-08) | S4 | domain | TBD lead | L | T31 | in-progress |

**Total:** 29 tasks, ~17 person-days (S1 backend core: ~7.25 · S2 UI: ~5 · S3 verify and release: ~1.25 · S4 release fixes from the owner rulings: ~3.5).

**Gates outside the DAG:**
- **T13** can start today on the current code. Its root cause feeds T02/T15.
- **Release** follows the T23 runbook. The guard stops it if any non-test work allocation exists (BRIEF D-19).

**Changes outside the tasks:**
- 2026-11-29 — Owner rulings: the T10 step rules are accepted into ADR-0003 (`09cba74`), and leave changes that touch days before today are confirmed like work (`80e7abc`: api for leave book/change/remove, leave dialog). Leave drags still show the legacy empty confirm until T15 (see T15 Notes).
- 2026-11-29 — T15, T21 and T23 merged. The base openapi now matches T21: `CapacityImpact` carries only `reflow` (`ResourceWeekOver` and its day shapes removed), and the history entry has `beforeSpan` / `afterSpan`. The 8 e2e failures in `day-view`, `board` and `timeline` specs (old date-range seeds, overbooking/overlap confirms) predate these merges and fail the same way on `f47b72e`. They are left for T22.
- 2026-11-29 — Owner rulings on the T15/T21/T23 follow-ups:
  - A lost pointer capture drops at the last aimed position (ADR-0003).
  - The day view switches to the hour step in T17. Ended bars become draggable in T16–T18 (see their Notes).
  - The legacy overbooking and past-freeze contracts (`AllocationImpact`, `WeekOver`, `overbooking_confirmation_required`, `past_not_rewritable`) are removed now.
  - `splitOf` is exposed in history so a split part reads «Split off from …».
  - The extra superseded-AC pointers from T23 are accepted.
  - Backlog, after release: a cause column on history (migration), so the moved, reflowed and trimmed sentences can name the allocation or the event that caused them.
- 2026-12-02 — The 2026-11-29 line «Leave drags still show the legacy empty confirm until T15» is stale: T16 verified that a leave drag into the past opens the normal past-change confirmation (`PastChangeView`, see T16 «Leave confirm»).
- 2026-12-02 — T22 found and fixed two web bugs in their own commits: a mouse click on Edit / History / Remove in a draggable bar's details popover did nothing (the portal's press bubbled to the gesture layer), and the own weeks' scrolling region was not keyboard-reachable (axe `scrollable-region-focusable`). See T22 «As implemented».
- 2026-12-02 — All 23 tasks are done and merged. The open owner questions from T16–T22 and the steps before release are collected in [open-questions.md](./open-questions.md).
- 2026-12-03 — Owner rulings on open questions 1–13 and housekeeping: see the table in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03). Accepted as is: 7, 8, 9, 10. Everything else is fixed before release.
- 2026-12-04 — T24–T28 are done and merged: the owner rulings of 2026-12-03 are in, and the merged branch passes lint, typecheck, unit, integration (1140) and e2e (48). What is left for the owner is under «After the rulings» in [open-questions.md](./open-questions.md#after-the-rulings-2026-12-04).
- 2026-12-04 — Owner rulings on «After the rulings» 1–5: see [open-questions.md](./open-questions.md#owner-rulings-2026-12-04). Fix before release: 1 (Remove on ended), 4 (past start from a selection), 5 (drop two day-view legend items). Backlog: 2. Accepted: 3.
- 2026-12-04 — T29 done: rulings 1, 4 and 5 are in. On the way, the remove dialog's stale «ends yesterday» copy was corrected (the api removes whole). Lint, typecheck, unit and e2e (48) pass.
