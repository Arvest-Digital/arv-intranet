---
id: T07
title: "Anchor and follows through storage, contract and api: bars carry the anchor, a change toggles follows"
layer: "app"
deps: ["T06"]
acs: ["AC-10", "AC-11"]
owner: "TBD lead"
estimate: "M"
stage: "S2"
status: "review"
---

# T07 — Storage, contract, api

- Migration: `pnpm db:generate`, additive columns (T06). The repository reads and writes them.
- Contract (additive, minor bump):
  - `AllocationBar` and `WorkAllocationDetail` gain `follows: boolean` and `pushedMinutes: number` (clock minutes from the anchor to the start, 0 when not pushed).
  - `AllocationTermsChange.follows?: boolean`. `false` anchors the allocation at its current start, `true` makes it follow the previous one.
- History records `follows` changes as `changed`.
