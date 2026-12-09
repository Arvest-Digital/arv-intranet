---
id: T05
title: "Rewrite the Allocation aggregate on start + estimate + title: create/change/remove through reflow, drop the past freeze, flag past changes, keep leave as dates"
layer: "domain"
deps: ["T04"]
acs: ["AC-01", "AC-06", "AC-16", "AC-20"]
files_hint: ["modules/scheduling/src/domain/allocation.ts", "modules/scheduling/src/domain/allocation.test.ts", "modules/scheduling/src/domain/errors.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "done"
---

# T05 — Rewrite the Allocation aggregate on start + estimate + title: create/change/remove through reflow, drop the past freeze, flag past changes, keep leave as dates

> Backend core · layer `domain` · estimate M · blocked by T04 · ACs AC-01, AC-06, AC-16, AC-20

## Why

BRIEF D-01, D-09, D-11, D-18, finding R-2. The current aggregate (`changeFromToday`, `starts_before_today`, effective-dated segments) encodes the rules the owner overturned.

## What

`Allocation` gains `startsOn`, `startsAtMinute`, `estimateMinutes`, `title` (null for leave); segments become the derived layout. Commands call `reflow` and return all affected allocations with history entries (`created`, `changed`, `split`, `shifted`, `reflowed`, `trimmed`, `removed`). Remove `changeFromToday`, `starts_before_today`, `ends_before_today`; a result that touches days before today carries `touchesPast` (and the list of affected) so the application can ask for confirmation. Period rules (employment start, project open at start) stay for the edited allocation; overflow is needs attention. Leave keeps `bookLeave` with whole days.

Files: `modules/scheduling/src/domain/allocation.ts`, `modules/scheduling/src/domain/allocation.test.ts`, `modules/scheduling/src/domain/errors.ts`

## Definition of Done

- [x] Unit tests show create/change/remove returning the reflowed queue with history kinds, a change starting last month allowed and flagged touchesPast, title ≤ 200 chars validated, a leave booking unchanged in shape, and no reference to changeFromToday/starts_before_today remains; lint + typecheck clean. (No reference remains in the new aggregate `effort-allocation.ts`; the old `allocation.ts`, which still holds them, is kept for its consumers until T06/T08/T09/T10/T11 delete it — see Notes.)
- [x] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Delete the effective-dating tests rather than adapting them; they describe superseded behaviour.

### As implemented (T05)

**Beside, not in place.** The old aggregate (`allocation.ts`: `Segment`, `changeFromToday`, `removeFromToday`, `createWorkAllocation` on a date range + daily interval, `starts_before_today`) is consumed by the use cases, the repository, the history snapshot, the presenter, `gesture-outcomes.ts` and `import-rows.ts`. Replacing it in place would break all of them before T06/T08 exist. The new aggregate is therefore added beside it, as T07 did with the contracts:

- `modules/scheduling/src/domain/effort-allocation.ts` (+ `effort-allocation.test.ts`, 32 tests): `WorkAllocation` (start `startsOn` + `startsAtMinute`, `estimateMinutes`, `title`, derived `pieces`), `LeaveAllocation` (whole-day `startsOn`/`endsOn`), `Allocation` union, `AllocationTerms` snapshots, `ChangeKind` (`created`, `imported`, `changed`, `split`, `shifted`, `reflowed`, `trimmed`, `removed`), `HistoryEntry` (with `splitOf`), `AllocationWrite`, `QueueUpdate`, `QueueContext`, `LeaveContext`; commands `createWorkAllocation`, `changeWorkAllocation`, `removeWorkAllocation`, `recalculateQueue`, `trimAt`, `bookLeave`, `changeLeave`, `removeLeave`. It imports `IsoDate` and `AllocationId` from `allocation.ts` for now.
- `errors.ts`: `AllocationTermsRule` + `AllocationTermsRulesBroken` for work saves, beside the old `AllocationRule` / `AllocationRulesBroken` (the old presenter assigns that type to the contract's old rule type, so it cannot take new literals). Leave keeps `AllocationRulesBroken`.

**Clean-up owed by later tasks.** When the last consumer moves (T06 repository + history snapshot, T08 use cases + presenter, T09 project-closing hook, T10 `gesture-outcomes.ts`, T11 `import-rows.ts`): delete `allocation.ts` and `allocation.test.ts` (the effective-dating tests: delete, don't adapt, per the note above), move `IsoDate`/`AllocationId` into the new file and rename it to `allocation.ts`, drop `starts_before_today`, `ends_before_today`, `interval_*` and `hours_over_24_per_day` from `AllocationRule`, and rename `AllocationTermsRule(sBroken)` if wanted. The new file's exported names (`Allocation`, `HistoryEntry`, `ChangeKind`, `bookLeave`, `trimAt`) deliberately match the old ones so that swap is a file rename.

**Shape of a result.** Every command returns `QueueUpdate { allocation, writes, touchesPast }`. Each `AllocationWrite` carries `before` (null → insert), `after` (null → delete; `version` already bumped, 1 for new rows), its `HistoryEntry`, its own `touchesPast` and `overflow` (D-17 flags). The operation's own allocation comes first, then the rest in queue order (the contract's «edited one first»). New ids (the created allocation, split parts) come from `ctx.newId`, so the application generates them (UUIDv7) instead of Postgres.

### Decisions taken in T05 (open points: narrowest reading, flag to the owner)

- **15-minute grid on user input only.** `start_off_quarter_hour` / `estimate_off_quarter_hour` apply to a create and to a start or estimate the change actually alters. Starts and estimates the system made (split parts, ripple, a part-timer's 15:24 day end) keep exact minutes and are not re-checked when the user changes something else (e.g. retitles a split part).
- **Past confirmation on create.** The aggregate flags `touchesPast` for create exactly as for change and remove; whether the application then requires `confirmPast` on create is T08's (the user has not ruled; T07 made it optional).
- **Smallest estimate.** Only what the BRIEF states: > 0 (`estimate_not_positive`) and on the 15-minute grid, so the smallest is 15 minutes. No other floor.
- **Closed projects.** A create, change or remove on a project closed before today is `ProjectClosed` (resource-scheduling AC-11, which the BRIEF does not supersede), including correcting a past allocation of a since-closed project. Other closed-project allocations in the queue are fixed blocks (ADR-0001 ruling 2).
- **Period rules** are checked on the start only (create, or a changed start): start inside the employment period and on or before the project close date. Overflow past either is saved and flagged.
- **Title.** Null, or 1–200 characters and not blank (`title_too_long`, `title_blank`). The contract already refuses both, so they matter for import (T11).
- **Title-only change** writes only that allocation; it touches the past when the allocation has days before today (AC-06 «changes an allocation that touches days before today»). A change that changes nothing writes nothing.
- **Work on a leave-type project** is `work_on_leave_project` (was `interval_on_leave`); it is not in the contract's `AllocationTermsRule`, so T08 maps it.
- **Remove** deletes the whole allocation, past days included (no more «ended yesterday»), flagged when it had days before today.
- **Leave.** `bookLeave` / `changeLeave` / `removeLeave` keep whole-day dates; leave in the past is allowed and flagged when the part before today changes. Reflowing work around leave is T08's (via `recalculateQueue`).
- **`trimAt`** cuts pieces after the date and sets the estimate to what is left (`trimmed`, or `removed` when nothing is left); a date before today is still refused (`close_date_before_today`). It does not pull the chain behind: T09 decides that.
