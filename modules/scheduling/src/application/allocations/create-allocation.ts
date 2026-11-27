import { type EmployeeId, type ProjectId, requirePermission, Today, UnitOfWork } from '@arv/kernel';
import { Effect } from 'effect';
import { createWorkAllocation, type IsoDate, type Segment } from '../../domain/allocation';
import { allocationImpact } from '../../domain/overbooking';
import { EDIT_ALLOCATIONS } from '../../permissions';
import { AllocationHistoryRepository, AllocationRepository } from '../ports';
import {
  bookingContext,
  changedBy,
  loadProject,
  loadResource,
  loadSchedule,
  requireConfirmation,
  weeksAround,
} from './context';

/** A new work allocation as the form sends it (contract `AllocationCreate`). */
export interface AllocationCreateInput {
  readonly employeeId: EmployeeId;
  readonly projectId: ProjectId;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
  /** The daily interval, minutes from midnight (schedule-daily-view AC-23). */
  readonly startsAtMinute: number;
  readonly endsAtMinute: number;
  /** The user saw the overbooking warning and confirms it (AC-10, ADR-0010). */
  readonly confirm?: boolean;
}

/**
 * Critical flow 1: allocates a resource to a project (AC-07).
 *
 * - Missing `scheduling:edit-allocations` on this call's actor → `PermissionDenied`, nothing read
 *   (AC-12, AC-14).
 * - Unknown project or resource → `ProjectNotFound` / `EmployeeRecordNotFound`.
 * - Closed project → `ProjectClosed` (AC-11); every broken rule at once → `AllocationRulesBroken`
 *   (AC-09, AC-09b, AC-13), including an interval off a quarter hour or ending not after its start
 *   (schedule-daily-view AC-24) and an interval on a leave-type project (`interval_on_leave`: leave
 *   is booked with no time, through `bookLeave`).
 * - Days or weeks it makes overbooked or worse, judged per day and per week, work on leave days, or
 *   time overlaps it creates or lengthens → `OverbookingConfirmationRequired`, unless `confirm`
 *   (AC-10, AC-15; schedule-daily-view AC-06, AC-08, AC-25). An interval outside working hours
 *   asks for nothing (AC-26).
 * - Otherwise stores the allocation and its `created` history entry in one unit of work, stamped
 *   with the actor as last changed by (AC-07).
 */
export const createAllocation = (input: AllocationCreateInput) =>
  Effect.gen(function* () {
    yield* requirePermission(EDIT_ALLOCATIONS);
    const actor = yield* changedBy;
    const allocations = yield* AllocationRepository;
    const history = yield* AllocationHistoryRepository;
    const today = yield* (yield* Today).date;
    const unitOfWork = yield* UnitOfWork;

    return yield* unitOfWork.transactional(
      Effect.gen(function* () {
        const project = yield* loadProject(input.projectId);
        const window = weeksAround([input.startsOn, input.endsOn]);
        const facts = yield* loadResource(input.employeeId, window);

        const update = yield* createWorkAllocation(
          input.projectId,
          project.type === 'leave',
          {
            startsOn: input.startsOn,
            endsOn: input.endsOn,
            startsAtMinute: input.startsAtMinute,
            endsAtMinute: input.endsAtMinute,
          },
          bookingContext(today, facts, project),
        );
        const segments = update.segments as [Segment, ...Segment[]];

        const schedule = yield* loadSchedule(input.employeeId, window, facts, null);
        const proposed = { id: null, projectId: input.projectId, segments };
        yield* requireConfirmation(
          allocationImpact(schedule, proposed, facts.holidays, today),
          input.confirm,
        );

        const saved = yield* allocations.insert(
          { employeeId: input.employeeId, projectId: input.projectId, segments },
          actor,
        );
        yield* history.append({
          allocationId: saved.allocation.id,
          employeeId: input.employeeId,
          projectId: input.projectId,
          entry: update.history,
          changedBy: actor,
        });
        return saved;
      }),
    );
  });
