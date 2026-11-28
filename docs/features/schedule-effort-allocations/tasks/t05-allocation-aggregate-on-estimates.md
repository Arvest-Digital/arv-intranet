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
status: "todo"
---

# T05 — Rewrite the Allocation aggregate on start + estimate + title: create/change/remove through reflow, drop the past freeze, flag past changes, keep leave as dates

> Backend core · layer `domain` · estimate M · blocked by T04 · ACs AC-01, AC-06, AC-16, AC-20

## Why

BRIEF D-01, D-09, D-11, D-18, finding R-2. The current aggregate (`changeFromToday`, `starts_before_today`, effective-dated segments) encodes the rules the owner overturned.

## What

`Allocation` gains `startsOn`, `startsAtMinute`, `estimateMinutes`, `title` (null for leave); segments become the derived layout. Commands call `reflow` and return all affected allocations with history entries (`created`, `changed`, `split`, `shifted`, `reflowed`, `trimmed`, `removed`). Remove `changeFromToday`, `starts_before_today`, `ends_before_today`; a result that touches days before today carries `touchesPast` (and the list of affected) so the application can ask for confirmation. Period rules (employment start, project open at start) stay for the edited allocation; overflow is needs attention. Leave keeps `bookLeave` with whole days.

Files: `modules/scheduling/src/domain/allocation.ts`, `modules/scheduling/src/domain/allocation.test.ts`, `modules/scheduling/src/domain/errors.ts`

## Definition of Done

- [ ] Unit tests show create/change/remove returning the reflowed queue with history kinds, a change starting last month allowed and flagged touchesPast, title ≤ 200 chars validated, a leave booking unchanged in shape, and no reference to changeFromToday/starts_before_today remains; lint + typecheck clean.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

Delete the effective-dating tests rather than adapting them; they describe superseded behaviour.
