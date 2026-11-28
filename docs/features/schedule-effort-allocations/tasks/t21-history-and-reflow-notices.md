---
id: T21
title: "Show the new history kinds and estimates, and replace overbooking warnings in employee-record and holiday dialogs with «what will move»"
layer: "ui"
deps: ["T09", "T12"]
acs: ["AC-07", "AC-16", "AC-08"]
files_hint: ["apps/web/app/features/scheduling/components/history-panel.tsx", "apps/web/app/features/scheduling/history.ts", "apps/web/app/features/scheduling/components/history-panel.test.tsx", "apps/web/app/features/org/"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "todo"
---

# T21 — Show the new history kinds and estimates, and replace overbooking warnings in employee-record and holiday dialogs with «what will move»

> UI · layer `ui` · estimate M · blocked by T09, T12 · ACs AC-07, AC-16, AC-08

## Why

BRIEF defaults «History», D-07, D-16.

## What

`history-panel.tsx`: start, estimate, title, end per entry; kinds `split`, `shifted` («moved by a change to …»), `reflowed` («moved by a holiday / leave / working hours change»), `trimmed`. org employee-record and holiday dialogs: replace the overbooked-weeks table with the reflow preview («N allocations of M people will move»).

Files: `apps/web/app/features/scheduling/components/history-panel.tsx`, `apps/web/app/features/scheduling/history.ts`, `apps/web/app/features/scheduling/components/history-panel.test.tsx`, `apps/web/app/features/org/`

## Definition of Done

- [ ] Component tests show each new kind with its sentence and before/after spans, and the org dialogs showing the reflow preview from the action instead of overbooked weeks.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

—
