---
id: T10
title: "E2E: employee edits and creates own work on My Schedule, membership flow, refusals, keyboard and axe"
layer: "tests"
deps: ["T07", "T08", "T09"]
acs: ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05", "AC-06", "AC-07", "AC-11", "AC-14"]
files_hint: ["e2e/tests/scheduling/own-schedule-editing.spec.ts", "e2e/tests/scheduling/"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "todo"
---

# T10 — E2E: employee edits and creates own work on My Schedule, membership flow, refusals, keyboard and axe

> layer `tests` · estimate M · blocked by T07, T08, T09 · ACs AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07, AC-11, AC-14

## Why

The acceptance path end to end, as an employee without planner rights.

## What

New `e2e/tests/scheduling/own-schedule-editing.spec.ts`: manager adds the employee to a project; employee drags, resizes (mouse and M/E keys), creates from a selection, removes, confirms a past change; the form lists only member projects; an api call on someone else's allocation answers 403. Axe on the editable own schedule. Existing own-schedule specs that assert read-only are updated.

Files: `e2e/tests/scheduling/own-schedule-editing.spec.ts`, `e2e/tests/scheduling/`

## Definition of Done

- [ ] `pnpm test:e2e` clean, including the updated read-only assertions. (The two existing own-schedule specs that asserted read only — `day-view.spec.ts` own day view, `timeline.spec.ts` own timeline — were updated early in `05aa712` to keep the branch green; T10 still adds the full own-editing spec.)
- [ ] `pnpm test:all` clean
