import {
  DayViewByPerson,
  MyDayViewByPerson,
  MyTimelineByPerson,
  SchedulingErrorCodes,
  TimelineByPerson,
  type WindowRuleViolations,
} from '@arv/contracts/scheduling';
import { Invalid } from '@arv/contracts/shared';
import { Option, Schema } from 'effect';
import type { DayView, DayViewCell, DayViewRow } from '../application/day-view';
import type { MyDayView, MyTimeline } from '../application/my-schedule';
import type { Refs, WithRefs } from '../application/refs';
import type { Timeline, TimelineRow } from '../application/timeline';
import type { DayWindowOutOfRange } from '../domain/errors';
import type { TimeSpan } from '../domain/working-hours';
import {
  cellDto,
  employeeOfRow,
  minutes,
  ownEditingDto,
  personRowsDto,
  workProjectRef,
} from './presenter';

// The day view (schedule-daily-view S1) and the timeline (S3): domain → contract DTO. Every result
// arrives already redacted by its query (AC-05, AC-29, QG-2); this only renames and converts.

const spanDto = ({ startMinute, endMinute }: TimeSpan) => ({ startMinute, endMinute });

/**
 * OpenAPI `DayCell`, marked when the day has a time overlap (AC-25), with its working window
 * (working-day-lunch ADR-0001 D1); exact minutes.
 */
const dayCellDto = (day: DayViewCell) => ({
  date: day.date,
  state: day.state,
  allocatedMinutes: minutes(day.allocated),
  capacityMinutes: Option.match(day.capacity, { onNone: () => null, onSome: minutes }),
  away: day.away,
  timeOverlap: day.timeOverlap,
  workingHours: day.workingHours === null ? null : spanDto(day.workingHours),
});

const dayViewRowDto = (refs: Refs) => (row: DayViewRow) => ({
  employee: employeeOfRow(refs, row),
  employmentEnd: row.employmentEnd,
  incomplete: row.incomplete,
  workingDayStartMinute: row.workingDayStartMinute,
  days: row.days.map(dayCellDto),
  weeks: row.weeks.map(cellDto),
  ...personRowsDto(refs, row),
});

/** OpenAPI `DayView`: person rows with project rows and leave (AC-14). */
export const presentDayView = ({ value: view, refs }: WithRefs<DayView>) =>
  Schema.encodeSync(DayViewByPerson)({
    from: view.from,
    to: view.to,
    days: view.days,
    weeks: view.weeks,
    rows: view.rows.map(dayViewRowDto(refs)),
  });

/** OpenAPI `MyDayView`: the own person row (AC-15). */
export const presentMyDayView = ({ value: view, refs }: WithRefs<MyDayView>) =>
  Schema.encodeSync(MyDayViewByPerson)({
    from: view.from,
    to: view.to,
    days: view.days,
    weeks: view.weeks,
    row: dayViewRowDto(refs)(view.row),
    ...ownEditingDto(view),
  });

/** OpenAPI `TimelinePersonRow`: the day's summary, then the project rows and leave (AC-14). */
const timelineRowDto = (refs: Refs) => (row: TimelineRow) => ({
  employee: employeeOfRow(refs, row),
  employmentEnd: row.employmentEnd,
  incomplete: row.incomplete,
  day: dayCellDto(row.day),
  workingHours: row.workingHours === null ? null : spanDto(row.workingHours),
  freeTime: row.freeTime.map(spanDto),
  dayWork: row.dayWork.map((w) => ({ ...spanDto(w), project: workProjectRef(w.project) })),
  ...personRowsDto(refs, row),
});

/** OpenAPI `Timeline` (schedule-daily-view AC-21). */
export const presentTimeline = ({ value: timeline, refs }: WithRefs<Timeline>) =>
  Schema.encodeSync(TimelineByPerson)({
    date: timeline.date,
    rows: timeline.rows.map(timelineRowDto(refs)),
  });

/** OpenAPI `MyTimeline` (schedule-daily-view AC-30). */
export const presentMyTimeline = ({ value: timeline, refs }: WithRefs<MyTimeline>) =>
  Schema.encodeSync(MyTimelineByPerson)({
    date: timeline.date,
    row: timelineRowDto(refs)(timeline.row),
    ...ownEditingDto(timeline),
  });

/**
 * AC-03, AC-21: no day view or timeline; the message names the allowed range, the same for both
 * (OpenAPI `DayWindowOutOfRange`).
 */
export const dayWindowOutOfRange = (_: DayWindowOutOfRange) => {
  const details: WindowRuleViolations = { rules: ['window_out_of_range'] };
  return new Invalid({
    message: 'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
    code: SchedulingErrorCodes.windowOutOfRange,
    details,
  });
};
