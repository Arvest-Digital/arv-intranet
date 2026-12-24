# Review: persist, then pick up

Review and fixing are two passes with two contexts. The pass that wrote the code does not review it, and the pass that reviews does not fix: findings go to a file first, and a fresh pass applies them.

## Where findings live

- `docs/features/<slug>/_review/review-<YYYY-MM-DD>.md`, one file per review run (`-2`, `-3` for a second run the same day). `<slug>` is the feature the branch belongs to (`identity`, `scheduling`, …); tooling and cross-cutting branches use `_tooling`.
- The file is committed with the branch: it is the PR's evidence that review ran, and the next reviewer reads it.
- Shape: header (branch, range, date, verdict `PASS` | `CHANGES REQUESTED`), then one table row per finding: `# | Severity | Source | File:line | Finding | Fix | Status`.
  - Source: `reviewer` (correctness and repo rules), `security` (`/security-review`, with the `ARV-Sn` rule id), `code-review`.
  - Status: `open` → `fixed <sha>` | `won't fix — <reason, who decided>` | `question`.

## Who decides

- `important`/HIGH/MEDIUM findings are fixed before the PR leaves draft, or marked `won't fix` by the owner. The agent never marks `won't fix` on its own.
- `minor`/LOW and `question` rows go to the owner; the fixing pass leaves them `open`.
- A finding that needs a product or UX decision is a `question`, not a fix.

## Commands

- `/review-branch [base]` — pass 1: runs the `reviewer` subagent and `/security-review` on the branch, writes the file, fixes nothing.
- `/apply-review <file>` — pass 2: a fresh `implementer` fixes the open important rows, one commit per finding, and updates `Status`.
