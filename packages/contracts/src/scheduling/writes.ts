import { Schema } from 'effect';
import { IsoDate, strict } from '../org/values';
import { Allocation, DayOver, MinuteOfDay, Minutes, ProjectRef, TimeOverlap } from './reads';

// The scheduling write bodies and their error details (openapi.yaml `createAllocation`,
// `updateAllocation`, `removeAllocation`, `bookLeave`; ADR-0010). A save that overbooks answers
// `ConfirmationRequired` until it is re-sent with `confirm: true`.

const Version = Schema.Int.pipe(Schema.greaterThanOrEqualTo(1));

/**
 * `createAllocation` body (AC-07, AC-08, AC-09, AC-10; schedule-daily-view AC-23): dates and a
 * daily interval. An end not after the start is the domain's `interval_end_not_after_start`.
 */
export const AllocationCreate = strict(
  Schema.Struct({
    employeeId: Schema.UUID,
    projectId: Schema.UUID,
    startsOn: IsoDate,
    endsOn: IsoDate,
    startsAtMinute: MinuteOfDay,
    endsAtMinute: MinuteOfDay,
    confirm: Schema.optional(Schema.Boolean),
  }),
);
export type AllocationCreate = typeof AllocationCreate.Type;

/**
 * `updateAllocation` body: the terms from today; fields left out keep their value (AC-07b, AC-09b).
 * The two interval fields go together (OpenAPI `dependentRequired`).
 */
export const AllocationChange = strict(
  Schema.Struct({
    version: Version,
    startsOn: Schema.optional(IsoDate),
    endsOn: Schema.optional(IsoDate),
    startsAtMinute: Schema.optional(MinuteOfDay),
    endsAtMinute: Schema.optional(MinuteOfDay),
    confirm: Schema.optional(Schema.Boolean),
  }),
).pipe(
  Schema.filter(
    (change) => (change.startsAtMinute === undefined) === (change.endsAtMinute === undefined),
    { message: () => 'startsAtMinute and endsAtMinute go together' },
  ),
);
export type AllocationChange = typeof AllocationChange.Type;

/** `removeAllocation` query: the version the allocation was opened at, as a query string (AC-07b). */
export const AllocationRemovalQuery = Schema.Struct({
  version: Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1)),
});
export type AllocationRemovalQuery = typeof AllocationRemovalQuery.Type;

/** `removeAllocation` 200 (AC-07a): `ended` yesterday, or `deleted` when it had not started. */
export const AllocationRemoval = Schema.Struct({
  allocationId: Schema.UUID,
  outcome: Schema.Literal('ended', 'deleted'),
  endsOn: Schema.NullOr(IsoDate),
});
export type AllocationRemoval = typeof AllocationRemoval.Type;
export type AllocationRemovalEncoded = typeof AllocationRemoval.Encoded;

/** `bookLeave` body: whole working days on an open leave-type project (AC-15). */
export const LeaveBooking = strict(
  Schema.Struct({
    employeeId: Schema.UUID,
    projectId: Schema.UUID,
    startsOn: IsoDate,
    endsOn: IsoDate,
    confirm: Schema.optional(Schema.Boolean),
  }),
);
export type LeaveBooking = typeof LeaveBooking.Type;

/**
 * The allocation rules a save can break (OpenAPI `RuleViolations.rules`, AC-09, AC-09b, AC-13,
 * AC-15, AC-25; schedule-daily-view AC-24 and `interval_on_leave`, the data-model invariant that
 * leave takes no time of day).
 */
export const AllocationRule = Schema.Literal(
  'end_before_start',
  'hours_over_24_per_day',
  'interval_end_not_after_start',
  'interval_off_quarter_hour',
  'interval_on_leave',
  'starts_before_today',
  'ends_before_today',
  'outside_employment_period',
  'past_project_close_date',
  'close_date_before_today',
  'not_a_leave_project',
);
export type AllocationRule = typeof AllocationRule.Type;

/**
 * `details` of `scheduling.invalid_allocation`, `past_not_rewritable`, `outside_employment_period`,
 * `past_project_close_date` and `not_a_leave_project` (OpenAPI `RuleViolations`): every rule the
 * input breaks, and the last date the resource or the project can be allocated (AC-13).
 */
export const AllocationRuleViolations = Schema.Struct({
  rules: Schema.NonEmptyArray(AllocationRule),
  lastBookableDate: Schema.optional(Schema.NullOr(IsoDate)),
});
export type AllocationRuleViolations = typeof AllocationRuleViolations.Type;

/**
 * OpenAPI `WeekOver`: a week the save would overbook, in exact minutes (AC-10). From the day view
 * (S1) it also names its overbooked days, and `overMinutes` is 0 when the week is named only for a
 * newly overbooked day («40/40»). `allocatedMinutes` splits into `existingMinutes` (the resource's
 * other allocations) and `changeMinutes` (the allocation being saved), for the availability chart
 * of the confirm (design V3).
 */
export const WeekOver = Schema.Struct({
  weekStart: IsoDate,
  capacityMinutes: Minutes,
  allocatedMinutes: Minutes,
  overMinutes: Minutes,
  overbookedDays: Schema.Array(IsoDate),
  existingMinutes: Minutes,
  changeMinutes: Minutes,
});
export type WeekOver = typeof WeekOver.Type;

/**
 * OpenAPI `WorkOnLeaveDays` (AC-15): a work allocation with hours on leave days. `allocationId` is
 * null for the work allocation being created, which has no id yet.
 */
export const WorkOnLeaveDays = Schema.Struct({
  allocationId: Schema.NullOr(Schema.UUID),
  project: ProjectRef,
  days: Schema.Array(IsoDate),
});
export type WorkOnLeaveDays = typeof WorkOnLeaveDays.Type;

/**
 * `details` of `scheduling.overbooking_confirmation_required` (OpenAPI `AllocationImpact`, AC-10,
 * AC-15, schedule-daily-view AC-06, AC-25): the days and weeks the save makes overbooked or worse,
 * the work on leave days and (S3) the time overlaps on the days it makes worse. The api always
 * sends `timeOverlaps`; a body from before S3 without it reads as no overlaps.
 */
export const AllocationImpact = Schema.Struct({
  overbookedDays: Schema.Array(DayOver),
  overbookedWeeks: Schema.Array(WeekOver),
  workOnLeaveDays: Schema.Array(WorkOnLeaveDays),
  timeOverlaps: Schema.optionalWith(Schema.Array(TimeOverlap), { default: () => [] }),
});
export type AllocationImpact = typeof AllocationImpact.Type;

/** `details` of `scheduling.version_conflict` (OpenAPI `AllocationConflictDetails`, AC-07b). */
export const AllocationConflictDetails = Schema.Struct({ current: Allocation });
export type AllocationConflictDetails = typeof AllocationConflictDetails.Type;
export type AllocationConflictDetailsEncoded = typeof AllocationConflictDetails.Encoded;
