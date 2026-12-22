---
name: triage
description: Walk the owner through open decisions one by one with AskUserQuestion — blockers, findings that need a ruling, open questions in the feature backlogs — and record each ruling where it belongs. Use when the user says «пройдёмся по открытым вопросам», «давай пройдём вопросы через AskUserQuestion», «что ждёт моего решения».
argument-hint: "[scope: blockers | findings | backlog | an id like Q-3 | a feature]"
allowed-tools: Bash(git *), Bash(grep *), Read, Edit, AskUserQuestion
---

Scope from the user (empty = everything): $ARGUMENTS

```!
for f in docs/blockers.md docs/findings.md docs/features/*/backlog.md; do
  [ -f "$f" ] || continue
  echo "## $f"
  grep -E '^\| (\*\*|[A-Z]+-[0-9]+ )' "$f" | cut -c1-260
done
```

## What needs a ruling

- Every row of `docs/blockers.md`.
- Findings in `docs/findings.md` with status `new`, `needs repro` or `blocked`. A `review` row waits on the owner's **manual check**, not a decision: list those at the end instead of asking.
- «Open questions» in `docs/features/*/backlog.md`.
- Questions you left in this session (agent reports, `/dispatch` results).

## Steps

1. **Prepare each question before asking.** Read the row and the code or doc it points to, so every question carries:
   - the context in one or two sentences (the user may not remember the item);
   - 2–4 concrete options, each with its consequence. Put your recommendation first, marked «(Recommended)», with the reason in its description.
   - Write in the user's language. Keep ids (Q-3, S-7, PT D-12) so the answer can be traced.
2. **Ask in batches** of up to 4 questions per `AskUserQuestion` call, blockers first. Do not ask what the code or docs already answer; state that finding instead.
3. **Record each ruling where it belongs**, as `docs/README.md` asks (one fact, one home):
   - the rule itself into the doc that owns it (for scheduling: `rules.md`, `views.md`, `access.md`, `org-and-projects.md`, …);
   - a decision with an id into `docs/features/<f>/decisions.md`, stage prefix kept, dated, «owner ruling»;
   - remove the settled row from `blockers.md` or the backlog's open questions; move a finding to its next status (`triaged`, `in task`, or remove it when done);
   - work the ruling creates: a row in the backlog's «Open tasks» (or a task card if the feature uses them).
4. **Report**: a table of id → ruling → where it was recorded, then what is still open. Offer to `/commit` the doc changes; do not commit unasked.
