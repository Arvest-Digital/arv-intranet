// Expected business failures, as `Schema.TaggedError`s. Map each one in `http/presenter.ts`.
import { Schema } from 'effect';

/**
 * A rule an allocation's input breaks (AC-09, AC-09b, AC-13, AC-25, schedule-daily-view AC-24). The names match the
 * `RuleViolations.rules` values of the api contract where one exists.
 */
export const AllocationRule = Schema.Literal(
  // AC-09
  'end_before_start',
  'hours_over_24_per_day',
  // schedule-daily-view AC-24: the daily time interval (ADR-0002)
  'interval_end_not_after_start',
  'interval_off_quarter_hour',
  // data-model invariant: the interval is null exactly for leave, so leave takes no time of day
  'interval_on_leave',
  // AC-09b: past plans are not rewritten
  'starts_before_today',
  'ends_before_today',
  // AC-13, AC-21b
  'outside_employment_period',
  // AC-25: open until the close date, not past it
  'past_project_close_date',
  'close_date_before_today',
  // AC-15: leave is booked only on a leave-type project
  'not_a_leave_project',
);
export type AllocationRule = typeof AllocationRule.Type;

/**
 * The input breaks one or more allocation rules; nothing is saved. `lastBookableDate` is the last
 * date the resource (employment end, AC-13) or the project (close date) can still be allocated,
 * set when `outside_employment_period` or `past_project_close_date` is among the rules.
 */
export class AllocationRulesBroken extends Schema.TaggedError<AllocationRulesBroken>()(
  'AllocationRulesBroken',
  {
    rules: Schema.NonEmptyArray(AllocationRule),
    lastBookableDate: Schema.NullOr(Schema.String),
  },
) {}

/**
 * A rule a start + estimate work save breaks (schedule-effort-allocations ADR-0001, T05, T08); the
 * names are the contract's `AllocationTermsRule`. The contract schema already refuses a
 * non-positive estimate and an empty or over-long title before the domain sees them (the import
 * can still break them), and a leave-type project is refused for work (`work_on_leave_project`).
 * There is no past rule: the past is confirmed, not refused (BRIEF D-09).
 */
export const AllocationTermsRule = Schema.Literal(
  'start_off_quarter_hour',
  'estimate_off_quarter_hour',
  'outside_employment_period',
  'past_project_close_date',
  'estimate_not_positive',
  'title_blank',
  'title_too_long',
  'work_on_leave_project',
  // T08: an end date sent for work, whose end is computed (the change body takes it for leave)
  'end_date_on_work',
);
export type AllocationTermsRule = typeof AllocationTermsRule.Type;

/**
 * A start + estimate work save breaks one or more rules; nothing is saved. `lastBookableDate` is
 * the employment end or the project close date when one of the period rules is among them.
 */
export class AllocationTermsRulesBroken extends Schema.TaggedError<AllocationTermsRulesBroken>()(
  'AllocationTermsRulesBroken',
  {
    rules: Schema.NonEmptyArray(AllocationTermsRule),
    lastBookableDate: Schema.NullOr(Schema.String),
  },
) {}

/** The project's close date has passed: no new, changed or removed allocations (AC-11). */
export class ProjectClosed extends Schema.TaggedError<ProjectClosed>()('ProjectClosed', {
  projectId: Schema.String,
  closeDate: Schema.String,
}) {}

/** The allocation was changed since the user opened it at `expectedVersion` (AC-07b). */
export class AllocationVersionConflict extends Schema.TaggedError<AllocationVersionConflict>()(
  'AllocationVersionConflict',
  {
    allocationId: Schema.String,
    expectedVersion: Schema.Number,
    currentVersion: Schema.Number,
  },
) {}

/** No allocation with this id: it never existed or was removed meanwhile (AC-07a). */
export class AllocationNotFound extends Schema.TaggedError<AllocationNotFound>()(
  'AllocationNotFound',
  { allocationId: Schema.String },
) {}

/** A week the save would overbook, in exact ticks (AC-10: «8 hours over in that week»). */
export const OverbookedWeek = Schema.Struct({
  /** The Monday of the week, `YYYY-MM-DD`. */
  weekStart: Schema.String,
  capacity: Schema.Number,
  allocated: Schema.Number,
  over: Schema.Number,
});
export type OverbookedWeek = typeof OverbookedWeek.Type;

/** A day the save would overbook, in exact ticks (schedule-daily-view AC-06: «Wednesday by 8 hours»). */
export const OverbookedDay = Schema.Struct({
  /** `YYYY-MM-DD`. */
  date: Schema.String,
  capacity: Schema.Number,
  allocated: Schema.Number,
  over: Schema.Number,
});
export type OverbookedDay = typeof OverbookedDay.Type;

/**
 * A week a save would overbook, naming its overbooked days (schedule-daily-view AC-06); `over` is
 * zero when only its days are overbooked («40/40»). `change` is the saved allocation's share of
 * `allocated`; the rest is the resource's other allocations (design V3 availability chart).
 */
export const OverbookedWeekOfSave = Schema.Struct({
  ...OverbookedWeek.fields,
  overbookedDays: Schema.Array(Schema.String),
  change: Schema.Number,
});
export type OverbookedWeekOfSave = typeof OverbookedWeekOfSave.Type;

/**
 * A work allocation with hours on leave days (AC-15). `allocationId` is null for the allocation
 * being created, which has no id yet.
 */
export const WorkOnLeaveDays = Schema.Struct({
  allocationId: Schema.NullOr(Schema.String),
  projectId: Schema.String,
  days: Schema.NonEmptyArray(Schema.String),
});
export type WorkOnLeaveDays = typeof WorkOnLeaveDays.Type;

/** One side of a time overlap: the allocation (null for the one being created) and its project. */
export const OverlapSide = Schema.Struct({
  allocationId: Schema.NullOr(Schema.String),
  projectId: Schema.String,
});
export type OverlapSide = typeof OverlapSide.Type;

/**
 * Two work allocations of the resource booked at the same time on `date`, from `startMinute` to
 * `endMinute` (minutes from midnight), naming both (schedule-daily-view AC-25).
 */
export const TimeOverlapOfSave = Schema.Struct({
  /** `YYYY-MM-DD`. */
  date: Schema.String,
  startMinute: Schema.Number,
  endMinute: Schema.Number,
  allocations: Schema.Tuple(OverlapSide, OverlapSide),
});
export type TimeOverlapOfSave = typeof TimeOverlapOfSave.Type;

/** No employee record with this id: the resource to allocate is unknown. */
export class EmployeeRecordNotFound extends Schema.TaggedError<EmployeeRecordNotFound>()(
  'EmployeeRecordNotFound',
  { employeeId: Schema.String },
) {}

/** No project with this id. */
export class ProjectNotFound extends Schema.TaggedError<ProjectNotFound>()('ProjectNotFound', {
  projectId: Schema.String,
}) {}

/**
 * `scheduling.window_out_of_range` (AC-01, ADR-0002): the board shows 1 to 12 week columns,
 * starting no earlier than `earliestFrom` (12 months back) and ending no later than `latestTo`
 * (52 weeks ahead of the current week).
 */
export class BoardWindowOutOfRange extends Schema.TaggedError<BoardWindowOutOfRange>()(
  'BoardWindowOutOfRange',
  {
    earliestFrom: Schema.String,
    latestTo: Schema.String,
    maxWeeks: Schema.Number,
  },
) {}

/**
 * `scheduling.window_out_of_range` for the day view (schedule-daily-view AC-03): it shows 1 to 4
 * weeks within the board's limits, starting no earlier than `earliestFrom` and ending no later
 * than `latestTo`.
 */
export class DayWindowOutOfRange extends Schema.TaggedError<DayWindowOutOfRange>()(
  'DayWindowOutOfRange',
  {
    earliestFrom: Schema.String,
    latestTo: Schema.String,
    maxWeeks: Schema.Number,
  },
) {}

/** Which free-list input is out of range (AC-05). */
export const FreeListQueryIssue = Schema.Struct({
  path: Schema.Literal('weeks', 'minFreeHours'),
  message: Schema.String,
});
export type FreeListQueryIssue = typeof FreeListQueryIssue.Type;

/**
 * The free-list query asks for a number of weeks outside 1 to 12, or a minimum of free hours
 * that is negative or not a number; no results (AC-05).
 */
export class FreeListQueryInvalid extends Schema.TaggedError<FreeListQueryInvalid>()(
  'FreeListQueryInvalid',
  {
    message: Schema.String,
    issues: Schema.NonEmptyArray(FreeListQueryIssue),
  },
) {}

/**
 * `scheduling.not_a_resource` (AC-18): the signed-in login is not linked to any employee record,
 * so there is no own schedule; someone with manage-employee-records can link it.
 */
export class NotSetUpAsResource extends Schema.TaggedError<NotSetUpAsResource>()(
  'NotSetUpAsResource',
  { userId: Schema.String },
) {}

// ─── One-time import (US-11) ─────────────────────────────────────────────────────────────────

/**
 * Why a spreadsheet row stops the import (AC-31). The values match the contract's
 * `ImportProblemRowsDetails.reason`.
 */
export const ImportProblemReason = Schema.Literal(
  'empty_hours',
  'end_before_start',
  'similar_name',
  'invalid_allocation',
  'outside_employment_period',
  'invalid_employee_record',
);
export type ImportProblemReason = typeof ImportProblemReason.Type;

/** One problem on one spreadsheet row; a row with several problems appears once per problem. */
export const ImportProblemRow = Schema.Struct({
  /** The spreadsheet row number; the header is row 1. */
  row: Schema.Int,
  reason: ImportProblemReason,
  message: Schema.String,
});
export type ImportProblemRow = typeof ImportProblemRow.Type;

/**
 * `scheduling.import_problem_rows` (AC-31): rows break the manual-entry rules or carry names that
 * look like different spellings of one person or project. Nothing is imported; the user fixes the
 * spreadsheet and tries again. Rows are in row order.
 */
export class ImportProblemRows extends Schema.TaggedError<ImportProblemRows>()(
  'ImportProblemRows',
  { rows: Schema.NonEmptyArray(ImportProblemRow) },
) {}

/**
 * `platform.validation_failed`: the file cannot be read as the planning spreadsheet at all — not
 * CSV, a header column missing, no rows, or too many — so there are no rows to report on.
 */
export class ImportFileInvalid extends Schema.TaggedError<ImportFileInvalid>()(
  'ImportFileInvalid',
  { message: Schema.String },
) {}

/**
 * `scheduling.missing_permission` (AC-33): the import needs edit-allocations,
 * manage-employee-records and manage-projects; `missing` names every one the actor lacks.
 */
export class ImportPermissionsMissing extends Schema.TaggedError<ImportPermissionsMissing>()(
  'ImportPermissionsMissing',
  { missing: Schema.NonEmptyArray(Schema.String) },
) {}

/**
 * `scheduling.import_already_completed` (AC-32): the import is one time; later changes are made on
 * the board. `completedAt` is when the completed run was recorded.
 */
export class ImportAlreadyCompleted extends Schema.TaggedError<ImportAlreadyCompleted>()(
  'ImportAlreadyCompleted',
  { completedAt: Schema.DateFromSelf },
) {}

/** A resource-week the import would overbook; named by the spreadsheet's full name (AC-30). */
export const ImportWeekOver = Schema.Struct({
  fullName: Schema.String,
  weekStart: Schema.String,
  /** Exact minutes, possibly fractional (ADR-0009). */
  overMinutes: Schema.Number,
});

/** One row of the import preview as laid out (schedule-effort-allocations AC-22). */
export const ImportPreviewRow = Schema.Struct({
  row: Schema.Int,
  fullName: Schema.String,
  project: Schema.String,
  kind: Schema.Literal('work', 'leave'),
  startsOn: Schema.String,
  startsAtMinute: Schema.NullOr(Schema.Int),
  estimateMinutes: Schema.NullOr(Schema.Number),
  title: Schema.NullOr(Schema.String),
  endsOn: Schema.NullOr(Schema.String),
  endsAtMinute: Schema.NullOr(Schema.Int),
  parts: Schema.Int,
  needsAttention: Schema.Boolean,
});
export type ImportPreviewRow = typeof ImportPreviewRow.Type;

/**
 * `scheduling.import_confirmation_required` (AC-30, ADR-0010): the file is clean; this is the
 * preview the user confirms once. Nothing was imported until the file is uploaded again with
 * `confirm`.
 */
export class ImportConfirmationRequired extends Schema.TaggedError<ImportConfirmationRequired>()(
  'ImportConfirmationRequired',
  {
    employeeRecordsToCreate: Schema.Int,
    projectsToCreate: Schema.Int,
    allocationsToCreate: Schema.Int,
    incompleteRecords: Schema.Int,
    /** Empty since schedule-effort-allocations: the queue never overbooks (D-16). */
    overbookedWeeks: Schema.Array(ImportWeekOver),
    /** Each row as the person's queue laid it out, in row order (AC-22). */
    rows: Schema.Array(ImportPreviewRow),
  },
) {}
