import { Schema } from 'effect';
import { EmployeeRecord } from './employee-records';
import { EmployeeRef, IsoDate } from './values';

/** Every `org.*` error code the contract advertises (OpenAPI `ApiError.code`). */
export const OrgErrorCode = Schema.Literal(
  'org.missing_permission',
  'org.invalid_employee_record',
  'org.employee_record_not_found',
  'org.user_not_found',
  'org.team_not_found',
  'org.team_lead_not_found',
  'org.login_already_linked',
  'org.version_conflict',
  'org.capacity_confirmation_required',
  'org.duplicate_team_name',
  'org.team_has_members',
  'org.duplicate_holiday_date',
  'org.holiday_not_found',
);
export type OrgErrorCode = typeof OrgErrorCode.Type;

/** The same codes as constants, so presenters and web never spell a code by hand. */
export const OrgErrorCodes = {
  missingPermission: 'org.missing_permission',
  invalidEmployeeRecord: 'org.invalid_employee_record',
  employeeRecordNotFound: 'org.employee_record_not_found',
  userNotFound: 'org.user_not_found',
  teamNotFound: 'org.team_not_found',
  teamLeadNotFound: 'org.team_lead_not_found',
  loginAlreadyLinked: 'org.login_already_linked',
  versionConflict: 'org.version_conflict',
  capacityConfirmationRequired: 'org.capacity_confirmation_required',
  duplicateTeamName: 'org.duplicate_team_name',
  teamHasMembers: 'org.team_has_members',
  duplicateHolidayDate: 'org.duplicate_holiday_date',
  holidayNotFound: 'org.holiday_not_found',
} as const satisfies Record<string, OrgErrorCode>;

/**
 * A rule `org.invalid_employee_record` names: the employment end before its start (AC-20), or a
 * working-day start off its 15-minute step / ending after 24:00 (schedule-daily-view AC-27b).
 */
export const EmployeeRecordRule = Schema.Literal(
  'end_before_start',
  'working_day_start_off_quarter_hour',
  'working_day_ends_after_midnight',
);
export type EmployeeRecordRule = typeof EmployeeRecordRule.Type;

/** `details` of `org.invalid_employee_record` (OpenAPI `RuleViolations`, AC-20, AC-27b). */
export const EmployeeRecordRuleViolations = Schema.Struct({
  rules: Schema.NonEmptyArray(EmployeeRecordRule),
});
export type EmployeeRecordRuleViolations = typeof EmployeeRecordRuleViolations.Type;

/** `details` of `org.login_already_linked` (AC-19b): the record the login belongs to. */
export const LoginAlreadyLinkedDetails = Schema.Struct({ employeeRecord: EmployeeRef });
export type LoginAlreadyLinkedDetails = typeof LoginAlreadyLinkedDetails.Type;

/** `details` of `org.version_conflict`: the current values and who changed them. */
export const EmployeeRecordConflictDetails = Schema.Struct({ current: EmployeeRecord });
export type EmployeeRecordConflictDetails = typeof EmployeeRecordConflictDetails.Type;
export type EmployeeRecordConflictDetailsEncoded = typeof EmployeeRecordConflictDetails.Encoded;

const NonNegativeMinutes = Schema.Number.pipe(Schema.nonNegative());

/** OpenAPI `DayLossReason`: why a day stops being worked — a new public holiday or a weekday dropped. */
export const DayLossReason = Schema.Literal('public_holiday', 'not_a_working_day');
export type DayLossReason = typeof DayLossReason.Type;

/** OpenAPI `ResourceWeekDayOver`: an overbooked day of a `ResourceWeekOver` after the change. */
export const ResourceWeekDayOver = Schema.Struct({
  date: IsoDate,
  capacityMinutes: NonNegativeMinutes,
  allocatedMinutes: NonNegativeMinutes,
  overMinutes: NonNegativeMinutes,
});
export type ResourceWeekDayOver = typeof ResourceWeekDayOver.Type;

/**
 * OpenAPI `ResourceWeekDayLost`: a booked day of a `ResourceWeekOver` the change takes out of the
 * working week, with what was booked on it (design V3 «Fri 27 Nov — no longer a working day, 8h
 * booked»).
 */
export const ResourceWeekDayLost = Schema.Struct({
  date: IsoDate,
  reason: DayLossReason,
  bookedMinutes: NonNegativeMinutes,
});
export type ResourceWeekDayLost = typeof ResourceWeekDayLost.Type;

/**
 * OpenAPI `ResourceWeekOver`: a resource's week after the change — how many minutes it would be
 * over (0 when only its days are) and the days that would become overbooked (schedule-daily-view
 * AC-07). The figures behind them — allocated and capacity minutes, each overbooked day's figures
 * and the booked days it stops working (design V3) — come only to a caller who may see employment
 * ends (`org:manage-employee-records`): a lower capacity would reveal one (QG-2). They are all
 * present or all absent.
 */
export const ResourceWeekOver = Schema.Struct({
  employee: EmployeeRef,
  /** Monday of the ISO week. */
  weekStart: IsoDate,
  allocatedMinutes: Schema.optional(NonNegativeMinutes),
  capacityMinutes: Schema.optional(NonNegativeMinutes),
  overMinutes: NonNegativeMinutes,
  overbookedDays: Schema.Array(IsoDate),
  daysOver: Schema.optional(Schema.Array(ResourceWeekDayOver)),
  daysLost: Schema.optional(Schema.Array(ResourceWeekDayLost)),
});
export type ResourceWeekOver = typeof ResourceWeekOver.Type;

/**
 * What a holiday or terms change would move (schedule-effort-allocations D-07, T09): «N
 * allocations of M people will move». Counts only, so nothing reveals an employment end (QG-2).
 */
export const ReflowPreview = Schema.Struct({
  allocations: Schema.Int.pipe(Schema.positive()),
  people: Schema.Int.pipe(Schema.positive()),
});
export type ReflowPreview = typeof ReflowPreview.Type;

/**
 * `details` of `org.capacity_confirmation_required` (OpenAPI `CapacityImpact`; AC-19c, AC-27).
 * Since schedule-effort-allocations T09 the api sends `reflow` with `overbookedWeeks` empty: the
 * overbooking warning is gone (D-16), the dialogs show what will move instead (T21).
 */
export const CapacityImpact = Schema.Struct({
  overbookedWeeks: Schema.Array(ResourceWeekOver),
  reflow: Schema.optional(ReflowPreview),
});
export type CapacityImpact = typeof CapacityImpact.Type;

/** `details` of `org.team_has_members` (AC-19d). */
export const TeamMembersDetails = Schema.Struct({
  memberCount: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
});
export type TeamMembersDetails = typeof TeamMembersDetails.Type;
