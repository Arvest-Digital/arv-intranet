# Import and history

## One-time import

Moves the planning spreadsheet into the intranet once: it creates employee records, teams, projects and allocations in one go. Code: `modules/scheduling/src/application/import-preview.ts`, `import-commit.ts`; reading and checking rows in `domain/import-rows.ts`, `domain/csv.ts`, `domain/similar-name.ts`, `domain/import-queue.ts`; the org and projects halves in `modules/org/src/application/import.ts` and `modules/projects/src/application/import.ts`.

### Rights and once-only

- The import creates records in three modules, so it needs **all three** of `scheduling:edit-allocations`, `org:manage-employee-records` and `projects:manage-projects`. A refusal (`ImportPermissionsMissing`) names every missing one; nothing is read before this check (RS AC-33).
- It runs **once**. After a completed run every further upload fails with `ImportAlreadyCompleted` (RS AC-32), enforced by a unique index on `scheduling.import_runs` and a check inside the transaction, so a concurrent second import loses.

### Preview, then commit

- The user uploads the file; the api answers the **preview** (`scheduling.import_confirmation_required`): counts, incomplete records, and each row as the person's queue lays it out (start, computed end, split parts, needs attention).
- To commit, the user **uploads the same file again** with `confirm: true`. The file is never stored; everything is read and checked again on fresh data ([RS ADR-0010](adr/rs-0010-confirm-by-resubmitting-with-typed-confirmation-errors.md)).
- The commit is all or nothing in one unit of work: teams and records (org), projects (projects), then each person's allocations through the normal save path (the person's lock, their queue, leave first, then work in file order with ripple and split) and the completed run. Every allocation gets an `imported` history entry by the importing user.
- **Preview and commit can differ in end times.** The preview lays work out without the reserve hour (`PREVIEW_RESERVE_MINUTES = 0` in `import-preview.ts`): the records it would create do not exist yet, so no org terms carry the reserve. The commit lays out over org's terms, reserve included, so its end times can run later than the preview showed (WDL blocker B-2, ruled «skip»; open in [backlog.md](backlog.md)).

### Format

The real spreadsheet sample was never received, so the import reads an **assumed** format (the table at the top of `domain/import-rows.ts`; when the sample arrives only the columns and cell readers should change):

- A CSV export with a header row (comma, semicolon or tab detected), **one row per allocation**; employee and project details repeat on each of their rows.
- Headers match ignoring case and extra spaces, in any order; unknown columns are ignored.
- Columns: Employee (required), Team, Contract hours, Working days (`Mon-Fri`, `Mon, Tue, Thu`, `1-5`; empty = Monday–Friday), Employment start, Employment end, Project (required), Project type (empty = client), Start (required), Start time (`HH:MM`, 15-minute steps), Estimate (hours, 15-minute steps), Title (up to 200 characters), End (leave only).
- **Work rows** need Start, Start time and Estimate and are always ordinary work (not by the clock). A work row with an End (a date range), an End time (the retired daily interval) or an Hours / Per value (the retired rate) is refused with an explanation (SEA AC-22).
- **Leave rows** (a project of type leave) need Start and End and take whole working days; they leave Start time and Estimate empty.
- Empty Contract hours or Employment start create an incomplete record.
- Within one employee's rows the first non-empty value of each employee column wins; a different value later is a problem. The same holds for a project's type.

### Limits

- File size at most 5 MB (`MAX_IMPORT_BYTES`); larger files are not read.
- At most 5,000 rows (`MAX_IMPORT_ROWS`); fully empty rows are skipped but keep their numbers.
- Dates between 2000-01-01 and 2099-12-31, written `YYYY-MM-DD`.
- Cells that look like formulas are imported as plain text.

### Matching and problem rows

Any problem stops the import: the answer (`ImportProblemRows`) lists every problem in row order, the header being row 1, with a reason (`empty_hours`, `end_before_start`, `similar_name`, `invalid_allocation`, `outside_employment_period`, `invalid_employee_record`) and a message (RS AC-31).

- **Employees.** The import only creates records. A name that already has a record is a problem («already has an employee record; the import only creates new ones»), and so is a name that looks like an existing one.
- **Similar names.** Two spellings are similar when they are equal ignoring case, spaces and dots, or when their words line up one to one with initials matching words (`A. Lovelace` ~ `Ada Lovelace`; `A. Lovelace` and `B. Lovelace` stay two people). Surrounding spaces never count. This applies between rows of the file and against existing records, for people and projects.
- **Projects** are matched to projects **open today** by `lower(trim(name))` and reused; a different type on the row than the existing project is a problem. Unmatched projects are created with the first type given (client when none).
- **Teams** are matched by name ignoring case and surrounding spaces and reused; the others are created without a team lead.
- Records, teams and projects are checked by the same rules as manual entry ([org-and-projects.md](org-and-projects.md)).

## Allocation history

Code: `modules/scheduling/src/application/history.ts`, kinds in `domain/effort-allocation.ts` (`ChangeKind`).

- Every change to an allocation is recorded with who, when and the values before and after (project, start, estimate, title, the stored layout, and `byClock` for work by the clock).
- **Kinds**: `created` (a part made by a split is `created` with `splitOf`), `imported`, `changed`, `split` (cut by another allocation's start), `shifted` (moved by someone else's change), `reflowed` (moved by an event), `trimmed` (estimate cut at a close date or an employment end), `joined` (took back a neighbouring part of the same split), `removed` (a part a join took is `removed` with `joinedInto`). The rules behind each kind are in [rules.md](rules.md).
- **Authorship**: a user's own change, ripple and split are by that user; a reflow is by the user whose action caused it (the holiday, the record change, the leave); a trim by a project close is by the user who closed it; imported entries are by the user who ran the import.
- **Who sees it**: holders of view-whole-board or edit-allocations, and the allocation's own person. Anyone else gets `PermissionDenied`, also for an id with no entries.
- History stays readable after the allocation is deleted; an unknown id gives an empty list.
- Redaction as everywhere ([access.md](access.md#visibility-and-redaction)): leave shows as «away» without its project, values are cut at a hidden employment end, and changes that touched only days after it are left out.
- History covers allocations only. Employee records, projects, teams and holidays keep no change history (accepted debt).

## Retention and purge

- History is kept **12 months**. The read shows entries recorded since the start (UTC) of the same day 12 months ago.
- A Cron Trigger, `0 3 1 * *` (03:00 UTC on the 1st of each month, `apps/api/wrangler.jsonc`), runs `purgeExpiredHistory` through the `SchedulingApi` facade (`apps/api/src/index.ts`, `scheduled`). It deletes every entry older than the same cut-off the read uses, so it deletes exactly what nobody can see. A rerun deletes nothing new.
- Because the purge runs monthly, an entry can live up to about 13 months in the database between runs.
- Each run logs one line, `scheduling.history_purge`, with `cutOff`, `entriesDeleted` and `oldestRemainingAgeDays`, and no personal data. A failure logs `scheduling.history_purge_failed` and re-raises; the next monthly run catches up.
- Split lineage is stored on the allocation (`allocations.split_root`), so the purge does not affect joins of new parts. Parts split before that column existed got their lineage from history by the backfill migration `0011`; a part whose history the purge had already removed has no lineage and never joins back.
- Logged time (`scheduling.time_entries`) is not purged and has no retention rule yet (see [backlog.md](backlog.md)).
