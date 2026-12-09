---
id: T31
title: "Remove a split allocation as a whole: «All N parts» in the Remove dialog, with the past-change confirmation (D-21, AC-24; finding S-8)"
layer: "app"
deps: ["T30"]
acs: ["AC-05", "AC-06", "AC-24"]
files_hint: ["modules/scheduling/src/application/allocations/remove-allocation.ts", "modules/scheduling/src/domain/effort-allocation.ts", "modules/scheduling/src/http/routes.ts", "modules/scheduling/src/http/presenter.ts", "packages/contracts/src/scheduling/", "apps/web/app/features/scheduling/components/allocation-dialog.tsx", "apps/web/app/features/scheduling/components/allocation-popover.tsx", "docs/features/schedule-effort-allocations/contracts/openapi.yaml", "docs/features/resource-scheduling/contracts/openapi.yaml", "apps/api/test/integration/scheduling/", "e2e/tests/scheduling/effort-allocations.spec.ts"]
owner: "TBD lead"
estimate: "M"
stage: "S4"
status: "review"
---

# T31 — Remove a split allocation as a whole: «All N parts» in the Remove dialog, with the past-change confirmation (D-21, AC-24; finding S-8)

> layer `app` · estimate M · after T30 · ACs AC-05, AC-06, AC-24 · decision D-21 · finding S-8

## Why

Owner request 2026-12-09 (finding S-8): a split allocation (D-06) is removed one part at a time today. The owner wants to remove it as a whole, with a confirmation. T30 gave every part its lineage (`split_root`), so the parts of one split can be found.

## What

- **Dialog.** On «Remove» for a part whose split still has other parts, the Remove dialog offers two choices: «All N parts (X h)» (default) with each part's day and time listed, and «Only this part» (today's behaviour). An allocation never split, or whose other parts are gone, keeps today's dialog.
- **Api.** A way to remove all parts of a split in one save: e.g. a `scope=split` (or `all-parts`) option on the existing remove operation, or a new operation. Same permission as removing one part (edit-allocations, or the owner of their own work allocation, own-schedule-editing T05); the parts listed and removed are only those the viewer may see (employment end redaction, AC-22). Contract delta in this feature's `contracts/openapi.yaml` and the base contract (it is folded there; bump its version with a changelog line, as T30 did).
- **Past.** Parts before today are removed too; if any part or any allocation that moves lies before today, the past-change confirmation (D-09, AC-06) lists everything that moves first; cancel changes nothing.
- **Chain.** The chain closes up behind each removed part (AC-05), in one save, inside the unit of work under the per-employee lock. History: each part `removed`.
- **Previews.** The confirmation shows what moves, as the single remove does.

## Definition of Done

- [x] Application, presenter, contract and web tests (see `dod` in `tasks.json`).
- [x] Integration: one transaction, per-employee lock, history per part.
- [x] e2e: split by a drag, Remove → all parts gone.
- [x] `docs/findings.md` row S-8 points to T31.
- [x] `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e` clean.

## As built

**Api: a scope on the existing remove, plus one small read.** `removeAllocation` (`DELETE /scheduling/allocations/{id}`) takes the optional query `scope` (`AllocationRemovalScope`: `allocation`, the default and today's behaviour, or `split`). Chosen over a new write operation because the permission check, version check, project-closed check, past confirmation, conflict answer, lock and unit of work are exactly the single remove's; only the set of allocations removed grows. The answer shape is unchanged: the other parts removed are listed first in `shifted` as `removed` with `after: null` (the web already renders such moves, T30). The web has no lineage in any read (board, day view, timeline carry no `splitRoot`, and parts may lie outside the window), so the dialog's list comes from a new read, `listSplitParts` (`GET /scheduling/allocations/{id}/split-parts` → `AllocationSplitParts { allocationId, parts: [{ allocationId, version, startsAt, endsAt, estimateMinutes }] }`, the asked part included, in time order; one part for an allocation never split or whose other parts are gone; none for leave). It follows the write policy of `removeAllocation` (edit-allocations, or the owner of the work; `403 scheduling.missing_permission` otherwise, `404 scheduling.allocation_not_found` for a planner asking for a missing id), since only writers open Remove. Delta in this feature's `contracts/openapi.yaml`; base `resource-scheduling/contracts/openapi.yaml` 0.6.0 with a changelog line (additive).

**Domain.** `reflow`'s `remove` operation takes `also` (other ids): every target is removed in time order, each from where the earlier removals left the chain, so the chain closes up behind each part (AC-05) with the ordinary pull rules (a gap still stops it). `ReflowResult.removed` is now a list; each removal's `touchesPast` is judged by where the part was stored. `removeWorkAllocation(queue, id, version, ctx, also)` checks `id`'s version and every part's project is open; `splitPartsOf(queue, id)` finds the parts (same `splitRoot ?? id`). Removal writes come first (own first, then the other parts), then what moved.

**Application.** `removeAllocation(id, version, confirmPast, scope)`: with `split`, the parts are read from the queue loaded under the person's lock, inside the save's unit of work; only the asked part's version is checked (the others are taken as read under the lock). An owner who may not see their employment end (`writerSeesUntil`) removes no part wholly after it; the save result and past confirmation are cut as before (`failuresSeenBy`, `shiftedSeenBy`). `listSplitParts` cuts the same way. Each part gets its own `removed` history entry by the remover.

**Web.** `RemoveBody` reads the parts when it opens (`/schedule/allocations?parts=split&allocationId=…`, a loader branch of the allocation resource route, like `preview=layout`); Remove is disabled until they answer (an error offers the one allocation). With two parts or more it shows «All N parts (X h)», chosen, listing each part's day and time (and «(this part)»), and «Only this part»; the save sends `scope=split`, also when re-sent after the past-change confirmation. Notice: «All N parts of {project} for {person} removed.» A never-split allocation, one whose other parts are gone, and leave keep today's dialog. Native radio inputs (no radio group in `shared/ui`; adding one was not needed for two options).

**Tests.** Domain: `reflow.test.ts` (remove with `also`, the closing up, an unknown id a defect). Application `modules/scheduling/src/application/remove-split-parts.test.ts` (12): parts listed in order with versions; A1 → X → A2 → Y → A3 removed in one save (one lock, history `removed` per part, X and Y close up); «only this part» unchanged; never split (a same-named twin stays); other parts gone; leave none; stale version removes nothing; past part asks to confirm listing every part and move, cancel changes nothing, confirm removes; an owner removing their own split; someone else's split refused; a part after a hidden employment end not listed and not removed (planner sees it). Presenter (`presentSplitParts`), contracts (scope query, `AllocationSplitParts`). Web: dialog (5: default all with the list, scope sent, scope kept through the past confirmation, only this part, never split) and the route (parts read, refusal, scope sent). Integration `apps/api/test/integration/scheduling/remove-split-parts.test.ts` (5: whole removal and history; stale version removes nothing; past confirmation then confirmed; concurrent save of the same person; only this part); `listSplitParts` in the redaction matrix (`late` made a part of `work`'s split for the check). e2e in `effort-allocations.spec.ts`: split by a drag, Remove → «All 2 parts (27h)» chosen → both gone, Beta closed up to Monday.

**Left as is / for the owner.**
1. The other parts are removed at their current version, not at versions the dialog showed: a part added to the split (a new split of one of its parts) between opening the dialog and confirming is removed too. Sending the listed ids/versions would close that; not done, as nothing in D-21 asks for it. Closed by the follow-up below (owner ruling 2026-12-09).
2. An owner whose employment end is hidden: a part wholly after it is neither listed nor removed; removing the visible parts may then pull it back into sight (the chain closes up, as for a single removal), so after «All N parts» one part can appear. Planners see and remove every part.
3. No migration.

### Follow-up (owner ruling 2026-12-09)

Closes «Left as is» item 1 (D-21 «Rulings on T31 review»). `removeAllocation` with `scope=split` now requires the query `parts` (`ListedSplitParts`: every part the dialog listed, the asked one included, as comma-separated `{allocationId}:{version}`); `scope=split` without it, or `parts` without `scope=split`, is 400 `platform.validation_failed`. Under the person's lock the api compares the parts the remover may see with the list: a part added (split again), gone, or at another version → 409 `scheduling.version_conflict` with the asked allocation's current values (the existing AC-07b answer, no new code), nothing removed. Hidden parts (after an employment end the owner may not see) are neither listed nor compared, as built. The web sends the listed parts (also on the past-confirmation re-send); on that conflict the Remove dialog reads the parts again and shows them with «The parts changed meanwhile. These are the parts now; check them and remove again.», and the user confirms again. Base contract 0.7.0 (not additive for a 0.6.0 `scope=split` caller), delta updated. Tests: application (+7: one part more after a new split, one listed part gone, a part left out of the list, another version, an id listed twice, any order removes, re-read then removes), presenter `removalScopeFrom`, contracts (`parts` decode/encode/refusals), web dialog (conflict → re-read, 4 parts shown, re-sent with the new list) and route (parts sent, malformed refused, conflict passed on), integration (+3: split again between list and remove → 409 nothing removed then re-read removes all; another version → 409; `scope=split` without `parts` → 400). Checks (2026-12-09): `pnpm lint`, `pnpm typecheck` clean; `pnpm test` green (scheduling 843, contracts 278, web 734); `pnpm test:integration` 1342 passed (43 files); `pnpm test:e2e` 62 passed (the T31 e2e unchanged: the dialog sends the listed parts).

**Checks (2026-12-09).** `pnpm lint` clean; `pnpm typecheck` clean; `pnpm test` (scheduling 834, contracts 278, web 731, the rest unchanged) green; `pnpm test:integration` 1339 passed (43 files); `pnpm test:e2e` 62 passed.
