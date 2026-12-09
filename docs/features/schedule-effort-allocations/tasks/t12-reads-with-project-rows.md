---
id: T12
title: "Serve board, day view, timeline and own schedule as person → project rows with allocation bars (start, end, estimate, title, needs attention)"
layer: "ports"
deps: ["T06", "T07"]
acs: ["AC-14", "AC-15", "AC-16", "AC-21", "AC-08"]
files_hint: ["modules/scheduling/src/application/board.ts", "modules/scheduling/src/application/day-view.ts", "modules/scheduling/src/application/timeline.ts", "modules/scheduling/src/application/my-schedule.ts", "modules/scheduling/src/http/presenter.ts", "modules/scheduling/src/http/day-view-presenter.ts", "apps/api/test/integration/scheduling/"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "done"
---

# T12 — Serve board, day view, timeline and own schedule as person → project rows with allocation bars (start, end, estimate, title, needs attention)

> Backend core · layer `ports` · estimate M · blocked by T06, T07 · ACs AC-14, AC-15, AC-16, AC-21, AC-08

## Why

BRIEF D-15, findings R-7/R-8. Reads mostly reuse the per-day figures over stored segments; what changes is the grouping and the bar identity.

## What

Board (weeks), day view (week), timeline (day) and my-schedule reads return per person: summary figures, `projects[]` with their bars (only projects with allocations in the window), `leave` row; bars span the allocation's laid-out time within the window. Board-by-project keeps its grouping with the same bar shape. Extend the redaction matrix (titles follow allocation visibility; leave rows redacted as today).

Files: `modules/scheduling/src/application/board.ts`, `modules/scheduling/src/application/day-view.ts`, `modules/scheduling/src/application/timeline.ts`, `modules/scheduling/src/application/my-schedule.ts`, `modules/scheduling/src/http/presenter.ts`, `modules/scheduling/src/http/day-view-presenter.ts`, `apps/api/test/integration/scheduling/`

## Definition of Done

- [x] Integration tests show a person with two projects on different days returned as two project rows (AC-14) on weeks, week and day, the own schedule with the same rows (AC-15), titles on bars (AC-16), overflow marked needs attention (AC-08), and the redaction matrix passing for every new field (AC-21).
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean
- [x] `pnpm test:integration` passes

## Notes

Day-view latency NFR (≤ 1500 ms p95, 100 people × 4 weeks) still applies; check the request log line.

### As implemented (T12)

**Wire.** The six reads answer person rows on their existing paths (requests, permissions and errors unchanged): `getBoard` → `BoardByPerson` (`rows: BoardPersonRow[]`), `getMySchedule` → `MyScheduleByPerson` (`employee, from, to, weeks, cells, projects, leave`), `getDayView` / `getMyDayView` → `DayViewByPerson` / `MyDayViewByPerson` (`DayViewPersonRow`), `getTimeline` / `getMyTimeline` → `TimelineByPerson` / `MyTimelineByPerson` (`TimelinePersonRow`). The Effect Schemas carry a `ByPerson` suffix while the old `Board`, `DayView`, … names are still taken; the openapi delta lists the six operations and names them with `x-effect-schema`.

**Needs attention per piece (AC-08).** `AllocationBar.pieces` items are now `BarPiece` = `LayoutPiece` + `needsAttention: boolean | null` (a piece dated after the employment end or after the project close date). `LayoutPiece` itself (detail, moves) is unchanged. The bar's own `needsAttention` is «some part of the whole span is past a limit». Both are `null` for a viewer who may not see needing-attention marks (unchanged AC-22 rule), including project-close overflow — the narrowest reading of «redaction unchanged»; flag to the owner if plain viewers should see project-close marks.

**Rows.** Project rows by project name (then id), bars by start; only bars with a piece in the window; leave by first day. `startsAt`/`endsAt`/`estimateMinutes` are the whole span (the window read now returns each start + estimate allocation's whole layout, `AllocationInWindow.work`); `pieces` and `minutesPerWeek` cover the window. For a viewer who may not see the employment end, span, estimate and pieces stop at it (`estimateMinutes` = the laid-out minutes up to the end). The timeline row drops `blocks` and `overlaps`; `freeTime` is the working hours minus the day's work pieces and leave. `DayCell.timeOverlap` is still computed (only date range rows can still overlap).

**Date range rows (until T08–T11 move their writers).** Work rows with no estimate are shown by their segments in the window: a piece per working day, `startsAt`/`endsAt` from the first/last segment in the window, `title: null`, `estimateMinutes` = the window pieces' sum. Goes away with the old writers.

**For the UI tasks (T16–T20).** The web still draws the flat lists of schedule-daily-view: `apps/web/app/features/scheduling/person-rows.ts` maps the new answers back onto the old `Board`/`DayView`/`Timeline`/`MySchedule`/`MyDayView`/`MyTimeline` types inside the gateway decoders (`scheduling.server.ts`); work pieces become one-day segments (back-to-back days at the same minutes joined), leave its whole-day range, timeline blocks are rebuilt from pieces. Each UI task switches its view to `projects` / `leave` and drops its part of the bridge; delete `person-rows.ts`, the `*Answer` helpers in `test-data.ts`, and the old read schemas in `@arv/contracts/scheduling` (`Board`, `BoardRow`, `BoardAllocation`, `MySchedule`, `DayView`, `DayViewRow`, `MyDayView`, `Timeline`, `TimelineRow`, `TimelineBlock`, `MyTimeline`; `TimeOverlap` stays while `AllocationImpact` uses it) once the last view moved, then rename the `…ByPerson` schemas. Draw each piece's `needsAttention` as the overflow part of a bar; `title` is on the bar.

**Latency.** No new index: the window read adds a `allocation_id IN (SELECT DISTINCT allocation_id … window overlap)` subquery, served by `idx_allocation_segments_ends_on_starts_on` and `idx_allocation_segments_allocation_id`. Not measured at 100 people × 4 weeks; check the day-view request log line on staging.
