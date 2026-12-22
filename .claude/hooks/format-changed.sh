#!/usr/bin/env bash
# Stop / SubagentStop hook: run `biome check --write` (what `pnpm format` runs) over every file
# changed in the working tree, whatever tool changed it. The PostToolUse hook only sees Write and
# Edit; edits made through Bash (sed, python heredocs) used to reach `pnpm lint` unformatted.
# Never blocks: any failure exits 0.

input=$(cat)
dir=$(printf '%s' "$input" | jq -r '.cwd // empty' 2>/dev/null)
[ -n "$dir" ] || dir="$CLAUDE_PROJECT_DIR"
root=$(git -C "$dir" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0

{
  git diff --name-only -z --diff-filter=d HEAD 2>/dev/null
  git ls-files -z --others --exclude-standard 2>/dev/null
} | xargs -0 -r pnpm exec biome check --write \
  --files-ignore-unknown=true --no-errors-on-unmatched >/dev/null 2>&1

exit 0
