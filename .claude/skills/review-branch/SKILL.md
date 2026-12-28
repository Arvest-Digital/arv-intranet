---
name: review-branch
description: Pass 1 of persist-then-pick-up review in arv-intranet — run the `reviewer` subagent and the project's /security-review on the current branch, save every finding to docs/features/<slug>/_review/review-<date>.md with a verdict, fix nothing. Use when the user says «прогони ревью», «сделай ревью ветки», «review the branch before the PR», or before /pr.
argument-hint: "[base, default main] [slug]"
allowed-tools: Bash(git *), Bash(rg *), Read, Glob, Grep, Write, Agent, Skill
---

Arguments: $ARGUMENTS

```!
echo "## Branch"; git branch --show-current
echo "## Range"; echo "$(git merge-base main HEAD | cut -c1-7)..$(git rev-parse --short HEAD)"
echo "## Commits"; git log --format='%h %s' main..HEAD | head -50
echo "## Uncommitted"; git status --short
echo "## Areas touched"; git diff --name-only "$(git merge-base main HEAD)" | cut -d/ -f1-2 | sort | uniq -c | sort -rn | head -15
echo "## Earlier reviews"; ls docs/features/*/_review/ 2>/dev/null | tail -10
```

Follow `.claude/rules/review.md`. This pass **finds and records**; it does not edit code.

## Steps

1. **Range and slug.** Base = first argument or `main`; range = `$(git merge-base <base> HEAD)..HEAD`. Uncommitted changes are not reviewed: say so and suggest `/commit` first. Slug = second argument, else the feature most of the diff belongs to (`modules/<x>` or `docs/features/<x>`), else `_tooling`.
2. **Two reviewers in parallel**, one message:
   - `Agent` with `subagent_type: "reviewer"`: the range, the tasks/rulings the branch implements (from commit subjects, the PR draft or the user), and «report every finding with severity `important` | `minor`, file:line, the rule it breaks and the fix».
   - `Skill` `security-review` with the base (the project override in `.claude/commands/security-review.md`, rules ARV-S1…S10).
3. **Merge the findings.** Drop exact duplicates (same file:line, same defect; keep the higher severity and both sources). Do not add findings of your own and do not drop one because you disagree; add a `Note` instead.
4. **Write** `docs/features/<slug>/_review/review-<YYYY-MM-DD>.md` (suffix `-2`… if it exists):

   ```
   # Review — <branch>, <date>

   Range: <base sha>..<head sha> (<n> commits) · Reviewers: reviewer subagent, /security-review
   Verdict: PASS | CHANGES REQUESTED

   | # | Severity | Source | File:line | Finding | Fix | Status |
   |---|---|---|---|---|---|---|
   | 1 | important | security ARV-S1 | modules/…:42 | … | … | open |

   ## Checked, nothing found
   ## Notes
   ```

   Verdict is `PASS` only with no `important`/HIGH/MEDIUM row.
5. **Report** to the user: verdict, counts by severity, the file path, and the next step — `/apply-review <path>` for the important rows; the minor ones and questions are theirs to decide. Do not commit unless asked.
