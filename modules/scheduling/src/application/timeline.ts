import { type ProjectId, Today } from '@arv/kernel';
import type { ResourceTerms, TeamId } from '@arv/org';
import type { ProjectInfo } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import { type Holidays, isWorkingDay } from '../domain/capacity';
import { dayCells } from '../domain/daily-figures';
import type { DayWindowOutOfRange } from '../domain/errors';
import { timeOverlapsOf } from '../domain/time-overlap';
import { employmentEndView, type Viewer } from '../domain/visibility';
import { isLeaveDayOf } from '../domain/weekly-figures';
import { freeSpans, type TimeSpan, workingHoursOn } from '../domain/working-hours';
import { termsOf } from './allocations/context';
import {
  type BoardRow,
  boardScope,
  buildRow,
  isLeave,
  onlyProject,
  type PersonRows,
  visibleAllocations,
} from './board';
import { type DayViewCell, dayWindow, markTimeOverlaps } from './day-view';
import { withLoggedTime } from './logged-time';
import type { AllocationInWindow, DateWindow } from './ports';
import { requireBoardViewer, withOwnEmployee } from './viewer';

/** The timeline query as the URL carries it: one day and the board's filters (AC-21, ADR-0001). */
export interface TimelineQuery {
  readonly date: IsoDate;
  readonly teamId?: TeamId;
  readonly projectId?: ProjectId;
}

/**
 * One resource's day on the timeline, already redacted for the viewer (AC-21, AC-29): the day's
 * figures, working hours and free time as the summary, then the board's project rows and leave row
 * for that day (schedule-effort-allocations D-15, AC-14). Work never overlaps under the queue
 * (D-04), so there is no overlap list.
 */
export interface TimelineRow extends Omit<BoardRow, 'cells'> {
  /** The day's figure and state, e.g. «6/8», marked when time overlaps (AC-21, AC-25). */
  readonly day: DayViewCell;
  /**
   * Working-day start plus the day's capacity (AC-27). `null` on a non-working day or public
   * holiday (non-working all day, AC-22), for an incomplete record, outside the employment period
   * and after an employment end hidden from the viewer (AC-29).
   */
  readonly workingHours: TimeSpan | null;
  /** The parts of the working hours no work or leave covers (AC-21). */
  readonly freeTime: ReadonlyArray<TimeSpan>;
  /**
   * The day's work pieces over all the person's projects, by start: what the day rail draws. Taken
   * before a project filter narrows the rows, as the figures are (planner-tracker D-15).
   */
  readonly dayWork: ReadonlyArray<DayWorkSpan>;
}

/** One piece of work on the timeline's day, by the clock, with its project. */
export interface DayWorkSpan extends TimeSpan {
  readonly project: ProjectInfo;
}

/** The pieces of `projects`' bars on `date`, by start; empty pieces are left out. */
const dayWorkOf = (projects: PersonRows['projects'], date: IsoDate): DayWorkSpan[] =>
  projects
    .flatMap((row) =>
      row.allocations.flatMap((bar) =>
        bar.pieces
          .filter((p) => p.date === date && p.endMinute > p.startMinute)
          .map((p) => ({
            startMinute: p.startMinute,
            endMinute: p.endMinute,
            project: bar.project,
          })),
      ),
    )
    .sort((a, b) => a.startMinute - b.startMinute);

export interface Timeline {
  readonly date: IsoDate;
  /** One per resource employed that day, by full name; always grouped by resource (AC-21). */
  readonly rows: ReadonlyArray<TimelineRow>;
}

/**
 * The one day `date` of the timeline (AC-21): within the day view's limits, 12 months back and 52
 * weeks ahead. Otherwise → `DayWindowOutOfRange`, with the day view's explanation (AC-03).
 */
export const timelineDay = (
  today: IsoDate,
  date: IsoDate,
): Effect.Effect<DateWindow, DayWindowOutOfRange> =>
  // The day lies within the limits exactly when its ISO week does: the limits are whole weeks.
  dayWindow(today, date, 1).pipe(Effect.as({ from: date, to: date }));

/**
 * The time `allocation` takes on `date`: work at its minutes on a working day, leave filling the
 * working hours on a leave day (AC-22).
 */
const spanOn = (
  allocation: AllocationInWindow,
  leave: boolean,
  resource: ResourceTerms,
  holidays: Holidays,
  date: IsoDate,
  workingHours: Option.Option<TimeSpan>,
): Option.Option<TimeSpan> => {
  const terms = termsOf(resource);
  const segment = allocation.segments.find((s) => date >= s.startsOn && date <= s.endsOn);
  if (segment === undefined || !isWorkingDay(terms, holidays, date)) return Option.none();
  if (leave || segment.startsAtMinute === null || segment.endsAtMinute === null) {
    return isLeaveDayOf(segment, terms, holidays, date) ? workingHours : Option.none();
  }
  return Option.some({ startMinute: segment.startsAtMinute, endMinute: segment.endsAtMinute });
};

/**
 * One resource's day on the timeline, redacted for `viewer` before anything leaves the use case
 * (QG-2): built on the board row of that day, so leave keeps its project only when the viewer may
 * see its type and allocations are cut at a hidden employment end. After that end the viewer gets
 * no rows, no working hours and no free time (AC-29), and the day's figure is zero capacity,
 * non-working, with no mark (AC-05). Free time is the working hours minus the work and leave of
 * the day.
 */
export const buildTimelineRow = (
  viewer: Viewer,
  date: IsoDate,
  resource: ResourceTerms,
  allocations: ReadonlyArray<AllocationInWindow>,
  projects: ReadonlyMap<ProjectId, ProjectInfo>,
  holidays: Holidays,
): TimelineRow => {
  const { cells: _weeklyCells, ...row } = buildRow(
    viewer,
    { from: date, to: date, weeks: [] },
    resource,
    allocations,
    projects,
    holidays,
  );
  const terms = termsOf(resource);
  const visibility = employmentEndView(viewer, resource.employmentEnd);
  const visible = visibleAllocations(viewer, resource, allocations);
  const [figures] = dayCells({ terms, allocations: visible }, holidays, date, date, visibility);
  if (figures === undefined) throw new Error('a one-day window has one day');
  const hidden = visibility.allocationsUntil !== null && date > visibility.allocationsUntil;
  if (hidden) {
    return {
      ...row,
      day: { ...figures, timeOverlap: false, workingHours: null },
      workingHours: null,
      freeTime: [],
      dayWork: [],
      projects: [],
      leave: [],
    };
  }

  const hours = workingHoursOn(
    terms,
    holidays,
    date,
    resource.workingDayStart,
    resource.reserveMinutes,
  );
  const taken = visible.flatMap((allocation) =>
    Option.toArray(
      spanOn(allocation, isLeave(projects, allocation), resource, holidays, date, hours),
    ),
  );
  const overlaps = timeOverlapsOf({ terms, allocations: visible }, holidays, date, date);
  const [day] = markTimeOverlaps([figures], overlaps, () => Option.getOrNull(hours));
  return {
    ...row,
    day: day ?? { ...figures, timeOverlap: false, workingHours: Option.getOrNull(hours) },
    workingHours: Option.getOrNull(hours),
    dayWork: dayWorkOf(row.projects, date),
    freeTime: Option.match(hours, {
      onNone: () => [],
      onSome: (within) => freeSpans(within, taken),
    }),
  };
};

/**
/**
 * Flow 10: one day of the board on a time-of-day axis, redacted for this call's actor
 * (schedule-daily-view AC-21, AC-22, AC-25, AC-26, AC-29; ADR-0001, ADR-0005).
 *
 * - A date more than 12 months back or more than 52 weeks ahead → `DayWindowOutOfRange`, nothing
 *   read (AC-21 → AC-03).
 * - Neither view-whole-board nor edit-allocations → `PermissionDenied`, nothing read (AC-29 →
 *   AC-04); the web then offers the own timeline.
 * - The board's rows and filters for that one day, always grouped by resource (AC-21); the
 *   working hours come from each resource's working-day start (AC-27).
 * - Leave shows as «away» without its project unless the viewer may see its type; after an
 *   employment end hidden from the viewer, no blocks and no working hours (AC-29, QG-2).
 */
export const getTimeline = (query: TimelineQuery) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;
    const window = yield* timelineDay(today, query.date);
    const boardViewer = yield* requireBoardViewer;
    const viewer = yield* withOwnEmployee(boardViewer);
    const scope = yield* boardScope(viewer, window, query);
    const timeline: Timeline = {
      date: query.date,
      rows: yield* withLoggedTime(
        scope.resources
          .map((resource) =>
            buildTimelineRow(
              viewer,
              query.date,
              resource,
              scope.allocationsOf(resource.employeeId),
              scope.projects,
              scope.holidays,
            ),
          )
          .map((row) => onlyProject(row, scope.projectId)),
        window,
      ),
    };
    return timeline;
  });
