import { Schema } from 'effect';
import { IsoDate } from '../org/values';
import { BoardCell, MyDayViewQuery, WeekMinutes } from './reads';
import { AllocationImpact } from './writes';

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
