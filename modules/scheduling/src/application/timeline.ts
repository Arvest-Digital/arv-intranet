import { type ProjectId, Today } from '@arv/kernel';
import type { ResourceTerms, TeamId } from '@arv/org';
import type { ProjectInfo } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { AllocationId, IsoDate } from '../domain/allocation';
import { dailyCapacity, type Holidays, isWorkingDay } from '../domain/capacity';
import { dayCells } from '../domain/daily-figures';
import type { DayWindowOutOfRange } from '../domain/errors';
import type { Ticks } from '../domain/ticks';
import { type TimeOverlap, timeOverlapsOf } from '../domain/time-overlap';
import { employmentEndView, type Viewer } from '../domain/visibility';
import { isLeaveDayOf } from '../domain/weekly-figures';
import {
  freeSpans,
  isOutsideWorkingHours,
  spanTicks,
  type TimeSpan,
  workingHoursOn,
} from '../domain/working-hours';
import { termsOf } from './allocations/context';
import { type BoardAllocation, type BoardRow, boardScope, buildRow } from './board';
import { type DayViewCell, dayWindow, markTimeOverlaps } from './day-view';
import type { AllocationInWindow, DateWindow } from './ports';
import { requireBoardViewer, withOwnEmployee } from './viewer';

/** The timeline query as the URL carries it: one day and the board's filters (AC-21, ADR-0001). */
export interface TimelineQuery {
  readonly date: IsoDate;
  readonly teamId?: TeamId;
  readonly projectId?: ProjectId;
}

/** An allocation on the day at its time, already redacted for the viewer (AC-21, AC-22). */
export interface TimelineBlock {
  readonly allocationId: AllocationId;
  /** `null` for leave whose type the viewer may not see: only «away» (AC-29). */
  readonly project: ProjectInfo | null;
  /** Leave: it has no interval of its own and fills the working hours (AC-22). */
  readonly away: boolean;
  readonly span: TimeSpan;
  /** The block's hours, in exact ticks. */
  readonly allocated: Ticks;
  /** Part of the block lies outside the working hours (AC-26); never a warning. */
  readonly outsideWorkingHours: boolean;
}

/** One side of a time overlap: a work allocation and its project (AC-25 names both). */
export interface TimelineOverlapSide {
  readonly allocationId: AllocationId;
  readonly project: ProjectInfo;
}

/** Two work allocations booked at the same time on the day (AC-25). */
export interface TimelineOverlap extends TimeSpan {
  readonly date: IsoDate;
  readonly allocations: readonly [TimelineOverlapSide, TimelineOverlapSide];
}

/** One resource's day on the timeline, already redacted for the viewer (AC-21, AC-29). */
export interface TimelineRow
  extends Pick<BoardRow, 'employeeId' | 'fullName' | 'teamId' | 'employmentEnd' | 'incomplete'> {
  /** The day's figure and state, e.g. «6/8», marked when time overlaps (AC-21, AC-25). */
  readonly day: DayViewCell;
  /**
   * Working-day start plus the day's capacity (AC-27). `null` on a non-working day or public
   * holiday (non-working all day, AC-22), for an incomplete record, outside the employment period
   * and after an employment end hidden from the viewer (AC-29).
   */
  readonly workingHours: TimeSpan | null;
  /** By start time; none after an employment end hidden from the viewer (AC-29). */
  readonly blocks: ReadonlyArray<TimelineBlock>;
  /** The parts of the working hours no block covers (AC-21). */
  readonly freeTime: ReadonlyArray<TimeSpan>;
  /** Leave never takes part (AC-22, AC-25). */
  readonly overlaps: ReadonlyArray<TimelineOverlap>;
}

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

/** The block of `allocation` on `date`, if it books that day (AC-21, AC-22). */
const blockOf = (
  allocation: BoardAllocation,
  resource: ResourceTerms,
  holidays: Holidays,
  date: IsoDate,
  workingHours: Option.Option<TimeSpan>,
): Option.Option<Omit<TimelineBlock, 'outsideWorkingHours'>> => {
  const terms = termsOf(resource);
  const segment = allocation.segments.find((s) => date >= s.startsOn && date <= s.endsOn);
  if (segment === undefined || !isWorkingDay(terms, holidays, date)) return Option.none();
  const { id: allocationId, project, away } = allocation;
  if (segment.startsAtMinute === null || segment.endsAtMinute === null) {
    // Leave fills the current working hours, worth the day's capacity (AC-22, AC-15).
    if (!isLeaveDayOf(segment, terms, holidays, date)) return Option.none();
    return Option.map(workingHours, (span) => ({
      allocationId,
      project,
      away,
      span,
      allocated: spanTicks(span),
    }));
  }
  const span = { startMinute: segment.startsAtMinute, endMinute: segment.endsAtMinute };
  return Option.some({ allocationId, project, away, span, allocated: spanTicks(span) });
};

/** An overlap side always names its project: leave, the only unlabelled kind, never overlaps. */
const overlapSide = ({ id, project }: BoardAllocation): TimelineOverlapSide => {
  // Leave has no interval, so it never reaches here; a missing project is a defect.
  if (project === null) throw new Error(`time overlap on leave allocation ${id}`);
  return { allocationId: id, project };
};

const overlapOf = (overlap: TimeOverlap<BoardAllocation>): TimelineOverlap => ({
  date: overlap.date,
  startMinute: overlap.startMinute,
  endMinute: overlap.endMinute,
  allocations: [overlapSide(overlap.allocations[0]), overlapSide(overlap.allocations[1])],
});

/**
 * One resource's day on the timeline, redacted for `viewer` before anything leaves the use case
 * (QG-2): built on the board row of that day, so leave keeps its project only when the viewer may
 * see its type and allocations are cut at a hidden employment end. After that end the viewer gets
 * no blocks, no working hours, no free time and no overlaps (AC-29), and the day's figure is
 * zero capacity, non-working, with no mark (AC-05).
 *
 * - Work is drawn at its interval on each working day it covers; leave fills the working hours
 *   as one block, and work on a leave day is drawn over it — overbooked, never an overlap (AC-22).
 * - A block reaching outside the working hours is marked (AC-26); with no working hours that day
 *   (outside the employment period, seen by an entitled viewer) every block is outside them; with
 *   an unknown capacity (incomplete record) none is marked.
 */
export const buildTimelineRow = (
  viewer: Viewer,
  date: IsoDate,
  resource: ResourceTerms,
  allocations: ReadonlyArray<AllocationInWindow>,
  projects: ReadonlyMap<ProjectId, ProjectInfo>,
  holidays: Holidays,
): TimelineRow => {
  const {
    cells: _weeklyCells,
    allocations: visible,
    ...row
  } = buildRow(
    viewer,
    { from: date, to: date, weeks: [] },
    resource,
    allocations,
    projects,
    holidays,
  );
  const terms = termsOf(resource);
  const visibility = employmentEndView(viewer, resource.employmentEnd);
  const [figures] = dayCells({ terms, allocations: visible }, holidays, date, date, visibility);
  if (figures === undefined) throw new Error('a one-day window has one day');
  const hidden = visibility.allocationsUntil !== null && date > visibility.allocationsUntil;
  if (hidden) {
    return {
      ...row,
      day: { ...figures, timeOverlap: false },
      workingHours: null,
      blocks: [],
      freeTime: [],
      overlaps: [],
    };
  }

  const hours = workingHoursOn(terms, holidays, date, resource.workingDayStart);
  const capacityKnown = Option.isSome(dailyCapacity(terms, holidays, date));
  const blocks = visible
    .flatMap((allocation) =>
      Option.toArray(blockOf(allocation, resource, holidays, date, hours)).map(
        (block): TimelineBlock => ({
          ...block,
          outsideWorkingHours: Option.match(hours, {
            onNone: () => capacityKnown,
            onSome: (within) => isOutsideWorkingHours(block.span, within),
          }),
        }),
      ),
    )
    .sort(
      (a, b) =>
        a.span.startMinute - b.span.startMinute ||
        Number(b.away) - Number(a.away) ||
        a.span.endMinute - b.span.endMinute,
    );
  const overlaps = timeOverlapsOf({ terms, allocations: visible }, holidays, date, date);
  const [day] = markTimeOverlaps([figures], overlaps);
  return {
    ...row,
    day: day ?? { ...figures, timeOverlap: false },
    workingHours: Option.getOrNull(hours),
    blocks,
    freeTime: Option.match(hours, {
      onNone: () => [],
      onSome: (within) =>
        freeSpans(
          within,
          blocks.map((block) => block.span),
        ),
    }),
    overlaps: overlaps.map(overlapOf),
  };
};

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
      rows: scope.resources.map((resource) =>
        buildTimelineRow(
          viewer,
          query.date,
          resource,
          scope.allocationsOf(resource.employeeId),
          scope.projects,
          scope.holidays,
        ),
      ),
    };
    return timeline;
  });
