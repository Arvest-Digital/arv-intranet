---
name: apply-review
description: Pass 2 of persist-then-pick-up review in arv-intranet — hand the open important findings of a saved review file (docs/features/<slug>/_review/review-*.md) to a fresh `implementer` in a worktree, merge its fixes into the current branch, update each row's Status. Use when the user says «примени ревью», «исправь находки ревью», «apply the review», or after /review-branch.
argument-hint: "<review file, default the newest under docs/features/*/_review/> [row numbers]"
allowed-tools: Bash(git *), Bash(pnpm check:changed*), Bash(pnpm worktree:drop*), Read, Glob, Grep, Edit, Agent
---

Arguments: $ARGUMENTS

```!
echo "## Branch"; git branch --show-current
echo "## Head"; git rev-parse --short HEAD
echo "## Uncommitted"; git status --short
echo "## Newest reviews"; ls -t docs/features/*/_review/review-*.md 2>/dev/null | head -3
```

Follow `.claude/rules/review.md`. This pass **fixes**; it starts from the file, not from the conversation that produced it — that is the point of the fresh context.

## Steps

1. **Pick the rows.** File = first argument or the newest review. Rows = the numbers given, else every row with `Status: open` and severity `important`, HIGH or MEDIUM. `minor`/LOW rows and `question` rows stay for the owner — list them, do not fix them.
2. **Clean start.** Uncommitted changes: ask whether to `/commit` first (the subagent branches from `HEAD`). Record `START=$(git rev-parse HEAD)`.
3. **Hand off.** One `Agent` with `subagent_type: "implementer"`. Brief: the review file path, the row numbers, «fix each row as its `Fix` column says, one commit per row with `fix(<scope>): <finding> (review #<n>)`; a row whose fix needs a product decision or turns out wrong — leave it, say why». Nothing else from this conversation: the file is the brief.
4. **Merge** its branch into the current one (`git merge --ff-only`, else `--no-edit`). Clean up: if the worktree has a `.worktree.env`, `pnpm worktree:drop` inside it first (drops its `arv_wt_*` / `arv_test_wt_*` databases); then `git worktree remove <path>` and `git branch -d <agent-branch>`.
5. **Update the file.** Each fixed row: `Status` → `fixed <sha>`; rows the agent left → `question` with its reason. If no `important` row is open any more, set `Verdict: PASS (after fixes)`. Commit the file: `docs(<slug>): review findings applied`.
6. **Check** `pnpm check:changed --base $START`. Report: rows fixed with shas, rows left and why, checks with numbers, and that a re-run of `/review-branch` is the way to confirm.
