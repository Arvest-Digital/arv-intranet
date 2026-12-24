---
name: dispatch
description: Hand tasks to subagents in isolated git worktrees, merge their work into the current branch, check it and clean up. Use when the user says «запусти T17 и T18 на субагентах», «передай задачу на субагента», «run … in parallel in worktrees», or asks which tasks can run in parallel and then to start them.
argument-hint: "<tasks: ids, backlog rows or descriptions> [--review] [--sequential]"
---

Tasks and options from the user: $ARGUMENTS

```!
echo "## Branch"; git branch --show-current
echo "## Head"; git rev-parse --short HEAD
echo "## Uncommitted"; git status --short
echo "## Worktrees"; git worktree list
```

## Rules

- **One branch.** Every subagent's work lands in the **current** branch. Never open a branch per task for the user, never leave work on a side branch.
- Subagents never push, never merge, never touch the main working tree.
- A product decision the task does not settle is not guessed. The subagent takes the documented default if there is one and lists it; otherwise it stops at that point and reports the question.

## Steps

1. **Resolve each task.** Find its text: a task card under `docs/features/*/tasks/` if one exists, a row in `docs/features/*/backlog.md`, a row in `docs/findings.md`, or the user's description. Note what it depends on and which files it will touch.
2. **Plan the run.** Tasks that depend on each other, or will edit the same files, run one after the other; the rest run in parallel (at most 4 at once). Tell the user the plan in two or three lines and go on; ask only if a dependency is unclear.
3. **Clean start.** If the working tree has uncommitted changes, ask whether to commit them first (`/commit`). Subagents branch from `HEAD`, so uncommitted work would not reach them. Record `START=$(git rev-parse HEAD)`.
4. **Launch.** One `Agent` call per task with `subagent_type: "implementer"`; put all the parallel ones in one message. The agent already knows the repo rules, the checks, how to commit and the report format, and its worktree starts from `HEAD` (`worktree.baseRef: head`). So the brief carries only:
   - the task: its card path or backlog/findings row, or the user's words verbatim;
   - the docs and rulings it depends on, and the user's decisions from this conversation that the docs do not have yet;
   - `Base: <START sha>`, and which files other tasks of this run are editing, so the agent keeps out of them.
5. **Merge as each finishes**, in the order the plan needs:
   - `git merge --ff-only <agent-branch>`. If that is not possible because another task landed first, `git merge --no-edit <agent-branch>`.
   - On a conflict, resolve it keeping both tasks' intent (read both sides' commits). If the intent is unclear, stop and ask.
   - Update the task's status where it lives (task card or tracker, backlog row, findings row).
6. **Check the whole run.** `pnpm check:changed --base $START`. Fix what is red; a fix is a commit on the current branch.
7. **Review**, only with `--review`:
   - one `reviewer` agent on `$START..HEAD`, briefed with the tasks and rulings of the run;
   - fix its `important` findings yourself and commit them; list the `minor` ones for the user;
   - then run the `simplify` skill on the same range, in this session;
   - run `pnpm check:changed --base $START` again after both.
8. **Clean up.** For each task: if the worktree has a `.worktree.env`, `pnpm worktree:drop` inside it first (drops its `arv_wt_*` / `arv_test_wt_*` databases); then `git worktree remove <path>`, then `git branch -d <agent-branch>`. If git says the worktree is locked by a running agent, wait for that agent to end, then `git worktree unlock <path>` and remove it. Finish with `git worktree prune`. Never `rm -rf` a worktree.
9. **Report**: one line per task (done / blocked, its commits), decisions the agents took on their own, open questions, and what can run next.
