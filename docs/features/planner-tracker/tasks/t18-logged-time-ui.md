---
id: T18
title: "Logged time on the web: timer, «Logged time…» dialog, D-08 actions with fact, timer mark (D-09)"
layer: "ui"
deps: ["T17"]
acs: ["AC-20", "AC-21", "AC-22", "AC-23"]
owner: "TBD lead"
estimate: "M"
stage: "S5"
status: "review"
---

# T18 — Logged time, web (D-09)

- Gateway methods and action intents (`timer-start`, `timer-stop`, `log-until-now`, `log-time`, `time-change`, `time-remove`), and the log read (`?time=log`).
- Popover: «Logged 1h 30m of 6h estimated», «Start timer» / «Stop timer», «Logged time…».
- Booking under now: with logged time, «Done now» stops the timer and «+30m / +1h» log fact.
- Dialog modes `fact` (sent as it opens) and `time` (entries, log a span, remove).
- Bars mark a running timer.
