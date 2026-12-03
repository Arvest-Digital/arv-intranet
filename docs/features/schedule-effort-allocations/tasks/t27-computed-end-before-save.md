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
status: "done"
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

- [x] Application test: the preview end equals the end after the same save (AC-01 numbers: Mon 10:00 + 20 h → Wed 14:00)
- [x] Integration test of the endpoint (auth, validation, 404 person)
- [x] Dialog test shows the end before saving
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration` clean

## Notes

### As implemented (T27)

- Endpoint: `GET /scheduling/layout-preview` (`getLayoutPreview`), not the sketched `/people/{id}/…`: the query is a union — `allocationId` (a change; its person and project kept, so the edit form needs no person id) or `employeeId` + `projectId` (a new allocation) — plus `startsOn`, `startsAtMinute`, `estimateMinutes`. Answer `LayoutPreview`: `startsAt`, `endsAt`, `estimateMinutes`, `shifted`, `touchesPast`, `overflow`. Contract in `@arv/contracts/scheduling` (`gestures.ts`), base openapi path + schema + changelog line under 0.2.0 (not released yet).
- `previewLayout` (`modules/scheduling/src/application/layout-preview.ts`) reads the queue without the lock and runs the save's own `createWorkAllocation` / `changeWorkAllocation`, then the gesture table's `stepOf` at step 0, so the preview and the save cannot drift. A change is previewed at the current version; an edit with unchanged values (no write) answers the allocation where it is. Errors as the save (400 rules, 404, 409 closed project).
- Web: the allocation route's loader answers `?preview=layout` (`LayoutPreviewResult`, `ok: false` for anything refused); the form asks 300 ms after the last change once the terms check out (and, when creating, a person and a project are chosen) and shows «Ends Wed 14:00 (25 Nov 2026). Nothing else moves.» in a polite live region, plus «Changes time before today: you will be asked to confirm.» Until an answer, an edit says where it currently ends. «The new end is shown once saved» is gone.
- The redaction matrix (`apps/api/test/integration/redaction/matrix.test.ts`) enumerates every read in the contract, so it got a `getLayoutPreview` entry (edit-allocations only; never names a leave project).
- Checks: lint, typecheck, unit (web 653), `pnpm test:integration` 1140/1140, e2e `tests/scheduling` 43/43 (AC-01 now asserts «Ends Wed 14:00» before saving).
