import { Schema } from 'effect';
import { IsoDate, strict } from '../org/values';
import {
  Allocation,
  AllocationDetail,
  AllocationMove,
  AllocationTitle,
  DayOver,
  MinuteOfDay,
  Minutes,
  ProjectRef,
  TimeOverlap,
} from './reads';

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

// ───────────── schedule-effort-allocations (T07): start + estimate + title ─────────────
// docs/features/schedule-effort-allocations/contracts/openapi.yaml (ADR-0001). Work saves carry
// no overbooking or time-overlap confirmation any more (D-16, AC-18); a save that touches days
// before today answers `scheduling.past_change_needs_confirmation` until it is re-sent with
// `confirmPast: true` (D-09, AC-06). These sit beside the date-range bodies above until T08 / T14
// move the consumers over, which then remove `AllocationCreate`, `AllocationChange`,
// `AllocationImpact` and friends.

/**
 * OpenAPI `EstimateMinutes` (D-01): the estimate as entered, whole minutes above 0. The 0.25 h step
 * is a domain rule (`estimate_off_quarter_hour`), like the start's 15-minute step.
 */
export const EstimateMinutes = Schema.Int.pipe(Schema.positive());

/**
 * `createAllocation` body from this feature on (D-01, AC-01): a start (date + minute of day) and an
 * estimate; the end is computed. `confirmPast`: the planner confirmed what a create touching days
 * before today moves.
 */
export const AllocationTerms = strict(
  Schema.Struct({
    employeeId: Schema.UUID,
    projectId: Schema.UUID,
    startsOn: IsoDate,
    startsAtMinute: MinuteOfDay,
    estimateMinutes: EstimateMinutes,
    title: Schema.optional(AllocationTitle),
    confirmPast: Schema.optional(Schema.Boolean),
  }),
);
export type AllocationTerms = typeof AllocationTerms.Type;

/**
 * `updateAllocation` body from this feature on (D-01, D-09, D-14): fields left out keep their value;
 * `title: null` clears the title. A drop sends the version the bar showed (AC-17).
 */
export const AllocationTermsChange = strict(
  Schema.Struct({
    version: Version,
    startsOn: Schema.optional(IsoDate),
    startsAtMinute: Schema.optional(MinuteOfDay),
    estimateMinutes: Schema.optional(EstimateMinutes),
    title: Schema.optional(Schema.NullOr(AllocationTitle)),
    confirmPast: Schema.optional(Schema.Boolean),
  }),
);
export type AllocationTermsChange = typeof AllocationTermsChange.Type;

/** `removeAllocation` query from this feature on: the version, and the past confirmation as a query string. */
export const AllocationTermsRemovalQuery = Schema.Struct({
  version: Schema.NumberFromString.pipe(Schema.int(), Schema.greaterThanOrEqualTo(1)),
  confirmPast: Schema.optional(Schema.transformLiterals(['true', true], ['false', false])),
});
export type AllocationTermsRemovalQuery = typeof AllocationTermsRemovalQuery.Type;

/**
 * `createAllocation` / `updateAllocation` / `bookLeave` 200 from this feature on (D-04–D-06): the
 * saved allocation, and every other allocation of the person the save moved or split, in queue
 * order (AC-03–AC-05). Empty when nothing else moved.
 */
export const AllocationSaveResult = Schema.Struct({
  allocation: AllocationDetail,
  shifted: Schema.Array(AllocationMove),
});
export type AllocationSaveResult = typeof AllocationSaveResult.Type;
export type AllocationSaveResultEncoded = typeof AllocationSaveResult.Encoded;

/** `removeAllocation` 200 from this feature on (D-05, AC-05): the chain pulled back behind it. */
export const AllocationRemovalResult = Schema.Struct({
  allocationId: Schema.UUID,
  shifted: Schema.Array(AllocationMove),
});
export type AllocationRemovalResult = typeof AllocationRemovalResult.Type;
export type AllocationRemovalResultEncoded = typeof AllocationRemovalResult.Encoded;

/**
 * The rules a start + estimate save can break (OpenAPI `AllocationTermsRule`, ADR-0001): the
 * 15-minute steps, and the period rules kept for the edited allocation (employment period, project
 * open at the start). There is no past rule any more: the past is confirmed, not refused (D-09).
 */
export const AllocationTermsRule = Schema.Literal(
  'start_off_quarter_hour',
  'estimate_off_quarter_hour',
  'outside_employment_period',
  'past_project_close_date',
);
export type AllocationTermsRule = typeof AllocationTermsRule.Type;

/** `details` of `scheduling.invalid_allocation` and friends for a start + estimate save. */
export const AllocationTermsRuleViolations = Schema.Struct({
  rules: Schema.NonEmptyArray(AllocationTermsRule),
  lastBookableDate: Schema.optional(Schema.NullOr(IsoDate)),
});
export type AllocationTermsRuleViolations = typeof AllocationTermsRuleViolations.Type;

/** `details` of `scheduling.version_conflict` from this feature on (AC-17): the current values. */
export const AllocationTermsConflictDetails = Schema.Struct({ current: AllocationDetail });
export type AllocationTermsConflictDetails = typeof AllocationTermsConflictDetails.Type;
export type AllocationTermsConflictDetailsEncoded = typeof AllocationTermsConflictDetails.Encoded;
