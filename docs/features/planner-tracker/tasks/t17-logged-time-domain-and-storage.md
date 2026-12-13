---
id: T17
title: "Logged time: domain rules, `time_entries` table, repository, use cases and routes (D-09)"
layer: "domain"
deps: []
acs: ["AC-20", "AC-21", "AC-22", "AC-24"]
owner: "TBD lead"
estimate: "L"
stage: "S5"
status: "review"
---

# T17 — Logged time, backend (D-09)

- Domain `time-entry.ts`: `spanRules`, `startTimer`, `stopAt`, `summaryOf`; errors `TimeEntryRulesBroken`, `TimeEntryNotFound`, `TimeEntryVersionConflict`, `TimeOnLeave`, `AllocationHasLoggedTime`.
- Table `scheduling.time_entries` (migration `0014_scheduling_time_entries`), port `TimeEntryRepository`, drizzle adapter.
- Use cases `time-entries.ts` under the person's lock: list, log a span, log until now, start / stop a timer, change, remove. The writers are the plan's.
- The queue: a join moves logged time to the kept part; removal of work with logged time is refused.
- Reads: bars carry `loggedMinutes` and `timerStartedAt` (`withLoggedTime`).
- Routes and contract 0.15.0.
