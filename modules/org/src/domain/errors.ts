import { Schema } from 'effect';

// Expected business failures, as `Schema.TaggedError`s; `http/presenter.ts` maps each one to its
// OpenAPI `ApiError.code` (named next to each class). `org.missing_permission` is the kernel's
// `PermissionDenied`; `org.version_conflict` is `EmployeeRecordVersionConflict` in
// `employee-record.ts`, because it carries the current record.

// --- AC-20: one error per rule an employee record's terms can break -----------------------------

/** Contract hours are not a whole number of minutes above 0 and at most 60 hours a week. */
export class ContractHoursOutOfRange extends Schema.TaggedError<ContractHoursOutOfRange>()(
  'ContractHoursOutOfRange',
  { contractMinutes: Schema.Number },
) {}

/** The working-day set is empty. */
export class NoWorkingDay extends Schema.TaggedError<NoWorkingDay>()('NoWorkingDay', {}) {}

/** The employment period ends before it starts. */
export class EmploymentEndsBeforeStart extends Schema.TaggedError<EmploymentEndsBeforeStart>()(
  'EmploymentEndsBeforeStart',
  { employmentStart: Schema.String, employmentEnd: Schema.String },
) {}

// --- AC-27b: the working-day start (schedule-daily-view, stage 3) --------------------------------

/**
 * `working_day_start_off_quarter_hour`: the working-day start is not a whole number of minutes
 * from midnight on a 15-minute step between 00:00 and 23:45.
 */
export class WorkingDayStartOffQuarterHour extends Schema.TaggedError<WorkingDayStartOffQuarterHour>()(
  'WorkingDayStartOffQuarterHour',
  { workingDayStart: Schema.Number },
) {}

/**
 * `working_day_ends_after_midnight`: the working window (start + daily capacity + the reserve
 * hour) ends after 24:00 (1440). `workingDayEnd` is the computed window end in minutes, possibly
 * off a 15-minute step.
 */
export class WorkingDayEndsAfterMidnight extends Schema.TaggedError<WorkingDayEndsAfterMidnight>()(
  'WorkingDayEndsAfterMidnight',
  { workingDayStart: Schema.Number, workingDayEnd: Schema.Number },
) {}

/** One rule of AC-20 or AC-27b an employee record breaks. */
export const EmployeeRecordRuleViolation = Schema.Union(
  ContractHoursOutOfRange,
  NoWorkingDay,
  EmploymentEndsBeforeStart,
  WorkingDayStartOffQuarterHour,
  WorkingDayEndsAfterMidnight,
);
export type EmployeeRecordRuleViolation = typeof EmployeeRecordRuleViolation.Type;

/** `org.invalid_employee_record`: every AC-20 / AC-27b rule the input breaks, so the user sees them all. */
export class InvalidEmployeeRecord extends Schema.TaggedError<InvalidEmployeeRecord>()(
  'InvalidEmployeeRecord',
  { violations: Schema.NonEmptyArray(EmployeeRecordRuleViolation) },
) {}

// --- Lookups -------------------------------------------------------------------------------------

/** `org.employee_record_not_found` */
export class EmployeeRecordNotFound extends Schema.TaggedError<EmployeeRecordNotFound>()(
  'EmployeeRecordNotFound',
  { id: Schema.String },
) {}

/** `org.user_not_found`: the login to link does not exist in identity. */
export class UserNotFound extends Schema.TaggedError<UserNotFound>()('UserNotFound', {
  id: Schema.String,
}) {}

/** `org.team_not_found` */
export class TeamNotFound extends Schema.TaggedError<TeamNotFound>()('TeamNotFound', {
  id: Schema.String,
}) {}

/** `org.team_lead_not_found`: the chosen team lead is not an employee record. */
export class TeamLeadNotFound extends Schema.TaggedError<TeamLeadNotFound>()('TeamLeadNotFound', {
  id: Schema.String,
}) {}

/** `org.holiday_not_found` */
export class PublicHolidayNotFound extends Schema.TaggedError<PublicHolidayNotFound>()(
  'PublicHolidayNotFound',
  { id: Schema.String },
) {}

// --- Conflicts with current state ----------------------------------------------------------------

/**
 * `org.login_already_linked`: one login belongs to exactly one employee record (AC-19b). Names
 * the record the login is already linked to.
 */
export class LoginAlreadyLinked extends Schema.TaggedError<LoginAlreadyLinked>()(
  'LoginAlreadyLinked',
  { userId: Schema.String, employeeId: Schema.String, fullName: Schema.String },
) {}

/** `org.duplicate_team_name`: another team has the same name key (AC-19d). */
export class DuplicateTeamName extends Schema.TaggedError<DuplicateTeamName>()(
  'DuplicateTeamName',
  { name: Schema.String },
) {}

/** `org.team_has_members`: a team is removed only when empty; names how many remain (AC-19d). */
export class TeamHasMembers extends Schema.TaggedError<TeamHasMembers>()('TeamHasMembers', {
  id: Schema.String,
  memberCount: Schema.Int.pipe(Schema.positive()),
}) {}

/** `org.duplicate_holiday_date`: the single company list has one holiday per date (US-09). */
export class DuplicateHolidayDate extends Schema.TaggedError<DuplicateHolidayDate>()(
  'DuplicateHolidayDate',
  { holidayDate: Schema.String },
) {}

/**
 * `org.capacity_confirmation_required`: a holiday or terms change would move scheduled work
 * (schedule-effort-allocations D-07, T09) — `allocations` of `people`; nothing was saved until the
 * user confirms. Replaces the overbooked-weeks warning (D-16); the contract code stays.
 */
export class ReflowConfirmationRequired extends Schema.TaggedError<ReflowConfirmationRequired>()(
  'ReflowConfirmationRequired',
  {
    allocations: Schema.Int.pipe(Schema.positive()),
    people: Schema.Int.pipe(Schema.positive()),
  },
) {}

// --- Import (AC-30, AC-31) -----------------------------------------------------------------------

/**
 * A record handed to the import command breaks an AC-20 rule. The import preview checks every row
 * first (AC-31), so this only fires when the caller skipped or got the check wrong; it fails the
 * caller's unit of work, so nothing is imported. `index` is the record's position in the input.
 */
export class ImportedRecordInvalid extends Schema.TaggedError<ImportedRecordInvalid>()(
  'ImportedRecordInvalid',
  {
    index: Schema.Int,
    fullName: Schema.String,
    violations: Schema.NonEmptyArray(EmployeeRecordRuleViolation),
  },
) {}
