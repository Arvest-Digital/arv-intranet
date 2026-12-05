---
id: T11
title: "Release notes (who adds members first, what employees can now do) and fold the delta into ARCHITECTURE.md and the base openapi"
layer: "docs"
deps: ["T10", "T12"]
acs: []
files_hint: ["docs/features/own-schedule-editing/release.md", "docs/features/resource-scheduling/contracts/openapi.yaml", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "todo"
---

# T11 — Release notes (who adds members first, what employees can now do) and fold the delta into ARCHITECTURE.md and the base openapi

> layer `docs` · estimate S · blocked by T10, T12 · ACs —

## Why

Membership starts empty (ADR-0002): someone with manage-projects must add members before employees can create.

## What

`release.md`: deploy order (api migration then web), step «add members to active projects», user-facing note. Fold this feature's openapi delta into the resource-scheduling contract; ARCHITECTURE.md final pass.

Files: `docs/features/own-schedule-editing/release.md`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `ARCHITECTURE.md`

## Definition of Done

- [ ] Release notes reviewed by the owner.
- [ ] Openapi delta folded; `info.version` bumped. Note: working-day-lunch T07 already folded into the base contract as 0.3.0; this delta still says «over 0.2.0», so rebase it on 0.3.0 and bump from there.
