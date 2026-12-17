import { Schema } from 'effect';
import { AllocationMove } from './reads';

/** Every `scheduling.*` error code the contract advertises (OpenAPI `ApiError.code`). */
export const SchedulingErrorCode = Schema.Literal(
  'scheduling.missing_permission',
  'scheduling.invalid_allocation',
  'scheduling.outside_employment_period',
  'scheduling.past_project_close_date',
  'scheduling.not_a_leave_project',
  'scheduling.window_out_of_range',
  'scheduling.project_closed',
  'scheduling.past_change_needs_confirmation',
  'scheduling.version_conflict',
  'scheduling.allocation_not_found',
  'scheduling.employee_record_not_found',
  'scheduling.project_not_found',
  'scheduling.not_a_resource',
  'scheduling.import_already_completed',
  'scheduling.import_problem_rows',
  'scheduling.import_confirmation_required',
  // planner-tracker D-09 (contract 0.15.0): logged time
  'scheduling.invalid_time_entry',
  'scheduling.time_entry_not_found',
  'scheduling.time_on_leave',
  'scheduling.has_logged_time',
);
export type SchedulingErrorCode = typeof SchedulingErrorCode.Type;

/** The same codes as constants, so presenters and web never spell a code by hand. */
export const SchedulingErrorCodes = {
  missingPermission: 'scheduling.missing_permission',
  invalidAllocation: 'scheduling.invalid_allocation',
  outsideEmploymentPeriod: 'scheduling.outside_employment_period',
  pastProjectCloseDate: 'scheduling.past_project_close_date',
  notALeaveProject: 'scheduling.not_a_leave_project',
  windowOutOfRange: 'scheduling.window_out_of_range',
  projectClosed: 'scheduling.project_closed',
  pastChangeNeedsConfirmation: 'scheduling.past_change_needs_confirmation',
  versionConflict: 'scheduling.version_conflict',
  allocationNotFound: 'scheduling.allocation_not_found',
  employeeRecordNotFound: 'scheduling.employee_record_not_found',
  projectNotFound: 'scheduling.project_not_found',
  notAResource: 'scheduling.not_a_resource',
  importAlreadyCompleted: 'scheduling.import_already_completed',
  importProblemRows: 'scheduling.import_problem_rows',
  importConfirmationRequired: 'scheduling.import_confirmation_required',
  invalidTimeEntry: 'scheduling.invalid_time_entry',
  timeEntryNotFound: 'scheduling.time_entry_not_found',
  timeOnLeave: 'scheduling.time_on_leave',
  /** Deprecated (2026-12-17): removing work now deletes its logged time; no longer answered. */
  hasLoggedTime: 'scheduling.has_logged_time',
} as const satisfies Record<string, SchedulingErrorCode>;

/** `details` of `scheduling.window_out_of_range` (OpenAPI `RuleViolations`, AC-01; day view AC-03). */
export const WindowRuleViolations = Schema.Struct({
  rules: Schema.NonEmptyArray(Schema.Literal('window_out_of_range')),
});
export type WindowRuleViolations = typeof WindowRuleViolations.Type;

/** `details` of `platform.validation_failed` (OpenAPI `ValidationIssues`), e.g. the free list (AC-05). */
export const ValidationIssues = Schema.Struct({
  issues: Schema.Array(Schema.Struct({ path: Schema.String, message: Schema.String })),
});
export type ValidationIssues = typeof ValidationIssues.Type;

/**
 * `details` of `scheduling.past_change_needs_confirmation` (409 `ConfirmationRequired`; BRIEF D-09,
 * D-10, AC-06; schedule-effort-allocations ADR-0001): every allocation the save would move, the
 * edited one first, past ones included. Nothing is saved until the request is re-sent with
 * `confirmPast: true`.
 */
export const PastChangeNeedsConfirmation = Schema.Struct({
  affected: Schema.NonEmptyArray(AllocationMove),
});
export type PastChangeNeedsConfirmation = typeof PastChangeNeedsConfirmation.Type;
export type PastChangeNeedsConfirmationEncoded = typeof PastChangeNeedsConfirmation.Encoded;

/**
 * A rule a time entry breaks (planner-tracker D-09): the end not after the start, a span in the
 * future, time shared with the person's other entries, or a minute off the whole.
 */
export const TimeEntryRule = Schema.Literal(
  'end_not_after_start',
  'in_the_future',
  'overlaps_logged_time',
  'not_whole_minutes',
);
export type TimeEntryRule = typeof TimeEntryRule.Type;

/** `details` of `scheduling.invalid_time_entry`. */
export const TimeEntryRuleViolations = Schema.Struct({
  rules: Schema.NonEmptyArray(TimeEntryRule),
});
export type TimeEntryRuleViolations = typeof TimeEntryRuleViolations.Type;
