---
name: catchup
description: Start-of-session catch-up for arv-intranet — current branch, uncommitted work, recent commits, leftover worktrees and branches, and what is open in docs (backlog, findings, blockers). Use when the user opens a session with «check status», «какой статус», «что осталось», «продолжаем работать» or asks what can be picked up next.
argument-hint: "[focus — a feature, a doc to read, or a question]"
allowed-tools: Bash(git *), Bash(grep *), Read
---

## State of the repo (collected before you read this)

```!
echo "## Branch"; git branch --show-current 2>&1
echo "## Ahead/behind main (behind ahead)"; git rev-list --left-right --count main...HEAD 2>&1 || true
echo "## Uncommitted"; git status --short 2>&1
echo "## Recent commits on this branch"; git log --oneline -15 2>&1
echo "## Worktrees"; git worktree list 2>&1
echo "## Local branches not merged into main"; git branch --no-merged main 2>&1 || true
```

## Open items in docs

```!
for f in docs/blockers.md docs/findings.md docs/features/*/backlog.md; do
  [ -f "$f" ] || continue
  echo "## $f"
  grep -E '^\| (\*\*|[A-Z]+-[0-9]+ )' "$f" | grep -vE '\| (done) \|$' | cut -c1-220
done
```

## Your task

Focus from the user, if any: $ARGUMENTS

1. If the focus names a file or a feature, read it (for a feature: `docs/features/<name>/README.md`, then what the question needs). Otherwise read nothing more yet.
2. Report in the user's language, short, in this order:
   - **Where we are**: the branch and what its recent commits did, grouped by topic (not one line per commit).
   - **Uncommitted**: what is changed and whether it looks finished; say if a commit seems due.
   - **Leftovers**: worktrees other than the main one and branches not merged into main. Offer to clean them up; never remove them unasked.
   - **Open**: blockers first (they wait on the owner), then findings by status (`review` = the owner's manual check), then backlog tasks and open questions. Name ids (G-2, S-7, Q-3) so the user can pick.
   - **Next**: two or three candidates to pick up, and which of them could run in parallel without touching the same files.
3. Stop there and let the user choose. Do not start work, commit or clean up from this skill.
