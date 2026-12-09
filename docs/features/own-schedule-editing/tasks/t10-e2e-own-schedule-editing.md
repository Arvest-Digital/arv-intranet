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
status: "done"
---

# T10 — E2E: employee edits and creates own work on My Schedule, membership flow, refusals, keyboard and axe

> layer `tests` · estimate M · blocked by T07, T08, T09 · ACs AC-01, AC-02, AC-03, AC-04, AC-05, AC-06, AC-07, AC-11, AC-14

## Why

The acceptance path end to end, as an employee without planner rights.

## What

New `e2e/tests/scheduling/own-schedule-editing.spec.ts`: manager adds the employee to a project; employee drags, resizes (mouse and M/E keys), creates from a selection, removes, confirms a past change; the form lists only member projects; an api call on someone else's allocation answers 403. Axe on the editable own schedule. Existing own-schedule specs that assert read-only are updated.

Files: `e2e/tests/scheduling/own-schedule-editing.spec.ts`, `e2e/tests/scheduling/`

## Definition of Done

- [x] `pnpm test:e2e` clean, including the updated read-only assertions. (The two existing own-schedule specs that asserted read only — `day-view.spec.ts` own day view, `timeline.spec.ts` own timeline — were updated early in `05aa712` to keep the branch green; T10 still adds the full own-editing spec.)
- [x] `pnpm test:all` clean (lint, typecheck, unit 2349, integration 1230, e2e 60, 2026-12-05)

## As built

- **Spec** `e2e/tests/scheduling/own-schedule-editing.spec.ts`, four tests:
  1. **Membership (AC-11).** A manage-projects holder opens «Members» on the projects page, finds the employee by name (only non-members offered), adds them, removes the other member; the count follows. A planner (edit-allocations) sees the same list with no picker and no remove. Axe on the page and on the dialog.
  2. **Own work (AC-01–AC-03, AC-05, AC-09).** An employee with **no access roles**, member of Alpha only, on their own day view: «New allocation» has the person fixed and offers Alpha but not Beta; the created bar appears. M + → + Enter moves their 18 h one working hour; E + → + Enter makes it 19 h; History names them; Remove from the details deletes the new bar, the other stays. Axe on the editable own day view.
  3. **Past (AC-06).** Their work started last Monday: M + → shows «Changes time before today», Enter asks «Change time before today?», Cancel leaves it as it was.
  4. **Refusals (AC-07, AC-08).** A remove of another person's allocation posted to `/schedule/allocations` answers 403; their leave is no button, there is no «Book leave», the other person isn't on their schedule.
- **Not in it, covered elsewhere.** Pointer drag and the 15-minute timeline on the own schedule are in `day-view.spec.ts` / `timeline.spec.ts` (updated in `05aa712`) and the gesture specs; the API's 403 matrix (foreign, missing, leave, non-member create) is in `apps/api/test/integration/scheduling/own-writes.test.ts`.
- **Accessibility fixes found by the first run** (`project-list.tsx`): «Members» and «Close project» named the button with an `aria-label` that didn't contain the visible text (axe `label-content-name-mismatch`, WCAG 2.5.3). Both now extend the visible text with screen-reader-only words: «Members of Atlas CRM, 1 member», «Close project Atlas CRM».
- **Left out of the page audit:** the Type/Status filters of the projects page fail `color-contrast` since before this feature; recorded as [finding P-1](../../../findings.md), the spec excludes `main fieldset` until it's fixed.

