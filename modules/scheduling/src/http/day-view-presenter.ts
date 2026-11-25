import {
  DayView as DayViewDto,
  MyDayView as MyDayViewDto,
  SchedulingErrorCodes,
  type WindowRuleViolations,
} from '@arv/contracts/scheduling';
import { Invalid } from '@arv/contracts/shared';
import { Option, Schema } from 'effect';
import type { DayView, DayViewRow, DayViewWeek } from '../application/day-view';
import type { MyDayView } from '../application/my-schedule';
import type { Refs, WithRefs } from '../application/refs';
import type { DayCell } from '../domain/daily-figures';
import type { DayWindowOutOfRange } from '../domain/errors';
import { boardAllocationDto, cellDto, employeeOfRow, minutes } from './presenter';

// The day view (schedule-daily-view S1): domain → contract DTO. Every result arrives already
// redacted by its query (AC-05, QG-2); this only renames and converts.

/**
 * OpenAPI `DayCell`. `timeOverlap` stays false until time of day ships (S3); exact minutes, the
 * web rounds for display.
 */
const dayCellDto = (day: DayCell) => ({
  date: day.date,
  state: day.state,
  allocatedMinutes: minutes(day.allocated),
  capacityMinutes: Option.match(day.capacity, { onNone: () => null, onSome: minutes }),
  away: day.away,
  timeOverlap: false,
});

/** OpenAPI `BoardCell` with the week's overbooked days. */
const dayViewWeekDto = (week: DayViewWeek) => ({
  ...cellDto(week),
  overbookedDays: week.overbookedDays,
});

const dayViewRowDto = (refs: Refs) => (row: DayViewRow) => ({
  employee: employeeOfRow(refs, row),
  employmentEnd: row.employmentEnd,
  incomplete: row.incomplete,
  days: row.days.map(dayCellDto),
  weeks: row.weeks.map(dayViewWeekDto),
  allocations: row.allocations.map(boardAllocationDto(refs)),
});

/** OpenAPI `DayView`. */
export const presentDayView = ({ value: view, refs }: WithRefs<DayView>) =>
  Schema.encodeSync(DayViewDto)({
    from: view.from,
    to: view.to,
    days: view.days,
    weeks: view.weeks,
    rows: view.rows.map(dayViewRowDto(refs)),
  });

/** OpenAPI `MyDayView`. */
export const presentMyDayView = ({ value: view, refs }: WithRefs<MyDayView>) =>
  Schema.encodeSync(MyDayViewDto)({
    from: view.from,
    to: view.to,
    days: view.days,
    weeks: view.weeks,
    row: dayViewRowDto(refs)(view.row),
  });

/** AC-03: no day view; the message names the allowed range (OpenAPI `DayWindowOutOfRange`). */
export const dayWindowOutOfRange = (_: DayWindowOutOfRange) => {
  const details: WindowRuleViolations = { rules: ['window_out_of_range'] };
  return new Invalid({
    message: 'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
    code: SchedulingErrorCodes.windowOutOfRange,
    details,
  });
};
