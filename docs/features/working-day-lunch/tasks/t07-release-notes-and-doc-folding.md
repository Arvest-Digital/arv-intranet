---
id: T07
title: "Release notes and runbook (deploy order, count of records past 24:00), fold the openapi delta and ARCHITECTURE.md"
layer: "docs"
deps: ["T06"]
acs: []
files_hint: ["docs/features/working-day-lunch/release.md", "docs/features/resource-scheduling/contracts/openapi.yaml", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "todo"
---

# T07 — Release notes and runbook (deploy order, count of records past 24:00), fold the openapi delta and ARCHITECTURE.md

> layer `docs` · estimate S · blocked by T06 · ACs —

## Why

Everyone's working hours on the board change at release, and stored queues keep ending at 17:00 until touched (open question 2, ruled 2026-12-04: no re-layout at release).

## What

New: `docs/features/working-day-lunch/release.md`: deploy api and web back to back (no migration); a read-only query counting records whose start + capacity + 60 passes 24:00 (open question 3); what planners see on stored queues until the next save or event (17:00 ends, 17:00–18:00 free on the timeline, pulls stopping at stored day ends); no re-layout at release (open question 2). Release notes for planners and employees (the extra hour, capacity unchanged, how a 9h day reads). Fold the openapi delta into the base and the delta into ARCHITECTURE.md.

Files: `docs/features/working-day-lunch/release.md`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `ARCHITECTURE.md`

## Definition of Done

- [ ] Runbook lists the deploy order and the count of records past 24:00. Release notes reviewed by the owner. Openapi delta folded; `info.version` bumped.
