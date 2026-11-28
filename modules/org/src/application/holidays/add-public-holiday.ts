import { requirePermission, UnitOfWork } from '@arv/kernel';
import { Array as Arr, Effect } from 'effect';
import type { CalendarDate } from '../../domain/calendar';
import { DuplicateHolidayDate, ReflowConfirmationRequired } from '../../domain/errors';
import type { HolidayName } from '../../domain/public-holiday';
import { MANAGE_HOLIDAY_LIST } from '../../permissions';
import { requireSignedIn } from '../access';
import { PublicHolidayRepository, type ScheduleChange, ScheduleReflowHook } from '../ports';

export interface AddPublicHolidayInput {
  readonly holidayDate: CalendarDate;
  readonly name: HolidayName;
  /** The user saw what the holiday moves and confirms it (schedule-effort-allocations T09). */
  readonly confirm?: boolean;
}

/**
 * Flow 12, AC-27: adds a date to the single company holiday list, and lays out again the work of
 * everyone it moves (schedule-effort-allocations D-07, D-08, AC-07).
 *
 * - Missing `org:manage-holiday-list` → `PermissionDenied`, list unchanged (AC-28).
 * - The date is already on the list → `DuplicateHolidayDate`, checked before the warning so the
 *   user is never asked to confirm a holiday that can't be saved.
 * - The holiday would move scheduled work → `ReflowConfirmationRequired` naming how many
 *   allocations of how many people, unless `confirm`. Counts only: nothing that reveals an
 *   employment end (AC-22, QG-2).
 * - Saved: in the same unit of work, scheduling lays the affected work out again from the holiday
 *   on (never before today), each moved allocation `reflowed` by the user.
 */
export const addPublicHoliday = (input: AddPublicHolidayInput) =>
  Effect.gen(function* () {
    yield* requirePermission(MANAGE_HOLIDAY_LIST);
    const actor = yield* requireSignedIn;
    const holidays = yield* PublicHolidayRepository;
    const reflow = yield* ScheduleReflowHook;
    const unitOfWork = yield* UnitOfWork;
    const change: ScheduleChange = { kind: 'holiday_added', holidayDate: input.holidayDate };

    return yield* unitOfWork.transactional(
      Effect.gen(function* () {
        const sameDate = yield* holidays.listInRange(input.holidayDate, input.holidayDate);
        if (Arr.isNonEmptyReadonlyArray(sameDate)) {
          return yield* new DuplicateHolidayDate({ holidayDate: input.holidayDate });
        }

        if (input.confirm !== true) {
          const moves = yield* reflow.preview(change);
          if (moves.allocations > 0) return yield* new ReflowConfirmationRequired(moves);
        }

        const holiday = yield* holidays.create({
          holidayDate: input.holidayDate,
          name: input.name,
        });
        yield* reflow.apply(change, actor);
        return holiday;
      }),
    );
  });
