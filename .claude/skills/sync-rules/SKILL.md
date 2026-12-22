---
name: sync-rules
description: Bring a feature's docs up to date with the code committed since they last changed — rules, views, access, data model, decisions, backlog, findings. Use when the user says «обнови правила», «обнови ALLOCATION-RULES.md», «обнови доки под новые правила», «сверь доки с кодом», or after a run of behaviour changes.
argument-hint: "[feature, default scheduling] [--since <ref>]"
allowed-tools: Bash(git *), Bash(grep *), Read, Edit, Write
---

Arguments: $ARGUMENTS

```!
F=$(printf '%s' "$ARGUMENTS" | awk '{for(i=1;i<=NF;i++) if($i !~ /^--/ && $(i-1) != "--since"){print $i; exit}}'); F=${F:-scheduling}
echo "## Feature: $F"
LAST=$(git log -1 --format=%h -- "docs/features/$F")
echo "## Docs last changed: $(git log -1 --format='%h %ad %s' --date=short -- "docs/features/$F")"
echo "## Code commits since then (feat/fix only)"
git log --format='%h %s' "$LAST..HEAD" -- apps modules packages e2e | grep -E '^[0-9a-f]+ (feat|fix)' | head -80
echo "## Uncommitted code"; git status --short -- apps modules packages e2e
```

## Steps

1. **Scope.** The feature's docs live in `docs/features/<feature>/` (doc map in its `README.md`). With `--since <ref>`, use that ref instead of the last docs commit. Working notes the owner keeps at the repo root (e.g. `ALLOCATION-RULES.md`, if present) are updated too when they cover the feature; they are never committed.
2. **Read each listed commit** (`git show --stat`, then the diff of what matters) and note the behaviour change it makes, the ruling it cites (`PT D-15`, `owner, 2026-12-19`) and the contract version if it bumped one.
3. **Update the owning doc for each change**, following `docs/README.md`:
   - Describe what the system does now, not its history. One fact, one home: link instead of repeating.
   - Allocation behaviour → `rules.md`; UI → `views.md`; permissions → `access.md`; records, windows, projects → `org-and-projects.md`; tables → `data-model.md`; latency/limits → `nfr.md`; contract → `contracts/openapi.yaml` (version in `info.version`).
   - New ruling ids → a row in `decisions.md`; a later ruling that replaces an earlier one marks the old row as replaced.
   - Close what the commits finished: backlog tasks (remove), findings (move to `review` with the manual check left, or remove), `CONTEXT.md` terms if a term changed.
4. **Check the docs against the code where a commit is ambiguous.** The code wins. A discrepancy that looks like a bug is reported, not silently documented.
5. **Report**: the docs changed with one line each, and anything that looked like a bug. Offer `/commit` with scope `docs(<feature>)`; do not commit unasked.
