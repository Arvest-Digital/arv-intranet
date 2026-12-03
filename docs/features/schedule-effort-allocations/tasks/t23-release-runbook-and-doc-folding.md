---
id: T23
title: "Write the release runbook (guard, drop test allocations, migrate, re-seed with estimates) and fold the delta into base docs"
layer: "docs"
deps: ["T06", "T09", "T12"]
acs: ["AC-01"]
files_hint: ["docs/features/schedule-effort-allocations/release.md", "docs/features/resource-scheduling/contracts/openapi.yaml", "docs/features/resource-scheduling/PRD.md", "docs/features/schedule-daily-view/PRD.md", "ARCHITECTURE.md"]
owner: "TBD lead"
estimate: "S"
stage: "S3"
status: "done"
---

# T23 — Write the release runbook (guard, drop test allocations, migrate, re-seed with estimates) and fold the delta into base docs

> Verify and release · layer `docs` · estimate S · blocked by T06, T09, T12 · ACs AC-01

## Why

BRIEF D-19; the base PRDs and openapi must not keep describing superseded behaviour.

## What

Runbook like schedule-daily-view/release-stage-3.md: step 0 non-test guard, delete, migrate, deploy api then web, count check (work allocations have start + estimate, segments sum to estimate), re-seed demo. Fold the contract into resource-scheduling/contracts/openapi.yaml; mark superseded ACs in both PRDs (BRIEF §5); update ARCHITECTURE.md impact list.

Files: `docs/features/schedule-effort-allocations/release.md`, `docs/features/resource-scheduling/contracts/openapi.yaml`, `docs/features/resource-scheduling/PRD.md`, `docs/features/schedule-daily-view/PRD.md`, `ARCHITECTURE.md`

## Definition of Done

- [ ] The runbook lists steps 0–5 with SQL, the count check returns 0 mismatches on a seeded arv_test, the base openapi matches @arv/contracts, and every superseded AC in both PRDs carries a pointer to this BRIEF.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` clean

## Notes

—
