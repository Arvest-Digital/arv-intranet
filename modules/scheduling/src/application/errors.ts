import { Data } from 'effect';
import type { AllocationWrite } from '../domain/effort-allocation';
import type { StoredEffortAllocation } from './ports';

/**
 * `scheduling.version_conflict` (AC-07b, schedule-effort-allocations AC-17): the allocation was
 * changed since the user opened it at `expectedVersion`. Carries the current values and who changed
 * them, so the second user sees the first user's change. Nothing was saved.
 */
export class AllocationChangedMeanwhile extends Data.TaggedError('AllocationChangedMeanwhile')<{
  readonly expectedVersion: number;
  readonly current: StoredEffortAllocation;
}> {}

/**
 * `scheduling.past_change_needs_confirmation` (schedule-effort-allocations D-09, D-10, AC-06): the
 * save would change days before today. `affected` is every allocation it would write, the edited
 * one first, past ones included. Nothing was saved; re-sent with `confirmPast`, it is.
 */
export class PastChangeNeedsConfirmation extends Data.TaggedError('PastChangeNeedsConfirmation')<{
  readonly affected: readonly [AllocationWrite, ...AllocationWrite[]];
}> {}
