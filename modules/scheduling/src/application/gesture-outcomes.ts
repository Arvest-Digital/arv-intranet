import { Today } from '@arv/kernel';
import { Effect, Either, Option } from 'effect';
import type { AllocationId, IsoDate } from '../domain/allocation';
import { addDays } from '../domain/capacity';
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
import { stepUntil } from '../domain/visibility';
import { readQueue, withLeaveReflow } from './allocations/queue';
import { boardWindow } from './board';
import { DAY_VIEW_MAX_WEEKS, DAY_VIEW_WEEKS, dayWindow } from './day-view';
import { AllocationRepository } from './ports';
import { requireAllocationWriter, requireOwnWork, writerSeesUntil } from './viewer';

/**
 * The gesture as the contract names it (`GestureStepKind`): `detach` (planner-tracker D-03) is now
 * a move of the run of `date` (D-11), kept so no client breaks.
 */
export type GestureQueryKind = GestureKind | 'detach';

/** The gesture, the view's scale and its window (contract `GestureStepsQuery`). */
export interface GestureOutcomesQuery {
  readonly kind: GestureQueryKind;
  readonly scale: Scale;
  readonly from?: IsoDate;
  readonly weeks?: number;
  /**
   * The hour and quarter steps: the day of the bar grabbed, whose run the gesture takes
   * (planner-tracker D-11). Left out: the first run for a move, the last for a resize.
   */
  readonly date?: IsoDate;
}

/** The outcome table of one gesture (contract `GestureStepTable`). */
export interface GestureOutcomeTable {
  readonly allocationId: AllocationId;
  /** Informational: the drop sends the version the bar showed (AC-17). */
  readonly version: number;
  readonly kind: GestureQueryKind;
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
 * How far leave reaches on the one-day timeline, in calendar days each way (owner ruling
 * 2026-12-03 on open question 5, ADR-0003 «Leave on the timeline»). Leave moves by whole working
 * days, so a window of one day would list no position for a one-day leave: its table covers a week
 * to each side instead. The pointer steps it one working day past the day's edge; the keys go on.
 */
export const TIMELINE_LEAVE_REACH_DAYS = 7;

const leaveWindowOf = (scale: Scale, window: GestureWindow): GestureWindow =>
  scale === 'quarter'
    ? {
        from: addDays(window.from, -TIMELINE_LEAVE_REACH_DAYS),
        to: addDays(window.to, TIMELINE_LEAVE_REACH_DAYS),
      }
    : window;

/**
 * Critical flow «gesture» (schedule-effort-allocations ADR-0003; AC-06, AC-08–AC-10): every
 * position one gesture on one allocation can reach in the view's window at its scale, computed
 * once at gesture start. Read only; the drop is `changeAllocation`, recomputed on fresh data.
 *
 * - `requireAllocationWriter` first: a planner asks for anyone's work and leave; an owner only for
 *   their own work. A foreign, missing or leave allocation → `PermissionDenied` for an owner
 *   (own-schedule-editing AC-07, AC-08).
 * - A window outside its scale's limits → `BoardWindowOutOfRange` / `DayWindowOutOfRange`.
 * - Gone → `AllocationNotFound`.
 * - The person's queue, terms, holidays and close dates are read as the save reads them (without
 *   its lock), and each work position runs the save's command, so a position predicts the save
 *   exactly on the data it was computed from. Leave positions run the leave save and its reflow.
 * - Redaction as the board: positions name only work allocations (leave is never reflowed into
 *   `shifted`), so no leave type shows; edit-allocations sees employment ends. An owner who may not
 *   see theirs gets no position starting after it, ends and moves cut at it, no mark past it and no
 *   last bookable day in a refusal (own-schedule-editing AC-10, `stepUntil`); an allocation wholly
 *   after it is `PermissionDenied`, as if missing.
 * - Leave on the `quarter` scale is served over `TIMELINE_LEAVE_REACH_DAYS` each side of the day.
 */
export const getGestureOutcomes = (id: AllocationId, query: GestureOutcomesQuery) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    const today = yield* (yield* Today).date;
    const window = yield* windowOf(today, query);
    // Read wide enough for leave on the timeline; work keeps the view's window.
    const leaveWindow = leaveWindowOf(query.scale, window);

    const found = yield* (yield* AllocationRepository).findAllocation(id);
    yield* requireOwnWork(writer, found);
    if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
    const queue = yield* readQueue(found.value.allocation.employeeId, today, [
      leaveWindow.from,
      leaveWindow.to,
    ]);
    const current = queue.all.find((a) => a.id === id);
    if (current === undefined) return yield* new AllocationNotFound({ allocationId: id });

    let positions: ReadonlyArray<GestureStep>;
    let served = window;
    if (current.kind === 'work') {
      positions = workGestureOutcomes({
        queue: queue.work,
        allocation: current,
        kind: query.kind === 'detach' ? 'move' : query.kind,
        scale: query.scale,
        window,
        ctx: queue.context(),
        ...(query.date === undefined ? {} : { day: query.date }),
      });
    } else {
      const project = queue.projects.get(current.projectId);
      // The queue reads the project of every allocation it holds.
      if (project === undefined) return yield* Effect.dieMessage(`project of ${id} not read`);
      const ctx = queue.leaveContext(project);
      served = leaveWindow;
      // Leave is whole days with no run to detach (D-11, D-03).
      const leaveKind = query.kind === 'detach' ? null : query.kind;
      const reachable =
        leaveKind === null ? [] : leavePositions(current, leaveKind, served, queue.calendar);
      positions = reachable.map((position) => {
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

    const seen = stepUntil(writerSeesUntil(writer));
    const table: GestureOutcomeTable = {
      allocationId: current.id,
      version: current.version,
      kind: query.kind,
      scale: query.scale,
      from: served.from,
      to: served.to,
      positions: positions.flatMap((position) => {
        const step = seen(position);
        return step === null ? [] : [step];
      }),
    };
    return table;
  });
