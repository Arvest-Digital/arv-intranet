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

- [x] Component tests show each new kind with its sentence and before/after spans, and the org dialogs showing the reflow preview from the action instead of overbooked weeks.
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

### As implemented (T21)

**History spans (contract change, additive to the entry).** The stored snapshots already hold start, estimate, title and layout, but the wire entry only carried per-day segments. `AllocationHistoryEntry` gains `beforeSpan` / `afterSpan: HistorySpan | null` (`{ startsAt, endsAt, estimateMinutes, title }`, `@arv/contracts/scheduling`; null for leave, `created`/`imported` before and `removed` after). `getAllocationHistory` builds them from the stored terms; past an employment end the viewer may not see, the end and estimate stop at it like the board bar (AC-22). Delta in `contracts/openapi.yaml` (`listAllocationHistory`, `ChangeKind`, `HistorySpan`, `AllocationHistoryEntry`).

**Panel.** A work entry shows a Start / End / Estimate / Title table before → after (changed values in full weight, old ones struck through, «Was» for screen readers); leave keeps its day segments. Badges: `Split`, `Moved` (shifted), `Reflowed`, `Trimmed`. Sentences: split «Split by an allocation {first name} placed inside it»; shifted «Moved by {name}'s change to another allocation»; reflowed «Moved by a holiday, leave or working hours change by {name}»; trimmed «Trimmed at {project}'s close or the employment end, set by {name}». History rows store no cause, so the sentences can't name which allocation or event — see open points.

**Org dialogs.** `CapacityImpact` is now `{ reflow: ReflowPreview }` (non-additive: `overbookedWeeks`, `ResourceWeekOver`, `ResourceWeekDayOver`, `ResourceWeekDayLost`, `DayLossReason` removed from `@arv/contracts/org`; the api stopped sending the empty list). The holiday and employee-record confirmations show «N allocations of M people will move» with how it moves (estimates kept, from the holiday / from today on, past untouched; plus a trim line when the save sets or brings forward an employment end), buttons «Add and move» / «Save and move». `CapacityImpactTable` and the overbooked-week helpers are deleted. The working-day start hint now reads «Work from today on moves to the new hours.» (e2e `timeline.spec.ts` follows), and the saved notice for an employment end says work after it is trimmed.

**Open points.** (1) «moved by a change to …» can't name the other allocation and «reflowed» can't name the event: that needs a cause on the history row (a migration) — owner's call. (2) A part created by a split (`created` with `splitOf`) shows as plain «Created»: `splitOf` isn't on the wire.
