import { Schema } from 'effect';
import { IsoDate, strict } from '../org/values';
import { AllocationDetail, AllocationMove, AllocationTitle, MinuteOfDay } from './reads';

// The scheduling write bodies and their error details (openapi.yaml `createAllocation`,
// `updateAllocation`, `removeAllocation`, `bookLeave`; ADR-0010). A save never asks to confirm
// overbooking (schedule-effort-allocations D-16); one touching days before today answers
// `ConfirmationRequired` until it is re-sent with `confirmPast: true`.

const Version = Schema.Int.pipe(Schema.greaterThanOrEqualTo(1));

/**
 * `bookLeave` body: whole working days on an open leave-type project (AC-15). Work flows around
 * leave (schedule-effort-allocations D-11), so `confirm` guards nothing any more; it is accepted
 * and ignored until the web stops sending it. Booking days before today answers
 * `scheduling.past_change_needs_confirmation` until re-sent with `confirmPast: true` (D-09,
 * ADR-0003 «Drop», 2026-11-28).
 */
export const LeaveBooking = strict(
  Schema.Struct({
    employeeId: Schema.UUID,
    projectId: Schema.UUID,
    startsOn: IsoDate,
    endsOn: IsoDate,
    confirm: Schema.optional(Schema.Boolean),
    confirmPast: Schema.optional(Schema.Boolean),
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
 * `details` of `scheduling.invalid_allocation`, `outside_employment_period`,
 * `past_project_close_date` and `not_a_leave_project` (OpenAPI `RuleViolations`): every rule the
 * input breaks, and the last date the resource or the project can be allocated (AC-13).
 */
export const AllocationRuleViolations = Schema.Struct({
  rules: Schema.NonEmptyArray(AllocationRule),
  lastBookableDate: Schema.optional(Schema.NullOr(IsoDate)),
});
export type AllocationRuleViolations = typeof AllocationRuleViolations.Type;

// ───────────── schedule-effort-allocations (T07): start + estimate + title ─────────────
// docs/features/schedule-effort-allocations/contracts/openapi.yaml (ADR-0001). Work saves carry
// no overbooking or time-overlap confirmation any more (D-16, AC-18); a save that touches days
// before today answers `scheduling.past_change_needs_confirmation` until it is re-sent with
// `confirmPast: true` (D-09, AC-06). T08 removed the date-range bodies they replaced.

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
    /**
     * Overtime D-01, D-09: laid out by the clock — in clock time from the start, past 24:00 on from
     * 00:00 of the next open day (not leave). `false` books ordinary work over the working window.
     * Left out = ordinary (planner-tracker D-10, contract 0.16.0); the web sends `true` only for
     * «Switch to…» outside the working window. The decoded body keeps it absent.
     */
    byClock: Schema.optional(Schema.Boolean),
    confirmPast: Schema.optional(Schema.Boolean),
  }),
);
export type AllocationTerms = typeof AllocationTerms.Type;

/**
 * `updateAllocation` body from this feature on (D-01, D-09, D-11, D-14): fields left out keep their
 * value; `title: null` clears the title. A drop sends the version the bar showed (AC-17). Work takes
 * `startsOn`, `startsAtMinute`, `estimateMinutes` and `title`; leave (whole days, D-11) takes
 * `startsOn` and `endsOn` only. A field the allocation's kind does not take is refused
 * (`end_date_on_work`; `interval_on_leave` for leave).
 */
export const AllocationTermsChange = strict(
  Schema.Struct({
    version: Version,
    startsOn: Schema.optional(IsoDate),
    endsOn: Schema.optional(IsoDate),
    startsAtMinute: Schema.optional(MinuteOfDay),
    estimateMinutes: Schema.optional(EstimateMinutes),
    title: Schema.optional(Schema.NullOr(AllocationTitle)),
    /** Work only (overtime D-01): switch the layout mode; left out keeps it. `true` on leave is refused. */
    byClock: Schema.optional(Schema.Boolean),
    /**
     * Work only (planner-tracker D-03, D-11; 0.16.0): edit the run of this day alone — its piece
     * and the pieces glued to it through midnight — put at `startsOn` + `startsAtMinute` (default:
     * the run's start) with `estimateMinutes` (default: the run's minutes) and `byClock` (default:
     * the allocation's mode); its other days stay where they are. A booking of one run takes the
     * change whole. A day it has no piece on is refused (`detach_day_not_in_booking`).
     */
    detachDay: Schema.optional(IsoDate),
    /**
     * Work only (planner-tracker D-05): `true` follows the allocation before it, `false` anchors it
     * at its current start. Sent alone.
     */
    follows: Schema.optional(Schema.Boolean),
    confirmPast: Schema.optional(Schema.Boolean),
  }),
);
export type AllocationTermsChange = typeof AllocationTermsChange.Type;

/**
 * `removeAllocation` `scope` (D-21, AC-24): `allocation` (the default) removes the allocation
 * alone; `split` removes every part of its split the caller may see, in one save.
 */
export const AllocationRemovalScope = Schema.Literal('allocation', 'split');
export type AllocationRemovalScope = typeof AllocationRemovalScope.Type;

const VersionFromString = Schema.NumberFromString.pipe(
  Schema.int(),
  Schema.greaterThanOrEqualTo(1),
);

/** One part the Remove dialog listed, with the version it showed (D-21, ruling 2026-12-09). */
export const ListedSplitPart = Schema.Struct({ allocationId: Schema.UUID, version: Version });
export type ListedSplitPart = typeof ListedSplitPart.Type;

/** A listed part on the wire: `{allocationId}:{version}`. */
const ListedSplitPartFromString = Schema.transform(
  Schema.TemplateLiteralParser(Schema.UUID, ':', VersionFromString),
  ListedSplitPart,
  {
    strict: true,
    decode: ([allocationId, , version]) => ({ allocationId, version }),
    encode: ({ allocationId, version }) => [allocationId, ':', version] as const,
  },
);

/**
 * `removeAllocation` `parts` (D-21, ruling 2026-12-09): every part the dialog listed
 * (`listSplitParts`), the asked one included, comma-separated `{allocationId}:{version}`.
 */
export const ListedSplitParts = Schema.compose(
  Schema.split(','),
  Schema.Array(ListedSplitPartFromString).pipe(Schema.minItems(1)),
);

/**
 * `removeAllocation` query from this feature on: the version, the past confirmation as a query
 * string, and what to remove (`scope`, D-21). `scope=split` requires `parts`, the parts the dialog
 * listed with their versions; the api refuses with `scheduling.version_conflict` when the parts
 * the caller may see now differ from them in set or in any version. `parts` without
 * `scope=split` is refused.
 */
export const AllocationTermsRemovalQuery = Schema.Struct({
  version: VersionFromString,
  confirmPast: Schema.optional(Schema.transformLiterals(['true', true], ['false', false])),
  scope: Schema.optional(AllocationRemovalScope),
  parts: Schema.optional(ListedSplitParts),
}).pipe(
  Schema.filter((query) =>
    query.scope === 'split' && query.parts === undefined
      ? { path: ['parts'], message: 'scope=split needs the listed parts' }
      : query.scope !== 'split' && query.parts !== undefined
        ? { path: ['parts'], message: 'parts go with scope=split only' }
        : undefined,
  ),
);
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

/**
 * `removeAllocation` 200 from this feature on (D-05, AC-05): the chain pulled back behind it. With
 * scope `split`, the other parts removed are listed first, `removed` with `after` null (D-21).
 */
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
 * `estimate_not_positive`, `title_blank` and `title_too_long` are refused by the body schemas
 * first and reach a client only from the import (T11); `work_on_leave_project`: work booked on a
 * leave-type project; `end_date_on_work`: an end date sent for work, whose end is computed;
 * `detach_day_not_in_booking` (planner-tracker D-03, D-11): `detachDay` names no day of the
 * allocation.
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
  'end_date_on_work',
  'detach_day_not_in_booking',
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
