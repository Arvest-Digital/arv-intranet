import { requirePermission, UnitOfWork } from '@arv/kernel';
import { Effect, Option } from 'effect';
import { PublicHolidayNotFound } from '../../domain/errors';
import type { PublicHolidayId } from '../../domain/public-holiday';
import { MANAGE_HOLIDAY_LIST } from '../../permissions';
import { requireSignedIn } from '../access';
import { PublicHolidayRepository, ScheduleReflowHook } from '../ports';

/**
 * Flow 12, US-09: removes a holiday from the list. Missing `org:manage-holiday-list` →
 * `PermissionDenied` (AC-28); gone → `PublicHolidayNotFound`. A removal only adds working time,
 * so nothing is confirmed; in the same unit of work scheduling lays the affected work out again
 * from that day on (schedule-effort-allocations D-07, AC-07), each moved allocation `reflowed`.
 */
export const removePublicHoliday = (id: PublicHolidayId) =>
  Effect.gen(function* () {
    yield* requirePermission(MANAGE_HOLIDAY_LIST);
    const actor = yield* requireSignedIn;
    const holidays = yield* PublicHolidayRepository;
    const reflow = yield* ScheduleReflowHook;
    const unitOfWork = yield* UnitOfWork;

    yield* unitOfWork.transactional(
      Effect.gen(function* () {
        const found = yield* holidays.findById(id);
        if (Option.isNone(found) || !(yield* holidays.delete(id))) {
          return yield* new PublicHolidayNotFound({ id });
        }
        yield* reflow.apply(
          { kind: 'holiday_removed', holidayDate: found.value.holidayDate },
          actor,
        );
      }),
    );
  });
