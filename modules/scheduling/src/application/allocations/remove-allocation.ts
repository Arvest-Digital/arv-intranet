import { Today } from '@arv/kernel';
import { Effect, Option } from 'effect';
import type { AllocationId } from '../../domain/allocation';
import {
  type AllocationWrite,
  removeLeave,
  removeWorkAllocation,
} from '../../domain/effort-allocation';
import { AllocationNotFound } from '../../domain/errors';
import { AllocationRepository } from '../ports';
import { failuresSeenBy, requireAllocationWriter, requireOwnWork, shiftedSeenBy } from '../viewer';
import { withCurrentValues } from './conflict';
import { changedBy, loadProject } from './context';
import {
  inUnitOfWork,
  loadQueue,
  requirePastConfirmation,
  storeWrites,
  withLeaveReflow,
} from './queue';

/** What a removal did (contract `AllocationRemovalResult`). */
export interface AllocationRemoved {
  readonly allocationId: AllocationId;
  /** The allocations it pulled back (work, AC-05) or reflowed (leave, AC-20), in queue order. */
  readonly shifted: ReadonlyArray<AllocationWrite>;
}

/**
 * Removes an allocation whole, past days included (schedule-effort-allocations AC-05, AC-06,
 * AC-17, AC-20). Its `removed` history entry is written by the remover and outlives it.
 *
 * - `requireAllocationWriter` first: a planner removes anyone's work and leave; an owner only their
 *   own work. A foreign, missing or leave allocation → `PermissionDenied` for an owner, before any
 *   version or past check (own-schedule-editing AC-05, AC-07, AC-08).
 * - Gone → `AllocationNotFound`; stale `version` → `AllocationChangedMeanwhile` (AC-17).
 * - Project closed before today → `ProjectClosed` (resource-scheduling AC-11).
 * - Work: the contiguous chain behind it is pulled back (`shifted`, AC-05). Removing one that ran
 *   before today, or pulling one back that did, → `PastChangeNeedsConfirmation` unless
 *   `confirmPast` (D-09, AC-06).
 * - Leave: the person's work is reflowed into the freed days from today on (D-07, D-08, D-11),
 *   `reflowed`. Removing leave that covered days before today → `PastChangeNeedsConfirmation`
 *   unless `confirmPast` (ADR-0003 «Drop», 2026-11-28).
 * - Under the person's lock, in one unit of work.
 */
export const removeAllocation = (id: AllocationId, version: number, confirmPast?: boolean) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    const actor = yield* changedBy;
    const today = yield* (yield* Today).date;
    const allocations = yield* AllocationRepository;

    return yield* inUnitOfWork(
      Effect.gen(function* () {
        const found = yield* allocations.findAllocation(id);
        yield* requireOwnWork(writer, found);
        if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
        const queue = yield* loadQueue(found.value.allocation.employeeId, today, []);
        const current = queue.all.find((a) => a.id === id);
        if (current === undefined) return yield* new AllocationNotFound({ allocationId: id });

        const writes =
          current.kind === 'work'
            ? yield* Effect.gen(function* () {
                const update = yield* removeWorkAllocation(
                  queue.work,
                  id,
                  version,
                  queue.context(),
                );
                yield* requirePastConfirmation(update, confirmPast);
                yield* storeWrites(queue, update.writes, actor);
                return update.writes;
              })
            : yield* Effect.gen(function* () {
                const project = yield* loadProject(current.projectId);
                const update = withLeaveReflow(
                  queue,
                  yield* removeLeave(current, version, {
                    today,
                    projectCloseDate: project.closeDate,
                  }),
                );
                yield* requirePastConfirmation(update, confirmPast);
                yield* storeWrites(queue, update.writes, actor);
                return update.writes;
              });
        const removed: AllocationRemoved = {
          allocationId: id,
          shifted: writes.filter((w) => w.allocationId !== id),
        };
        return removed;
      }).pipe(Effect.catchTag('AllocationVersionConflict', withCurrentValues(id))),
    ).pipe(failuresSeenBy(writer), Effect.map(shiftedSeenBy(writer)));
  });
