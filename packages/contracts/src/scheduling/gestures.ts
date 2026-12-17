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
 * OpenAPI `GestureStepKind` (D-14): move the start (estimate kept) or drag the right edge
 * (estimate). On the hour and quarter steps both take the run of the grabbed day (`date`,
 * planner-tracker D-11). `detach` (D-03) is kept as an alias of `move` with `date` (0.16.0).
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
   * Planner-tracker D-07, D-12 (contract 0.13.0, 0.16.0): the step saves the allocation (on the
   * hour and quarter steps: the grabbed day's run) laid out by the clock; left out = ordinary. On
   * those steps the place decides: by the clock when the run leaves the working window, ordinary
   * inside it, and the drop sends `byClock` either way. The weeks board keeps the mode.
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
  /**
   * The hour and quarter steps (planner-tracker D-11, 0.16.0): the day of the bar grabbed; the
   * gesture takes its run (its piece and the pieces glued to it through midnight). Left out: the
   * first run for a move, the last for a resize; a day it has no piece on (a stale view) takes the
   * whole booking. Ignored on the `week` step.
   */
  date: Schema.optional(IsoDate),
});
export type GestureStepsQuery = typeof GestureStepsQuery.Type;

const LayoutPreviewTerms = {
  startsOn: IsoDate,
  startsAtMinute: Schema.NumberFromString.pipe(Schema.compose(MinuteOfDay)),
  estimateMinutes: Schema.NumberFromString.pipe(Schema.compose(EstimateMinutes)),
  /**
   * Overtime D-01: preview the layout by the clock (`true`) or over the working window (`false`).
   * Left out: a create previews ordinary work (planner-tracker D-10, as the create defaults), a
   * change keeps the allocation's mode.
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
  /** Planner-tracker D-06, D-10 (contract 0.13.0): the save would lay it out by the clock. Left out = ordinary. */
  byClock: Schema.optional(Schema.Literal(true)),
  /**
   * Planner-tracker D-14 (contract 0.19.0): where its first piece starts — later than `startsAt`
   * when the start lies outside working time and the layout moves it. Absent = nothing laid out,
   * or an older api.
   */
  laidOutFrom: Schema.optional(AllocationInstant),
});
export type LayoutPreview = typeof LayoutPreview.Type;
export type LayoutPreviewEncoded = typeof LayoutPreview.Encoded;
