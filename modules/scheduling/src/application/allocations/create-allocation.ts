import { type EmployeeId, type ProjectId, Today } from '@arv/kernel';
import { Effect } from 'effect';
import type { IsoDate } from '../../domain/allocation';
import { createWorkAllocation } from '../../domain/effort-allocation';
import { byClockByEstimate } from '../../domain/work-calendar';
import {
  failuresSeenBy,
  requireAllocationWriter,
  requireOwnCreate,
  shiftedSeenBy,
} from '../viewer';
import { changedBy, loadProject } from './context';
import {
  type AllocationSaved,
  inUnitOfWork,
  loadQueue,
  requirePastConfirmation,
  reread,
  storeNewWrites,
} from './queue';

/** A new work allocation as the form sends it (contract `AllocationTerms`, BRIEF D-01, D-18). */
export interface AllocationCreateInput {
  readonly employeeId: EmployeeId;
  readonly projectId: ProjectId;
  readonly startsOn: IsoDate;
  /** Minutes from midnight, on a 15-minute step. */
  readonly startsAtMinute: number;
  /** On a 15-minute step, above 0. */
  readonly estimateMinutes: number;
  readonly title: string | null;
  /**
   * Laid out by the clock (overtime D-01, D-09): in clock time from its start, past 24:00 on from
   * 00:00 of the next open day; `false` = ordinary work over the working window. Left out = by
   * the estimate (planner-tracker D-06): by the clock when it fits the person's usual window.
   */
  readonly byClock?: boolean;
  /** The user saw what a create touching days before today moves, and confirms it (AC-06). */
  readonly confirmPast?: boolean;
}

/**
 * Creates a work allocation by start + estimate in the person's queue (schedule-effort-allocations
 * AC-01, AC-03, AC-04, AC-06, AC-17, AC-18).
 *
 * - `requireAllocationWriter` first: a planner (edit-allocations) books anyone; an owner only
 *   themselves on a project they are a member of (own-schedule-editing AC-03, AC-04). Anyone else
 *   → `PermissionDenied`, nothing written.
 * - Unknown project or person → `ProjectNotFound` / `EmployeeRecordNotFound`.
 * - Project closed before today → `ProjectClosed`; every broken rule → `AllocationTermsRulesBroken`
 *   (15-minute steps, start inside the employment period and not after the close date, a
 *   leave-type project `work_on_leave_project`).
 * - Under the person's lock, inside one unit of work: lays it out from its start, splits the
 *   allocation the start falls inside (D-06) and pushes the contiguous chain behind it (D-04, D-05).
 * - A result touching days before today → `PastChangeNeedsConfirmation` listing every allocation
 *   it writes, unless `confirmPast` (D-09; create is treated like change and remove — the owner has
 *   not ruled on create, T08 notes). No overbooking or time-overlap confirmation (D-16, AC-18).
 * - Otherwise stores every write with its version bumped and one history entry each (`created`,
 *   `split`, `shifted`), stamped with the actor.
 */
export const createAllocation = (input: AllocationCreateInput) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    yield* requireOwnCreate(writer, input);
    const actor = yield* changedBy;
    const today = yield* (yield* Today).date;

    return yield* inUnitOfWork(
      Effect.gen(function* () {
        const project = yield* loadProject(input.projectId);
        const queue = yield* loadQueue(input.employeeId, today, [input.startsOn], [project]);
        const ctx = queue.context();
        const update = yield* createWorkAllocation(
          queue.work,
          {
            projectId: input.projectId,
            isLeaveProject: project.type === 'leave',
            startsOn: input.startsOn,
            startsAtMinute: input.startsAtMinute,
            estimateMinutes: input.estimateMinutes,
            title: input.title,
            byClock: input.byClock ?? byClockByEstimate(input.estimateMinutes, ctx.calendar),
          },
          ctx,
        );
        yield* requirePastConfirmation(update, input.confirmPast);
        yield* storeNewWrites(queue, update.writes, actor);
        // The aggregate puts the created allocation first.
        const [own, ...shifted] = update.writes;
        if (own === undefined) return yield* Effect.dieMessage('a create wrote nothing');
        const saved: AllocationSaved = { stored: yield* reread(own.allocationId), shifted };
        return saved;
      }),
    ).pipe(failuresSeenBy(writer), Effect.map(shiftedSeenBy(writer)));
  });
