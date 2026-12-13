import { Schema } from 'effect';
import { IsoDate } from '../org/values';
import {
  AllocationInstant,
  AllocationMove,
  AllocationOverflow,
  MinuteOfDay,
  Minutes,
} from './reads';
import { AllocationTermsRule, EstimateMinutes } from './writes';

// The gesture outcome table with ripple, per view scale (schedule-effort-allocations T07;
// docs/features/schedule-effort-allocations/contracts/openapi.yaml; ADR-0003). Served by T10 at
// `GET /scheduling/allocations/{id}/gesture-outcomes?kind=move|end&scale=week|day|quarter`. Read
// only: the drop is the ordinary `updateAllocation`. It replaced the stage 2 table of
// schedule-daily-view (ADR-0004), removed in T15.

/**
 * OpenAPI `GestureStepKind` (D-14): move the start (estimate kept), drag the right edge (estimate),
 * or detach one day of a booking over several days and move it (planner-tracker D-03; `date`).
 */
export const GestureStepKind = Schema.Literal('move', 'end', 'detach');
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
  /**
   * Planner-tracker D-07 (contract 0.13.0): the step saves the allocation laid out by the clock.
   * On an ordinary bar it means the drop turns it by-clock (a start outside the working window);
   * the drop then sends `byClock=true`. Left out = ordinary.
   */
  byClock: Schema.optional(Schema.Literal(true)),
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
  /** `kind=detach` only: the day to detach (planner-tracker D-03). No positions without it. */
  date: Schema.optional(IsoDate),
});
export type GestureStepsQuery = typeof GestureStepsQuery.Type;

const LayoutPreviewTerms = {
  startsOn: IsoDate,
  startsAtMinute: Schema.NumberFromString.pipe(Schema.compose(MinuteOfDay)),
  estimateMinutes: Schema.NumberFromString.pipe(Schema.compose(EstimateMinutes)),
  /**
   * Overtime D-01: preview the layout by the clock (`true`) or over the working window (`false`).
   * Left out: a create previews by the estimate (planner-tracker D-06, as the create defaults: by
   * the clock up to the person's usual window), a change keeps the allocation's mode.
   */
  byClock: Schema.optional(Schema.transformLiterals(['true', true], ['false', false])),
};

/**
 * `getLayoutPreview` query (schedule-effort-allocations AC-01; owner ruling 2026-12-03 on open
 * question 13): the form's start and estimate before saving — for a new allocation of a person on
 * a project, or for a change of one work allocation (`allocationId`; its person and project kept).
 */
export const LayoutPreviewQuery = Schema.Union(
  Schema.Struct({ allocationId: Schema.UUID, ...LayoutPreviewTerms }),
  Schema.Struct({ employeeId: Schema.UUID, projectId: Schema.UUID, ...LayoutPreviewTerms }),
);
export type LayoutPreviewQuery = typeof LayoutPreviewQuery.Type;

/**
 * OpenAPI `LayoutPreview` (AC-01): what saving the form would do, from the save's own layout and
 * reflow on the data as read: the allocation's start and computed end, every other allocation that
 * would move, whether it touches days before today (the save will ask to confirm) and any overflow.
 * A broken rule answers as the save does (`scheduling.invalid_allocation`, …).
 */
export const LayoutPreview = Schema.Struct({
  startsAt: AllocationInstant,
  endsAt: AllocationInstant,
  estimateMinutes: Minutes,
  shifted: Schema.Array(AllocationMove),
  touchesPast: Schema.Boolean,
  overflow: AllocationOverflow,
  /**
   * Planner-tracker D-06 (contract 0.13.0): the save would lay it out by the clock. For a create
   * without a mode, this is the mode its estimate chose. Left out = ordinary.
   */
  byClock: Schema.optional(Schema.Literal(true)),
});
export type LayoutPreview = typeof LayoutPreview.Type;
export type LayoutPreviewEncoded = typeof LayoutPreview.Encoded;
