---
id: T06
title: "E2E: full day to 18:00, 9h day display, leave and free time on the timeline, gestures to the window end, org working hours"
layer: "tests"
deps: ["T05"]
acs: ["AC-01", "AC-02", "AC-04", "AC-05", "AC-07", "AC-08", "AC-10"]
files_hint: ["e2e/tests/scheduling/support.ts", "e2e/tests/scheduling/timeline.spec.ts", "e2e/tests/scheduling/day-view.spec.ts", "e2e/tests/scheduling/board.spec.ts", "e2e/tests/scheduling/effort-allocations.spec.ts", "e2e/tests/scheduling/gestures.spec.ts", "e2e/tests/scheduling/gestures-perf.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S3"
status: "done"
---

# T06 — E2E: full day to 18:00, 9h day display, leave and free time on the timeline, gestures to the window end, org working hours

> layer `tests` · estimate M · blocked by T05 · ACs AC-01, AC-02, AC-04, AC-05, AC-07, AC-08, AC-10

## Why

BRIEF AC-01–AC-10 end to end; the scheduling specs assert 09:00–17:00 today.

## What

Update the 17:00 assertions in the scheduling specs and `support.ts`. Add: «Mon 09:00 + 10h» ends Tue 10:00 and Mon reads 9/8 without the overbooked mark (C2); leave fills 09:00–18:00; a timeline selection 09:00–18:00 offers 9h; a resize to the day end on the day view gives 9h; the org record shows 09:00–18:00; a start that ends after 24:00 with the hour is refused.

Files: `e2e/tests/scheduling/support.ts`, `e2e/tests/scheduling/timeline.spec.ts`, `e2e/tests/scheduling/day-view.spec.ts`, `e2e/tests/scheduling/board.spec.ts`, `e2e/tests/scheduling/effort-allocations.spec.ts`, `e2e/tests/scheduling/gestures.spec.ts`, `e2e/tests/scheduling/gestures-perf.spec.ts`

## Definition of Done

- [x] `pnpm test:e2e` clean with the 17:00 assertions updated: 53 passed, 2 failed. The two failures are not working-day-lunch: they assert the own schedule is read only, which own-schedule-editing (T08, T09) changed; updating them is own-schedule-editing T10 («Existing own-schedule specs that assert read-only are updated»). Their 18:00 and 9h parts were updated here and checked with the read-only lines left out. Fixed in `05aa712` (own-schedule specs updated to the editable own schedule); full run after it: 56 passed.
- [x] `pnpm test:all`: `pnpm test` clean, `pnpm test:integration` clean (40 files, 1219 tests), `pnpm test:e2e` as above

## As built

- **Seeds** (`support.ts`): `effortSeed` lays work out over 09:00–18:00 (8 h of capacity plus the reserve hour), as the api stores it now; `dayEnd` lays it out to another end, e.g. 17:00 for work stored before the release (open question 2). Existing specs' plans were resized to whole 9 h days where a spec meant «a full day» (Alpha 18 h for Monday–Tuesday, 27 h for three days, 135 h for fifteen), so their stories stay as written.
- **Updated specs**: `board.spec.ts` (Beta's 16 h end Tue 16:00; the week reads «Fully booked · 45/40», 1 h the week after), `day-view.spec.ts` (9/8 full days not overbooked, 20 h end Wed 11:00, selection estimate stays the days' capacity, own day view 9/8), `timeline.spec.ts` (band 09:00–18:00, free to 18:00, B's 11:00–20:00 widens the axis to 20:00, leave block 09:00–18:00, the 08:00 start gives 08:00–17:00 and the 9 h run to 17:00 plus 1 h Wednesday), `effort-allocations.spec.ts` (week-zoom geometry over 9 h, Mon 10:00 + 20 h ends Wed 12:00, the split, the before-today and holiday flows over 9 h days), `gestures.spec.ts` (spans to 18:00, keyboard estimates 18h → 20h / 19h), `gestures-perf.spec.ts` (27 h over 9 h steps, 45 h weeks).
- **New** `working-window.spec.ts`: Mon 09:00 + 10 h ends Tue 10:00, Mon «Fully booked · 9/8» without an overbooked mark, Tue 1/8, the timeline block «9h, 09:00–18:00» (AC-02, AC-04); a 10 h day «Overbooked · 10/8 · +1h over» and its week «Wed +1h», no «h over» (AC-04); leave one block 09:00–18:00 counting 8/40 in the week (AC-05); a 09:00–18:00 timeline selection offers 9 and ends Tue 18:00 (AC-07); the end dragged to 18:00 on the day view and the timeline gives 9 h (AC-08); a stored 09:00–17:00 day reads 8/8 with 17:00–18:00 free (AC-09, open questions 2, 5); the org form hint 09:00–18:00 (40 h / 5), 09:00–14:00 (20 h / 5), no lunch field, a 15:15 start refused under the start, 15:00 saved with 15:00–24:00 (AC-01, AC-10, AC-11).
- **Not covered**: the org record's own display of `workingDayEndMinute` appears only in the conflict notice («Their values»); the window the api derives from it is asserted on the timeline band instead.
- **Finding for the docs**: a leave block on the timeline is named by its wall-clock length, «Away, 9h, 09:00–18:00», like every block (F-15), while BRIEF AC-05 says the day «counts 8h». The load figures do count 8 h (the week reads 8/40); only the block's label says 9h. Specs assert what ships; the owner may want the label to read the capacity.
