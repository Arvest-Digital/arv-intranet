import { requirePermission, Today } from '@arv/kernel';
import { Effect, Option } from 'effect';
import { type AllocationId, addDays, type IsoDate } from '../domain/allocation';
import {
  AllocationNotFound,
  type AllocationRulesBroken,
  type ProjectClosed,
} from '../domain/errors';
import {
  type GestureKind,
  type GesturePosition,
  type GestureWeek,
  gestureOutcomes,
} from '../domain/gesture-outcomes';
import { EDIT_ALLOCATIONS } from '../permissions';
import {
  bookingContext,
  type ImpactDetails,
  impactDetails,
  loadProject,
  loadResource,
  loadSchedule,
  weeksAround,
} from './allocations/context';
import { DAY_VIEW_WEEKS, dayWindow } from './day-view';
import { AllocationRepository } from './ports';

/** The gesture and the day window it runs in (openapi.yaml `getGestureOutcomes` query). */
export interface GestureOutcomesQuery {
  readonly kind: GestureKind;
  readonly from?: IsoDate;
  readonly weeks?: number;
}

/** One reachable position: allowed with its impact, or refused with the drop's reason. */
export interface GestureOutcomeView extends GesturePosition {
  /** The affected weeks after letting go here; empty when refused. */
  readonly weeks: ReadonlyArray<GestureWeek>;
  /** What letting go here makes worse; empty lists save without a confirmation. Null when refused. */
  readonly impact: ImpactDetails | null;
  readonly refusal: AllocationRulesBroken | ProjectClosed | null;
}

export interface GestureOutcomeTable {
  readonly allocationId: AllocationId;
  /** The version the table was computed at; the drop sends it back (AC-17). */
  readonly version: number;
  readonly kind: GestureKind;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly positions: ReadonlyArray<GestureOutcomeView>;
}

const daysBetween = (from: IsoDate, to: IsoDate): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/**
 * Critical flow 3, flow 9: every position one gesture on one allocation can reach in the day
 * window, computed once at gesture start (schedule-daily-view AC-13–AC-16, AC-19; ADR-0004).
 * Read only; the drop is `changeAllocation`, recomputed on fresh data.
 *
 * - Missing `scheduling:edit-allocations` → `PermissionDenied`, nothing read (AC-18).
 * - A window of more than 4 weeks or outside the board's limits → `DayWindowOutOfRange` (AC-03).
 * - Gone → `AllocationNotFound`.
 * - Redaction (QG-2): edit-allocations sees employment ends, so nothing is cut at one. The table
 *   names projects only of work allocations (leave has no interval and is named by no list), so a
 *   leave type never shows; the moved allocation is named by id only.
 * - The resource's holidays and other allocations are read over the window plus the allocation's
 *   length on each side, so every position is stepped and judged on real working days.
 */
export const getGestureOutcomes = (id: AllocationId, query: GestureOutcomesQuery) =>
  Effect.gen(function* () {
    yield* requirePermission(EDIT_ALLOCATIONS);
    const today = yield* (yield* Today).date;
    const window = yield* dayWindow(today, query.from, query.weeks ?? DAY_VIEW_WEEKS);

    const allocations = yield* AllocationRepository;
    const found = yield* allocations.findById(id);
    if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
    const { allocation } = found.value;

    const startsOn = allocation.segments[0].startsOn;
    const endsOn = allocation.segments[allocation.segments.length - 1]?.endsOn ?? startsOn;
    // A move shifts the whole span; holidays on the way can stretch it, so leave room for both.
    const pad = 2 * daysBetween(startsOn, endsOn) + 28;
    const span = weeksAround([
      addDays(window.from, -pad),
      addDays(window.to, pad),
      startsOn,
      endsOn,
    ]);

    const project = yield* loadProject(allocation.projectId);
    const facts = yield* loadResource(allocation.employeeId, span);
    const schedule = yield* loadSchedule(allocation.employeeId, span, facts, id);

    const positions = gestureOutcomes({
      allocation,
      kind: query.kind,
      window: { from: window.from, to: window.to },
      schedule,
      holidays: facts.holidays,
      ctx: bookingContext(today, facts, project),
    }).map(
      (outcome): GestureOutcomeView =>
        outcome._tag === 'Allowed'
          ? {
              steps: outcome.steps,
              startsOn: outcome.startsOn,
              endsOn: outcome.endsOn,
              weeks: outcome.weeks,
              impact: impactDetails(outcome.impact),
              refusal: null,
            }
          : {
              steps: outcome.steps,
              startsOn: outcome.startsOn,
              endsOn: outcome.endsOn,
              weeks: [],
              impact: null,
              refusal: outcome.reason,
            },
    );
    const table: GestureOutcomeTable = {
      allocationId: allocation.id,
      version: allocation.version,
      kind: query.kind,
      from: window.from,
      to: window.to,
      positions,
    };
    return table;
  });
