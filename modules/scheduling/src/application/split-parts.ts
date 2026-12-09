import { Effect, Option } from 'effect';
import type { AllocationId } from '../domain/allocation';
import { splitPartsOf, WorkAllocation } from '../domain/effort-allocation';
import { AllocationNotFound } from '../domain/errors';
import { AllocationRepository } from './ports';
import { requireAllocationWriter, requireOwnWork, writerSeesUntil } from './viewer';

/** The parts of one split as the Remove dialog lists them (schedule-effort-allocations D-21). */
export interface SplitParts {
  readonly allocationId: AllocationId;
  /**
   * Every part of the split the asked allocation belongs to, itself included, in time order; each
   * cut at an employment end the writer may not see. Just the allocation for one never split or
   * whose other parts are gone; empty for leave, which is never split.
   */
  readonly parts: ReadonlyArray<WorkAllocation>;
}

/**
 * schedule-effort-allocations D-21, AC-24: the parts «Remove» offers to remove together. The same
 * access as `removeAllocation`, checked first: edit-allocations, or the owner of the work
 * allocation (own-schedule-editing T05); anyone else, and an owner asking for a foreign, missing,
 * leave or hidden one → `PermissionDenied`. A planner asking for a missing one →
 * `AllocationNotFound`. An owner who may not see their employment end gets no part wholly after it
 * and no piece past it (resource-scheduling AC-22, own-schedule-editing AC-10). Reads only; the
 * removal re-reads the parts under the person's lock.
 */
export const listSplitParts = (id: AllocationId) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    const allocations = yield* AllocationRepository;
    const found = yield* allocations.findAllocation(id);
    yield* requireOwnWork(writer, found);
    if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
    const { allocation } = found.value;
    if (allocation.kind !== 'work') {
      const none: SplitParts = { allocationId: id, parts: [] };
      return none;
    }
    const until = writerSeesUntil(writer);
    const work = (yield* allocations.listForEmployee(allocation.employeeId)).filter(
      (a): a is WorkAllocation => a.kind === 'work',
    );
    const parts = splitPartsOf(work, id).flatMap((part) => {
      if (until === null) return [part];
      if (part.startsOn > until) return [];
      const pieces = part.pieces.filter((p) => p.date <= until);
      return [
        pieces.length === part.pieces.length ? part : new WorkAllocation({ ...part, pieces }, true),
      ];
    });
    const answer: SplitParts = { allocationId: id, parts };
    return answer;
  });
