---
id: T05
title: "E2E for AC-01–AC-09; CONTEXT.md, ALLOCATION-RULES.md, superseded markers, release note"
layer: "tests"
deps: ["T03", "T04"]
acs: ["AC-01", "AC-03", "AC-05", "AC-08", "AC-09"]
files_hint: ["e2e/tests/scheduling/", "CONTEXT.md", "ALLOCATION-RULES.md", "docs/features/schedule-effort-allocations/BRIEF.md", "docs/features/overtime/BRIEF.md", "docs/features/planner-tracker/release.md"]
owner: "TBD lead"
estimate: "M"
stage: "S1"
status: "review"
---

# T05 — E2E and docs

- e2e: book over midnight (one bar pair, one allocation), drag across midnight and back (AC-03), detach a day (AC-08), outlines visible during a drag (AC-09).
- `CONTEXT.md` «split»: one booking over days; parts join when they touch.
- «Superseded by planner-tracker D-01/D-02» markers on schedule-effort-allocations D-22, AC-25, D-20 (amendment) and overtime D-08.
- `ALLOCATION-RULES.md` updated to the new rules.
- `release.md`: no migration, contract minor bump, old day parts join on the next save.
