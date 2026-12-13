---
id: T14
title: "«Now» from the api: kernel Today.now, `now` on the day views and timelines (D-08)"
layer: "app"
deps: []
acs: ["AC-17"]
owner: "TBD lead"
estimate: "S"
stage: "S4"
status: "review"
---

# T14 — «Now» from the api (D-08)

- `@arv/kernel` `Today.now`: the business date and whole minute in `COMPANY_TIME_ZONE`, over Effect's `Clock`.
- The routes `GET /scheduling/day-view`, `/my-schedule/day-view`, `/timeline` and `/my-schedule/timeline` add `now` to their answer.
- Contract 0.14.0, additive: optional `now` (`AllocationInstant`) on `DayView`, `MyDayView`, `Timeline`, `MyTimeline`.
