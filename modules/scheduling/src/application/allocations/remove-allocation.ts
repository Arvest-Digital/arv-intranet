import { Today } from '@arv/kernel';
import { Effect, Option } from 'effect';
import type { AllocationId } from '../../domain/allocation';
import {
  type AllocationWrite,
  removeLeave,
  removeWorkAllocation,
  splitPartsOf,
} from '../../domain/effort-allocation';
import {
  AllocationHasLoggedTime,
  AllocationNotFound,
  AllocationVersionConflict,
} from '../../domain/errors';
import { AllocationRepository, TimeEntryRepository } from '../ports';
import {
  failuresSeenBy,
  requireAllocationWriter,
  requireOwnWork,
  shiftedSeenBy,
  writerSeesUntil,
} from '../viewer';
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
  /**
   * The allocations it pulled back (work, AC-05) or reflowed (leave, AC-20), in queue order; with
   * scope `split`, the other parts it removed come first (`removed`, D-21).
   */
  readonly shifted: ReadonlyArray<AllocationWrite>;
}

/** One part the Remove dialog listed, with the version it showed (D-21, ruling 2026-12-09). */
export interface ListedPart {
  readonly id: AllocationId;
  readonly version: number;
}

/**
 * What a removal takes (D-21, AC-24): `allocation`, the one asked for; `split`, every part of its
 * split the remover may see (`splitPartsOf`), in one save, provided they are exactly the `parts`
 * the dialog listed, at the versions it showed (ruling 2026-12-09). An allocation never split,
 * whose other parts are gone, or leave: `split` removes just it.
 */
export type RemovalScope =
  | { readonly kind: 'allocation' }
  | { readonly kind: 'split'; readonly parts: ReadonlyArray<ListedPart> };

const ONE_ALLOCATION: RemovalScope = { kind: 'allocation' };

/** The parts the remover may see now are exactly those listed, each at its listed version. */
const sameParts = (
  current: ReadonlyArray<{ readonly id: AllocationId; readonly version: number }>,
  listed: ReadonlyArray<ListedPart>,
) => {
  const versions = new Map(listed.map((part) => [part.id as string, part.version]));
  return (
    versions.size === listed.length &&
    current.length === listed.length &&
    current.every((part) => versions.get(part.id) === part.version)
  );
};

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
 * - Scope `split` (D-21, AC-24): the other parts of its split go in the same save, each `removed`,
 *   the chain closing up behind each. The parts the remover may see, read under the lock, must be
 *   exactly the listed `parts` at their listed versions; a part added, gone or changed since →
 *   `AllocationChangedMeanwhile` with `id`'s current values, nothing removed (ruling 2026-12-09,
 *   as AC-07b). An owner removes, lists and compares only parts they may see: none wholly after an
 *   employment end hidden from them (resource-scheduling AC-22, own-schedule-editing AC-10).
 * - Under the person's lock, in one unit of work.
 */
export const removeAllocation = (
  id: AllocationId,
  version: number,
  confirmPast?: boolean,
  scope: RemovalScope = ONE_ALLOCATION,
) =>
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
                const until = writerSeesUntil(writer);
                const seen =
                  scope.kind === 'split'
                    ? splitPartsOf(queue.work, id).filter(
                        (part) => until === null || part.startsOn <= until,
                      )
                    : [];
                if (scope.kind === 'split' && !sameParts(seen, scope.parts)) {
                  return yield* new AllocationVersionConflict({
                    allocationId: id,
                    expectedVersion: version,
                    currentVersion: current.version,
                  });
                }
                const also = seen.filter((part) => part.id !== id).map((part) => part.id);
                // The fact outlives the plan (planner-tracker D-09): work with logged time stays.
                const logged = yield* (yield* TimeEntryRepository).summaries([id, ...also]);
                for (const [allocationId, summary] of logged) {
                  return yield* new AllocationHasLoggedTime({
                    allocationId,
                    loggedMinutes: summary.loggedMinutes,
                  });
                }
                const update = yield* removeWorkAllocation(
                  queue.work,
                  id,
                  version,
                  queue.context(),
                  also,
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
