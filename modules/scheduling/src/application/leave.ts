import { type EmployeeId, type ProjectId, requirePermission, Today } from '@arv/kernel';
import { Effect } from 'effect';
import type { IsoDate } from '../domain/allocation';
import { bookLeave as book } from '../domain/effort-allocation';
import { EDIT_ALLOCATIONS } from '../permissions';
import { changedBy, loadProject } from './allocations/context';
import {
  type AllocationSaved,
  inUnitOfWork,
  loadQueue,
  reread,
  storeNewWrites,
  withLeaveReflow,
} from './allocations/queue';
import { newAllocationId } from './new-id';

/** Leave as the form sends it, in whole days (contract `LeaveBooking`). */
export interface LeaveBookingInput {
  readonly employeeId: EmployeeId;
  /** An open leave-type project; its name is the leave type (AC-15). */
  readonly projectId: ProjectId;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
}

/**
 * Books a person's leave as whole days on a leave-type project (resource-scheduling AC-15;
 * schedule-effort-allocations D-07, D-11, AC-20).
 *
 * - Missing `scheduling:edit-allocations` on this call's actor → `PermissionDenied`, nothing read.
 * - Unknown project or person → `ProjectNotFound` / `EmployeeRecordNotFound`.
 * - Every broken rule at once → `AllocationRulesBroken`: a project that is not of the `leave` type
 *   (`not_a_leave_project`), an end before the start, outside the employment period or past the
 *   project's close date; a closed leave project → `ProjectClosed` (AC-11). Leave in the past is
 *   allowed (D-09).
 * - Work on the leave days is no longer confirmed (D-16): under the person's lock, in the same
 *   unit of work, the person's work is laid out again around the leave from today on (D-08), each
 *   moved allocation `reflowed`.
 */
export const bookLeave = (input: LeaveBookingInput) =>
  Effect.gen(function* () {
    yield* requirePermission(EDIT_ALLOCATIONS);
    const actor = yield* changedBy;
    const today = yield* (yield* Today).date;

    return yield* inUnitOfWork(
      Effect.gen(function* () {
        const project = yield* loadProject(input.projectId);
        const queue = yield* loadQueue(
          input.employeeId,
          today,
          [input.startsOn, input.endsOn],
          [project],
        );
        const id = newAllocationId();
        const update = withLeaveReflow(
          queue,
          yield* book(
            input.projectId,
            project.type === 'leave',
            { startsOn: input.startsOn, endsOn: input.endsOn },
            id,
            queue.leaveContext(project),
          ),
        );
        yield* storeNewWrites(queue, update.writes, actor);
        const saved: AllocationSaved = {
          stored: yield* reread(id),
          shifted: update.writes.filter((w) => w.allocationId !== id),
        };
        return saved;
      }),
    );
  });
