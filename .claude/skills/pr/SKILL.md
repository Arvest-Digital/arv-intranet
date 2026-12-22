---
name: pr
description: Open a pull request into main for the current branch after the user has pushed it, with the project's PR body (summary table, release notes, test plan, what is not in it). Use when the user says «открой PR», «создай PR в main», «я запушил, открой PR».
argument-hint: "[base branch, default main] [notes for the description]"
allowed-tools: Bash(git *), Bash(gh pr *), Bash(gh repo view*), Bash(pnpm check:changed*), Read
---

Arguments: $ARGUMENTS

```!
echo "## Branch"; git branch --show-current
echo "## Upstream"; git rev-parse --abbrev-ref --symbolic-full-name @{u} 2>&1
echo "## Local vs upstream (behind ahead)"; git rev-list --left-right --count @{u}...HEAD 2>&1
echo "## Uncommitted"; git status --short
echo "## Existing PR"; gh pr view --json number,url,state -q '"#\(.number) \(.state) \(.url)"' 2>&1
echo "## Commits since main"; git log --format='%h %s' main..HEAD | head -100
echo "## Files"; git diff --stat main...HEAD | tail -1
```

## Steps

1. **Preconditions.** Stop and tell the user when:
   - the branch is `main`;
   - there is no upstream, or local commits are not pushed («ahead» > 0). Claude cannot push here; ask the user to push;
   - a PR already exists: give its link and offer to update its description instead (`gh pr edit`).

   Uncommitted changes: mention them, they are not in the PR.
2. **Evidence.** If this session has not checked the branch yet, run `pnpm check:changed --branch`. Record what ran and what was skipped; do not claim a check that did not run. CI runs the full suite on the PR.
3. **Title.** A Conventional Commit for the whole branch: `type(scope): …`, scope = the main module, under ~90 characters.
4. **Body** in English, in the shape of the earlier PRs:
   - `## Summary`: one sentence on what the branch brings, then a table `Area | What changed | Rules` (rules = decision ids or the doc that holds them).
   - `## Release`, only if needed: migrations (numbers), new vars or secrets per Worker, contract version, runbook link.
   - `## Test plan`: checkboxes. `[x]` only for what ran green, with numbers; `[ ]` for what did not run, with the reason; the manual checks left (findings in `review`).
   - `## Not in this PR`: open items that someone might expect here, with links to the backlog.
   - Last line: the PR footer from the session's attribution instructions.
5. **Create** with `gh pr create --base <base, default main> --title … --body-file <scratchpad file>`. Report the URL.
