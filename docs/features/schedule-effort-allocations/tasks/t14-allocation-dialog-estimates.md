---
id: T14
title: "Rework the allocation dialog: start date + time, estimate in hours, optional title, computed end, past-change confirmation listing what moves"
layer: "ui"
deps: ["T07", "T08"]
acs: ["AC-01", "AC-06", "AC-16", "AC-18"]
files_hint: ["apps/web/app/features/scheduling/components/allocation-dialog.tsx", "apps/web/app/features/scheduling/components/allocation-dialog.test.tsx", "apps/web/app/features/scheduling/allocation.ts", "apps/web/app/features/scheduling/allocation-action.server.ts", "apps/web/app/features/scheduling/components/overbooking-tables.tsx"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T14 — Rework the allocation dialog: start date + time, estimate in hours, optional title, computed end, past-change confirmation listing what moves

> UI · layer `ui` · estimate M · blocked by T07, T08 · ACs AC-01, AC-06, AC-16, AC-18

## Why

BRIEF D-01, D-09, D-16, D-18. The dialog is the fallback for every gesture and the only place for exact values.

## What

Fields: project, start date, start time (15-min), estimate (0.25 h step), title (≤ 200). Shows the computed end and the shifted allocations after the action answers (no client-side layout). Remove the daily interval fields and the overbooking/time-overlap tables for work. On `PastChangeNeedsConfirmation`, show the list of affected allocations (person, project, old → new span) and resend with `confirmPast`. Leave dialog unchanged.

Files: `apps/web/app/features/scheduling/components/allocation-dialog.tsx`, `apps/web/app/features/scheduling/components/allocation-dialog.test.tsx`, `apps/web/app/features/scheduling/allocation.ts`, `apps/web/app/features/scheduling/allocation-action.server.ts`, `apps/web/app/features/scheduling/components/overbooking-tables.tsx`

## Definition of Done

- [ ] Component tests show the AC-01 entry saving with the end «Wed 14:00» shown, title validation, no interval/rate/overbooking UI for work, the past confirmation listing affected allocations then saving with confirmPast, and cancel leaving nothing changed.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Keep the dialog's existing a11y (labels, error summary).
