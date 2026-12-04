---
id: T10
title: "Release notes and runbook (migrate, deploy, run the re-layout), fold the openapi delta and ARCHITECTURE.md"
layer: "docs"
deps: ["T09"]
acs: []
files_hint: ["docs/features/working-day-lunch/release.md", "docs/features/resource-scheduling/contracts/openapi.yaml", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "todo"
---

# T10 — Release notes and runbook (migrate, deploy, run the re-layout), fold the openapi delta and ARCHITECTURE.md

> layer `docs` · estimate S · blocked by T09 · ACs —

## Why

The release changes what everyone sees on the board and needs an ordered runbook.

## What

New: `docs/features/working-day-lunch/release.md`: migrate, deploy api and web back to back, run the T07 re-layout, check the count of records whose window passes 24:00 (open question 2). Release notes for planners and employees. Fold the openapi delta into the base and the delta into ARCHITECTURE.md.

Files: `docs/features/working-day-lunch/release.md`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `ARCHITECTURE.md`

## Definition of Done

- [ ] Runbook lists the order and the count of records whose window passes 24:00. Release notes reviewed by the owner. Openapi delta folded; `info.version` bumped.
