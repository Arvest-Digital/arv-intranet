---
id: T27
title: "Show the computed end in the allocation form before saving: a layout preview endpoint in scheduling and the dialog asking it as the fields change"
layer: "ports"
deps: ["T22"]
acs: ["AC-01"]
files_hint: ["packages/contracts/src/scheduling/", "modules/scheduling/src/application/", "modules/scheduling/src/http/routes.ts", "modules/scheduling/src/http/presenter.ts", "apps/web/app/features/scheduling/components/allocation-dialog.tsx", "apps/web/app/features/scheduling/components/allocation-dialog.test.tsx", "apps/api/test/integration/scheduling/", "docs/features/resource-scheduling/contracts/openapi.yaml"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "todo"
---

# T27 — Show the computed end in the allocation form before saving: a layout preview endpoint in scheduling and the dialog asking it as the fields change

> ports · estimate M · blocked by T22 · ACs AC-01

## Why

Owner ruling 13 in [open-questions.md](./open-questions.md#owner-rulings-2026-12-03): AC-01 wants «Wed 14:00» in the form, and the layout runs only on the server.

## What

- A read endpoint (sketch: `GET /scheduling/people/{personId}/layout-preview?start=…&estimateMinutes=…[&allocationId=…]`) runs the domain layout + reflow for the person without saving and returns the end and, if any, what moves. It reuses the save path's reflow so the preview cannot drift from the save.
- Contract in `@arv/contracts/scheduling`, base openapi updated and its version bumped.
- `allocation-dialog.tsx` asks it (debounced) as start/estimate change and shows «Ends Wed 14:00»; errors leave the field empty, the save still works.

Files: `packages/contracts/src/scheduling/`, `modules/scheduling/src/application/`, `modules/scheduling/src/http/routes.ts`, `modules/scheduling/src/http/presenter.ts`, `apps/web/app/features/scheduling/components/allocation-dialog.tsx`, `apps/web/app/features/scheduling/components/allocation-dialog.test.tsx`, `apps/api/test/integration/scheduling/`, `docs/features/resource-scheduling/contracts/openapi.yaml`

## Definition of Done

- [ ] Application test: the preview end equals the end after the same save (AC-01 numbers: Mon 10:00 + 20 h → Wed 14:00)
- [ ] Integration test of the endpoint (auth, validation, 404 person)
- [ ] Dialog test shows the end before saving
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean

## Notes
