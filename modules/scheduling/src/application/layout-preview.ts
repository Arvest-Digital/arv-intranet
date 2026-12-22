import { type EmployeeId, type ProjectId, Today } from '@arv/kernel';
import { Effect, Option } from 'effect';
import type { AllocationId, IsoDate } from '../domain/allocation';
import {
  changeWorkAllocation,
  createWorkAllocation,
  type LayoutPiece,
  type QueueUpdate,
  type WorkAllocation,
} from '../domain/effort-allocation';
import { AllocationNotFound } from '../domain/errors';
import { endOf, type GestureStep, startOf, stepOf } from '../domain/gesture-outcomes';
import type { Instant } from '../domain/layout';
import { stepUntil } from '../domain/visibility';
import { loadProject } from './allocations/context';
import { readQueue } from './allocations/queue';
import { AllocationRepository } from './ports';
import {
  type AllocationWriter,
  failuresSeenBy,
  requireAllocationWriter,
  requireOwnCreate,
  requireOwnWork,
  writerSeesUntil,
} from './viewer';

/** The form's terms before saving (contract `LayoutPreviewQuery`). */
export type LayoutPreviewInput = {
  readonly startsOn: IsoDate;
  readonly startsAtMinute: number;
  readonly estimateMinutes: number;
  /**
   * Laid out by the clock (overtime D-01). Left out: a create previews by the estimate
   * (planner-tracker D-06, as the create defaults), a change keeps the allocation's mode.
   */
  readonly byClock?: boolean;
} & (
  | { readonly employeeId: EmployeeId; readonly projectId: ProjectId }
  /** A change of this work allocation: its person and project are kept. */
  | { readonly allocationId: AllocationId }
);

/** What saving would do (contract `LayoutPreview`): the step the gesture table would list here. */
export type LayoutPreview = Pick<
  GestureStep,
  'start' | 'end' | 'estimateMinutes' | 'shifted' | 'touchesPast' | 'overflow' | 'byClock'
> & {
  /**
   * Where its first piece starts: later than `start` when the start lies outside working time and
   * the layout moves it (planner-tracker D-14). Null when nothing could be laid out.
   */
  readonly laidOutFrom: Instant | null;
};

/** Where `allocation`'s first piece starts, as laid out; null with no piece. */
const firstPieceOf = (allocation: { readonly pieces: ReadonlyArray<LayoutPiece> } | undefined) => {
  const first = allocation?.pieces[0];
  return first === undefined ? null : { date: first.date, minute: first.startsAtMinute };
};

/**
 * The computed end of the allocation form before saving (schedule-effort-allocations AC-01; owner
 * ruling 2026-12-03 on open question 13). Read only, no lock: the person's queue as the save reads
 * it, run through the save's own command (`createWorkAllocation` / `changeWorkAllocation`), so the
 * preview predicts the save exactly on the data it was computed from.
 *
 * - `requireAllocationWriter` first. A planner previews as before. An owner previews a change of
 *   their own work allocation only (foreign, missing or leave → `PermissionDenied`), and a create
 *   only for themselves on a project they are a member of (own-schedule-editing AC-04, AC-07).
 * - Unknown person or project → `EmployeeRecordNotFound` / `ProjectNotFound`; an `allocationId`
 *   that is gone or is leave → `AllocationNotFound`.
 * - An owner who may not see their employment end sees nothing after it (own-schedule-editing
 *   AC-10): the end and what moves are cut there, nothing is marked past it, and a period refusal
 *   names no last bookable day (`stepUntil`, `failuresSeenBy`).
 * - Broken rules and a closed project answer as the save does (`AllocationTermsRulesBroken`,
 *   `ProjectClosed`). A change is previewed at the allocation's current version, so it never
 *   conflicts; the save still checks the version the form was opened at (AC-17).
 */
export const previewLayout = (input: LayoutPreviewInput) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    const preview = yield* computePreview(writer, input).pipe(failuresSeenBy(writer));
    const seen = stepUntil(writerSeesUntil(writer))(preview);
    // A start after a hidden employment end is refused by the period rule before this.
    if (seen === null) return yield* Effect.dieMessage('a preview past the employment end');
    return seen;
  });

const computePreview = (writer: AllocationWriter, input: LayoutPreviewInput) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;

    if ('allocationId' in input) {
      const id = input.allocationId;
      const found = yield* (yield* AllocationRepository).findAllocation(id);
      yield* requireOwnWork(writer, found);
      if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
      const queue = yield* readQueue(found.value.allocation.employeeId, today, [input.startsOn]);
      const current = queue.work.find((a) => a.id === id);
      if (current === undefined) return yield* new AllocationNotFound({ allocationId: id });
      const update = yield* changeWorkAllocation(
        queue.work,
        id,
        current.version,
        {
          startsOn: input.startsOn,
          startsAtMinute: input.startsAtMinute,
          estimateMinutes: input.estimateMinutes,
          ...(input.byClock === undefined ? {} : { byClock: input.byClock }),
        },
        queue.context(),
      ).pipe(Effect.catchTag('AllocationVersionConflict', (e) => Effect.die(e)));
      return previewOf(id, update, current);
    }

    yield* requireOwnCreate(writer, input);
    const project = yield* loadProject(input.projectId);
    const queue = yield* readQueue(input.employeeId, today, [input.startsOn], [project]);
    const ctx = queue.context();
    const update = yield* createWorkAllocation(
      queue.work,
      {
        projectId: input.projectId,
        isLeaveProject: project.type === 'leave',
        startsOn: input.startsOn,
        startsAtMinute: input.startsAtMinute,
        estimateMinutes: input.estimateMinutes,
        title: null,
        // A create without a mode previews ordinary work, as the create defaults (D-10).
        byClock: input.byClock ?? false,
      },
      ctx,
    );
    // The aggregate puts the created allocation first.
    const own = update.writes[0];
    if (own === undefined) return yield* Effect.dieMessage('a create wrote nothing');
    return previewOf(own.allocationId, update, null);
  });

/**
 * The preview of `update` for allocation `id`. A change to the values it already has writes
 * nothing: it then stays where it is (`current`). A change that joins it into the part of its
 * split before it (D-20, AC-23) previews that part, as the save answers it; its own removal is
 * listed with what else moves.
 */
const previewOf = (
  id: string,
  update: QueueUpdate,
  current: WorkAllocation | null,
): LayoutPreview => {
  const joinedInto = update.writes.find((w) => w.allocationId === id)?.history.joinedInto ?? null;
  if (joinedInto !== null) {
    const kept = stepOf(0, joinedInto, update, {
      start: { date: '' as IsoDate, minute: 0 },
      end: { date: '' as IsoDate, minute: 0 },
    });
    // The kept part's whole estimate, as the save answers it: `stepOf` leaves out siblings joined
    // into the step's own allocation, and here the joined sibling is the previewed one.
    const keptAfter = update.writes.find((w) => w.allocationId === joinedInto)?.after;
    return {
      laidOutFrom: firstPieceOf(keptAfter?.kind === 'work' ? keptAfter : undefined),
      start: kept.start,
      end: kept.end,
      estimateMinutes:
        keptAfter?.kind === 'work' ? keptAfter.estimateMinutes : kept.estimateMinutes,
      shifted: kept.shifted,
      touchesPast: kept.touchesPast,
      overflow: kept.overflow,
      byClock: kept.byClock,
    };
  }
  const step = stepOf(
    0,
    id,
    update,
    current === null
      ? { start: { date: '' as IsoDate, minute: 0 }, end: { date: '' as IsoDate, minute: 0 } }
      : { start: startOf(current), end: endOf(current), byClock: current.byClock },
  );
  const ownAfter = update.writes.find((w) => w.allocationId === id)?.after;
  return {
    laidOutFrom: firstPieceOf(
      ownAfter?.kind === 'work'
        ? ownAfter
        : ownAfter === undefined
          ? (current ?? undefined)
          : undefined,
    ),
    start: step.start,
    end: step.end,
    estimateMinutes: step.estimateMinutes ?? current?.estimateMinutes ?? null,
    shifted: step.shifted,
    touchesPast: step.touchesPast,
    overflow: step.overflow,
    byClock: step.byClock,
  };
};
