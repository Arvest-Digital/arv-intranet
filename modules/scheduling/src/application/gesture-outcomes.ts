import { requirePermission, Today } from '@arv/kernel';
import { Effect, Either, Option } from 'effect';
import type { AllocationId, IsoDate } from '../domain/allocation';
import { changeLeave } from '../domain/effort-allocation';
import {
  AllocationNotFound,
  type BoardWindowOutOfRange,
  type DayWindowOutOfRange,
} from '../domain/errors';
import {
  type GestureKind,
  type GestureStep,
  type GestureWindow,
  leavePositions,
  refusedLeaveStep,
  stepOf,
  workGestureOutcomes,
} from '../domain/gesture-outcomes';
import type { Scale } from '../domain/layout';
import { EDIT_ALLOCATIONS } from '../permissions';
import { readQueue, withLeaveReflow } from './allocations/queue';
import { boardWindow } from './board';
import { DAY_VIEW_MAX_WEEKS, DAY_VIEW_WEEKS, dayWindow } from './day-view';
import { AllocationRepository } from './ports';

/** The gesture, the view's scale and its window (contract `GestureStepsQuery`). */
export interface GestureOutcomesQuery {
  readonly kind: GestureKind;
  readonly scale: Scale;
  readonly from?: IsoDate;
  readonly weeks?: number;
}

/** The outcome table of one gesture (contract `GestureStepTable`). */
export interface GestureOutcomeTable {
  readonly allocationId: AllocationId;
  /** Informational: the drop sends the version the bar showed (AC-17). */
  readonly version: number;
  readonly kind: GestureKind;
  readonly scale: Scale;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly positions: ReadonlyArray<GestureStep>;
}

/**
 * The window of each scale (ADR-0003 «Steps per view»): `week` is the weeks board's (1–12 weeks,
 * `BoardWindowOutOfRange`), `day` the week view's (1–4 weeks), `quarter` the timeline's one day
 * `from` (`weeks` absent or 1). Both day-based windows answer `DayWindowOutOfRange`.
 */
const windowOf = (
  today: IsoDate,
  query: GestureOutcomesQuery,
): Effect.Effect<GestureWindow, BoardWindowOutOfRange | DayWindowOutOfRange> => {
  switch (query.scale) {
    case 'week':
      return boardWindow(today, query.from, query.weeks);
    case 'day':
      return dayWindow(today, query.from, query.weeks ?? DAY_VIEW_WEEKS);
    case 'quarter': {
      const date = query.from ?? today;
      const weeks = query.weeks === undefined || query.weeks === 1 ? 1 : DAY_VIEW_MAX_WEEKS + 1;
      return dayWindow(today, date, weeks).pipe(Effect.as({ from: date, to: date }));
    }
  }
};

/**
 * Critical flow «gesture» (schedule-effort-allocations ADR-0003; AC-06, AC-08–AC-10): every
 * position one gesture on one allocation can reach in the view's window at its scale, computed
 * once at gesture start. Read only; the drop is `changeAllocation`, recomputed on fresh data.
 *
 * - Missing `scheduling:edit-allocations` → `PermissionDenied`, nothing read.
 * - A window outside its scale's limits → `BoardWindowOutOfRange` / `DayWindowOutOfRange`.
 * - Gone → `AllocationNotFound`.
 * - The person's queue, terms, holidays and close dates are read as the save reads them (without
 *   its lock), and each work position runs the save's command, so a position predicts the save
 *   exactly on the data it was computed from. Leave positions run the leave save and its reflow.
 * - Redaction as the board: positions name only work allocations (leave is never reflowed into
 *   `shifted`), so no leave type shows; edit-allocations sees employment ends.
 */
export const getGestureOutcomes = (id: AllocationId, query: GestureOutcomesQuery) =>
  Effect.gen(function* () {
    yield* requirePermission(EDIT_ALLOCATIONS);
    const today = yield* (yield* Today).date;
    const window = yield* windowOf(today, query);

    const found = yield* (yield* AllocationRepository).findAllocation(id);
    if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
    const queue = yield* readQueue(found.value.allocation.employeeId, today, [
      window.from,
      window.to,
    ]);
    const current = queue.all.find((a) => a.id === id);
    if (current === undefined) return yield* new AllocationNotFound({ allocationId: id });

    let positions: ReadonlyArray<GestureStep>;
    if (current.kind === 'work') {
      positions = workGestureOutcomes({
        queue: queue.work,
        allocation: current,
        kind: query.kind,
        scale: query.scale,
        window,
        ctx: queue.context(),
      });
    } else {
      const project = queue.projects.get(current.projectId);
      // The queue reads the project of every allocation it holds.
      if (project === undefined) return yield* Effect.dieMessage(`project of ${id} not read`);
      const ctx = queue.leaveContext(project);
      positions = leavePositions(current, query.kind, window, queue.calendar).map((position) => {
        const changed = changeLeave(
          current,
          current.version,
          { startsOn: position.startsOn, endsOn: position.endsOn },
          ctx,
        );
        if (Either.isRight(changed)) {
          const aimed = {
            start: { date: position.startsOn, minute: 0 },
            end: { date: position.endsOn, minute: 1440 },
          };
          return stepOf(position.steps, id, withLeaveReflow(queue, changed.right), aimed);
        }
        // The leave's own version is sent, so it never conflicts.
        if (changed.left._tag === 'AllocationVersionConflict') throw changed.left;
        return refusedLeaveStep(position, changed.left);
      });
    }

    const table: GestureOutcomeTable = {
      allocationId: current.id,
      version: current.version,
      kind: query.kind,
      scale: query.scale,
      from: window.from,
      to: window.to,
      positions,
    };
    return table;
  });
