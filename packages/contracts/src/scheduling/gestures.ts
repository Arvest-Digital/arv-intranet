import { Schema } from 'effect';
import { IsoDate } from '../org/values';
import {
  AllocationInstant,
  AllocationMove,
  AllocationOverflow,
  BoardCell,
  Minutes,
  MyDayViewQuery,
  WeekMinutes,
} from './reads';
import { AllocationImpact, AllocationTermsRule } from './writes';

// The stage 2 gesture outcome table (openapi.yaml `getGestureOutcomes`; schedule-daily-view
// AC-13–AC-16, AC-19; ADR-0004). Read only: the drop is the ordinary `updateAllocation`.

/** OpenAPI `GestureKind`: move the whole allocation, or drag its start or end edge. */
export const GestureKind = Schema.Literal('move', 'start-edge', 'end-edge');
export type GestureKind = typeof GestureKind.Type;

/**
 * OpenAPI `GestureRefusal` (AC-14, AC-16): the code and rules the drop would answer at this
 * position, and the last date the resource or the project can be allocated.
 */
export const GestureRefusal = Schema.Struct({
  code: Schema.Literal(
    'scheduling.past_not_rewritable',
    'scheduling.outside_employment_period',
    'scheduling.past_project_close_date',
    'scheduling.project_closed',
  ),
  rules: Schema.Array(
    Schema.Literal(
      'starts_before_today',
      'ends_before_today',
      'outside_employment_period',
      'past_project_close_date',
    ),
  ),
  lastBookableDate: Schema.NullOr(IsoDate),
});
export type GestureRefusal = typeof GestureRefusal.Type;

/** OpenAPI `GestureOutcome`: one reachable position; exactly one of `impact` and `refusal` is set. */
export const GestureOutcome = Schema.Struct({
  /** Signed working-day steps from the current position. */
  steps: Schema.Int,
  startsOn: IsoDate,
  endsOn: IsoDate,
  /** The resource's figures for each affected week after letting go; empty when refused. */
  weeks: Schema.Array(BoardCell),
  /** The moved allocation's own minutes in each affected week (AC-19); empty when refused. */
  minutesPerWeek: Schema.Array(WeekMinutes),
  impact: Schema.NullOr(AllocationImpact),
  refusal: Schema.NullOr(GestureRefusal),
});
export type GestureOutcome = typeof GestureOutcome.Type;

/** `getGestureOutcomes` 200: the table for one allocation, gesture kind and day window. */
export const GestureOutcomeTable = Schema.Struct({
  allocationId: Schema.UUID,
  /**
   * The version the table was computed at. The drop does not send it back: it sends the version
   * the board showed, so a change saved before the gesture started is refused too (AC-17).
   */
  version: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
  kind: GestureKind,
  from: IsoDate,
  to: IsoDate,
  positions: Schema.Array(GestureOutcome),
});
export type GestureOutcomeTable = typeof GestureOutcomeTable.Type;
export type GestureOutcomeTableEncoded = typeof GestureOutcomeTable.Encoded;

/** `getGestureOutcomes` query: the gesture kind and the day view's window (`WindowFrom`, `DayWindowWeeks`). */
export const GestureOutcomesQuery = Schema.Struct({ kind: GestureKind, ...MyDayViewQuery.fields });
export type GestureOutcomesQuery = typeof GestureOutcomesQuery.Type;

// ───────────── schedule-effort-allocations (T07): outcome table with ripple, per view scale ─────────────
// docs/features/schedule-effort-allocations/contracts/openapi.yaml; ADR-0003. Served by T10 at
// `GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter`. Sits
// beside the stage 2 table above until T10 / T15 move over and remove it.

/** OpenAPI `GestureStepKind` (D-14): move the start (estimate kept), or drag the right edge (estimate). */
export const GestureStepKind = Schema.Literal('move', 'end');
export type GestureStepKind = typeof GestureStepKind.Type;

/**
 * OpenAPI `GestureScale` (D-13, ADR-0003 «Steps per view»): `week` = one working day (weeks board),
 * `day` = one working hour (week view), `quarter` = 15 working minutes (day timeline).
 */
export const GestureScale = Schema.Literal('week', 'day', 'quarter');
export type GestureScale = typeof GestureScale.Type;

/**
 * OpenAPI `GestureStepRefusal`: what the drop would refuse at this step — the period rules kept for
 * the edited allocation (employment period, project open at the start) and a closed project. The
 * past is not refused any more: it is confirmed (`touchesPast`, D-09).
 */
export const GestureStepRefusal = Schema.Struct({
  code: Schema.Literal(
    'scheduling.outside_employment_period',
    'scheduling.past_project_close_date',
    'scheduling.project_closed',
  ),
  rules: Schema.Array(AllocationTermsRule),
  lastBookableDate: Schema.NullOr(IsoDate),
});
export type GestureStepRefusal = typeof GestureStepRefusal.Type;

/**
 * OpenAPI `GestureStepOutcome` (AC-09, AC-10, D-16): the allocation after letting go at this step,
 * every other allocation of the person that would move (`shifted`, D-05, D-06), whether the change
 * touches days before today (`touchesPast`: the drop asks to confirm, AC-06) and whether the
 * allocation would run past a limit (`overflow`: saved, marked needs attention, AC-08).
 * `estimateMinutes` is null for leave, which drags by whole days (D-11).
 */
export const GestureStepOutcome = Schema.Struct({
  /** Signed steps of the scale from the current position. */
  steps: Schema.Int,
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
  estimateMinutes: Schema.NullOr(Minutes),
  shifted: Schema.Array(AllocationMove),
  touchesPast: Schema.Boolean,
  overflow: AllocationOverflow,
  refusal: Schema.NullOr(GestureStepRefusal),
});
export type GestureStepOutcome = typeof GestureStepOutcome.Type;

/** `getGestureOutcomes` 200 from this feature on: the table for one allocation, kind, scale and window. */
export const GestureStepTable = Schema.Struct({
  allocationId: Schema.UUID,
  /** Informational: the drop sends the version the bar showed (AC-17). */
  version: Schema.Int.pipe(Schema.greaterThanOrEqualTo(1)),
  kind: GestureStepKind,
  scale: GestureScale,
  from: IsoDate,
  to: IsoDate,
  positions: Schema.Array(GestureStepOutcome),
});
export type GestureStepTable = typeof GestureStepTable.Type;
export type GestureStepTableEncoded = typeof GestureStepTable.Encoded;

/**
 * `getGestureOutcomes` query from this feature on: kind, scale and the view's window. `weeks` is a
 * whole number; its range per scale is the server's rule (`scheduling.window_out_of_range`).
 */
export const GestureStepsQuery = Schema.Struct({
  kind: GestureStepKind,
  scale: GestureScale,
  from: Schema.optional(IsoDate),
  weeks: Schema.optional(Schema.NumberFromString.pipe(Schema.int())),
});
export type GestureStepsQuery = typeof GestureStepsQuery.Type;
