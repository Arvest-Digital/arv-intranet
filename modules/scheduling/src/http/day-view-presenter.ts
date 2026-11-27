import {
  DayView as DayViewDto,
  MyDayView as MyDayViewDto,
  MyTimeline as MyTimelineDto,
  SchedulingErrorCodes,
  Timeline as TimelineDto,
  type WindowRuleViolations,
} from '@arv/contracts/scheduling';
import { Invalid } from '@arv/contracts/shared';
import { Option, Schema } from 'effect';
import type { DayView, DayViewCell, DayViewRow } from '../application/day-view';
import type { MyDayView, MyTimeline } from '../application/my-schedule';
import type { Refs, WithRefs } from '../application/refs';
import type {
  Timeline,
  TimelineBlock,
  TimelineOverlapSide,
  TimelineRow,
} from '../application/timeline';
import type { DayWindowOutOfRange } from '../domain/errors';
import type { TimeSpan } from '../domain/working-hours';
import { boardAllocationDto, cellDto, employeeOfRow, minutes } from './presenter';

// The day view (schedule-daily-view S1) and the timeline (S3): domain → contract DTO. Every result
// arrives already redacted by its query (AC-05, AC-29, QG-2); this only renames and converts.

/** OpenAPI `DayCell`, marked when the day has a time overlap (AC-25); exact minutes. */
const dayCellDto = (day: DayViewCell) => ({
  date: day.date,
  state: day.state,
  allocatedMinutes: minutes(day.allocated),
  capacityMinutes: Option.match(day.capacity, { onNone: () => null, onSome: minutes }),
  away: day.away,
  timeOverlap: day.timeOverlap,
});

const dayViewRowDto = (refs: Refs) => (row: DayViewRow) => ({
  employee: employeeOfRow(refs, row),
  employmentEnd: row.employmentEnd,
  incomplete: row.incomplete,
  days: row.days.map(dayCellDto),
  weeks: row.weeks.map(cellDto),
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

const projectRefDto = (project: TimelineOverlapSide['project']) => ({
  id: project.id,
  name: project.name,
  type: project.type,
});

const spanDto = ({ startMinute, endMinute }: TimeSpan) => ({ startMinute, endMinute });

/** OpenAPI `TimelineBlock`: leave without a visible type is «away» with `project: null` (AC-29). */
const timelineBlockDto = (block: TimelineBlock) => ({
  allocationId: block.allocationId,
  project: block.project === null ? null : projectRefDto(block.project),
  away: block.away,
  span: spanDto(block.span),
  minutes: minutes(block.allocated),
  outsideWorkingHours: block.outsideWorkingHours,
});

const overlapSideDto = (side: TimelineOverlapSide) => ({
  allocationId: side.allocationId,
  project: projectRefDto(side.project),
});

const timelineRowDto = (refs: Refs) => (row: TimelineRow) => ({
  employee: employeeOfRow(refs, row),
  employmentEnd: row.employmentEnd,
  incomplete: row.incomplete,
  day: dayCellDto(row.day),
  workingHours: row.workingHours === null ? null : spanDto(row.workingHours),
  blocks: row.blocks.map(timelineBlockDto),
  freeTime: row.freeTime.map(spanDto),
  overlaps: row.overlaps.map((overlap) => ({
    date: overlap.date,
    startMinute: overlap.startMinute,
    endMinute: overlap.endMinute,
    allocations: [
      overlapSideDto(overlap.allocations[0]),
      overlapSideDto(overlap.allocations[1]),
    ] as const,
  })),
});

/** OpenAPI `Timeline` (schedule-daily-view AC-21). */
export const presentTimeline = ({ value: timeline, refs }: WithRefs<Timeline>) =>
  Schema.encodeSync(TimelineDto)({
    date: timeline.date,
    rows: timeline.rows.map(timelineRowDto(refs)),
  });

/** OpenAPI `MyTimeline` (schedule-daily-view AC-30). */
export const presentMyTimeline = ({ value: timeline, refs }: WithRefs<MyTimeline>) =>
  Schema.encodeSync(MyTimelineDto)({
    date: timeline.date,
    row: timelineRowDto(refs)(timeline.row),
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
