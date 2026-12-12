import { Today } from '@arv/kernel';
import { Effect, Option } from 'effect';
import type { AllocationId, IsoDate } from '../../domain/allocation';
import { changeLeave, changeWorkAllocation } from '../../domain/effort-allocation';
import {
  AllocationNotFound,
  AllocationRulesBroken,
  AllocationTermsRulesBroken,
} from '../../domain/errors';
import { AllocationRepository } from '../ports';
import { failuresSeenBy, requireAllocationWriter, requireOwnWork, shiftedSeenBy } from '../viewer';
import { withCurrentValues } from './conflict';
import { changedBy, loadProject } from './context';
import {
  type AllocationSaved,
  inUnitOfWork,
  keptIdOf,
  loadQueue,
  requirePastConfirmation,
  reread,
  storeWrites,
  withLeaveReflow,
} from './queue';

/**
 * A change as the form or a drop sends it (contract `AllocationTermsChange`); fields left out keep
 * their value. Work takes a start, an estimate and a title; leave its whole days (D-11).
 */
export interface AllocationChangeInput {
  /** The version the allocation was opened at, or the bar showed (AC-17). */
  readonly version: number;
  readonly startsOn?: IsoDate;
  /** Leave only: its last day. */
  readonly endsOn?: IsoDate;
  readonly startsAtMinute?: number;
  readonly estimateMinutes?: number;
  /** `null` clears the title. */
  readonly title?: string | null;
  /** Work only: switches the layout mode (overtime D-01); left out keeps it. */
  readonly byClock?: boolean;
  /** Work only: detach the piece on this day to the new start (planner-tracker D-03). */
  readonly detachDay?: IsoDate;
  /** Work only: follow the allocation before it, or anchor at the current start (planner-tracker D-05). */
  readonly follows?: boolean;
  /** The user saw what a change touching days before today moves, and confirms it (AC-06). */
  readonly confirmPast?: boolean;
}

/**
 * Changes an allocation (schedule-effort-allocations AC-04–AC-06, AC-10, AC-16–AC-18, AC-20).
 *
 * - `requireAllocationWriter` first: a planner changes anyone's work and leave; an owner only their
 *   own work. A foreign, missing or leave allocation → `PermissionDenied` for an owner, before any
 *   version, rules or past check (own-schedule-editing AC-01, AC-02, AC-07, AC-08).
 * - Gone → `AllocationNotFound`; opened at an older version, or changed between the read and the
 *   write → `AllocationChangedMeanwhile` with the current values (AC-17).
 * - Project closed before today → `ProjectClosed` (resource-scheduling AC-11).
 * - Work: a new start moves it (splitting what it lands inside, pushing what follows), a new
 *   estimate alone resizes it (grow pushes, shrink pulls the chain), a title alone writes only it
 *   (AC-04, AC-05). Broken rules → `AllocationTermsRulesBroken`, also an `endsOn`
 *   (`end_date_on_work`: work's end is computed). A result touching days before today →
 *   `PastChangeNeedsConfirmation` listing every write, unless `confirmPast` (D-09, D-10, AC-06).
 * - Leave: new whole days; a start, estimate or title → `AllocationRulesBroken`
 *   (`interval_on_leave`), as are the leave rules. The person's work is reflowed around the new
 *   leave from today on (D-07, D-08, D-11), moved allocations `reflowed`. Changing which days
 *   before today are on leave → `PastChangeNeedsConfirmation` unless `confirmPast` (the reflow
 *   itself never moves work before today; ADR-0003 «Drop», 2026-11-28).
 * - Everything under the person's lock, in one unit of work (AC-17). No overbooking or
 *   time-overlap confirmation (D-16, AC-18).
 */
export const changeAllocation = (id: AllocationId, input: AllocationChangeInput) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    const actor = yield* changedBy;
    const today = yield* (yield* Today).date;
    const allocations = yield* AllocationRepository;

    return yield* inUnitOfWork(
      Effect.gen(function* () {
        // Read once for the person, then again under their lock with the rest of the queue.
        const found = yield* allocations.findAllocation(id);
        yield* requireOwnWork(writer, found);
        if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId: id });
        const dates = [input.startsOn, input.endsOn].filter((d): d is IsoDate => d !== undefined);
        const queue = yield* loadQueue(found.value.allocation.employeeId, today, dates);
        const current = queue.all.find((a) => a.id === id);
        if (current === undefined) return yield* new AllocationNotFound({ allocationId: id });

        if (current.kind === 'work') {
          if (input.endsOn !== undefined) {
            return yield* new AllocationTermsRulesBroken({
              rules: ['end_date_on_work'],
              lastBookableDate: null,
            });
          }
          const update = yield* changeWorkAllocation(
            queue.work,
            id,
            input.version,
            {
              ...(input.startsOn === undefined ? {} : { startsOn: input.startsOn }),
              ...(input.startsAtMinute === undefined
                ? {}
                : { startsAtMinute: input.startsAtMinute }),
              ...(input.estimateMinutes === undefined
                ? {}
                : { estimateMinutes: input.estimateMinutes }),
              ...(input.title === undefined ? {} : { title: input.title }),
              ...(input.byClock === undefined ? {} : { byClock: input.byClock }),
              ...(input.detachDay === undefined ? {} : { detachDay: input.detachDay }),
              ...(input.follows === undefined ? {} : { follows: input.follows }),
            },
            queue.context(),
          );
          yield* requirePastConfirmation(update, input.confirmPast);
          yield* storeWrites(queue, update.writes, actor);
          // Joined into the part before it (D-20): the answer is that part, this one went.
          const kept = keptIdOf(update.writes, id);
          const shifted = update.writes.filter((w) => w.allocationId !== kept);
          const saved: AllocationSaved = { stored: yield* reread(kept), shifted };
          return saved;
        }

        if (
          input.startsAtMinute !== undefined ||
          input.estimateMinutes !== undefined ||
          input.title !== undefined ||
          input.byClock === true
        ) {
          return yield* new AllocationRulesBroken({
            rules: ['interval_on_leave'],
            lastBookableDate: null,
          });
        }
        const project = yield* loadProject(current.projectId);
        const update = withLeaveReflow(
          queue,
          yield* changeLeave(
            current,
            input.version,
            {
              ...(input.startsOn === undefined ? {} : { startsOn: input.startsOn }),
              ...(input.endsOn === undefined ? {} : { endsOn: input.endsOn }),
            },
            queue.leaveContext(project),
          ),
        );
        yield* requirePastConfirmation(update, input.confirmPast);
        yield* storeWrites(queue, update.writes, actor);
        const shifted = update.writes.filter((w) => w.allocationId !== id);
        const saved: AllocationSaved = { stored: yield* reread(id), shifted };
        return saved;
      }).pipe(Effect.catchTag('AllocationVersionConflict', withCurrentValues(id))),
    ).pipe(failuresSeenBy(writer), Effect.map(shiftedSeenBy(writer)));
  });
