---
status: Draft
owner: "dmitro.b"
reviewers: []
updated_at: "2026-12-09"
feature_size: TBD     # set by sdlc:classify-size, not here
stage: "01"
depth: TBD
ticket: "findings S-5 (docs/findings.md)"
value_score:
  rice: TBD
  state: draft
feasibility_state: draft
---

<!-- Stage 01 → see SDLC/plugin/skills/interview/SKILL.md. A placeholder opened from the owner's
     ruling of 2026-12-09; sections 4–15 are filled by the interview. -->

# Idea Brief — Part-day leave

## 1. Raw idea
«Leave can be booked not only for whole days but for a few hours, an hour or half an hour, like an ordinary allocation. Example: taking a couple of hours off for the dentist.» — owner finding S-5, recorded 2026-12-04 ([findings](../../findings.md)).

Owner ruling (2026-12-09): wanted, as its own feature.

## 2. Problem
Leave is whole-day only. Someone who is away for two hours either books a whole day of leave, which hides six hours they do work, or books nothing, which leaves the schedule showing them as available when they are not. Stage 3 of the day view made this a deliberate non-goal: «stage 3 keeps leave whole-day» ([schedule-daily-view PRD §3](../schedule-daily-view/PRD.md#3-non-goals), BRIEF B-01).

## 3. Users
- **Employees** who book their own leave for part of a day.
- **Planners** who read the day view and the timeline to see who is free when.

## Starting points for the interview

- Leave today: whole days, a leave-type project, drawn on the Leave row; work is never laid out on a leave day ([schedule-effort-allocations](../schedule-effort-allocations/BRIEF.md) D-02, D-11).
- An allocation already carries a time of day at 15-minute steps (schedule-daily-view stage 3): part-day leave could reuse it.
- Capacity, overbooking, the «who's free» list and the redaction of leave reasons (only «away» without the see-leave-reasons permission) all read leave, and each needs a rule for part days.

## 15. Open questions
1. Smallest step: 15 minutes, as allocations, or 30 minutes as in the raw idea?
2. Does part-day leave reduce the day's capacity, and how do allocations already on those hours react (refuse, warn, reflow)?
3. Can a part-day leave span midnight or several days, or is it within one day?
4. Who may book it: the same rules as whole-day leave (own-schedule-editing AC-08)?

## Related
- [findings](../../findings.md) S-5
- [schedule-daily-view PRD §3](../schedule-daily-view/PRD.md#3-non-goals)
- [schedule-effort-allocations BRIEF](../schedule-effort-allocations/BRIEF.md)
