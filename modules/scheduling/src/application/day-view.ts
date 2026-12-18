import { type ProjectId, Today } from '@arv/kernel';
import type { ResourceTerms } from '@arv/org';
import type { ProjectInfo } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import { eachDay, type Holidays } from '../domain/capacity';
import { type DayCell, dayCells } from '../domain/daily-figures';
import { DayWindowOutOfRange } from '../domain/errors';
import { type DayOver, overbookedDays as daysOverOf } from '../domain/overbooking';
import { type TimeOverlap, timeOverlapsOf } from '../domain/time-overlap';
import { employmentEndView, type Viewer } from '../domain/visibility';
import { type WeekFigures, weeksOfDays } from '../domain/weekly-figures';
import { type TimeSpan, workingHoursOn } from '../domain/working-hours';
import { termsOf } from './allocations/context';
import {
  BOARD_WEEKS,
  type BoardQuery,
  type BoardRow,
  type BoardWindow,
  boardScope,
  boardWindow,
  buildRow,
  onlyProject,
  visibleAllocations,
} from './board';
import { withLoggedTime } from './logged-time';
import type { AllocationInWindow } from './ports';
import { requireBoardViewer, withOwnEmployee } from './viewer';

/** Weeks of day columns shown by default (schedule-daily-view AC-12: two by default). */
export const DAY_VIEW_WEEKS = 2;
/** Weeks of day columns at most (schedule-daily-view AC-02, AC-03). */
export const DAY_VIEW_MAX_WEEKS = 4;

/** The day-view query as the URL carries it: a board query with 1 to 4 weeks (ADR-0001). */
export type DayViewQuery = BoardQuery;

/** A day-view window: whole ISO weeks, with each of their days. */
export interface DayWindow extends BoardWindow {
  /** Every date from `from` to `to`, one per day column. */
  readonly days: ReadonlyArray<IsoDate>;
}

/**
 * The window of `weeks` weeks of day columns starting in the week of `from` (AC-02, AC-03): 1 to
 * 4 weeks within the board's limits (12 months back, 52 weeks ahead). Otherwise →
 * `DayWindowOutOfRange`, also for a `weeks` that is not a whole number in 1–4.
 */
export const dayWindow = (
  today: IsoDate,
  from: IsoDate | undefined,
  weeks: number = DAY_VIEW_WEEKS,
): Effect.Effect<DayWindow, DayWindowOutOfRange> =>
  // A `weeks` outside 1–4 is sent on as one more than the board allows, which it refuses with its limits.
  boardWindow(
    today,
    from,
    Number.isInteger(weeks) && weeks >= 1 && weeks <= DAY_VIEW_MAX_WEEKS ? weeks : BOARD_WEEKS + 1,
  ).pipe(
    Effect.mapError(
      ({ earliestFrom, latestTo }) =>
        new DayWindowOutOfRange({ earliestFrom, latestTo, maxWeeks: DAY_VIEW_MAX_WEEKS }),
    ),
    Effect.map((window) => ({ ...window, days: eachDay(window.from, window.to) })),
  );

/** One ISO week of a day-view row: the board's week figures plus the days overbooked in it. */
export interface DayViewWeek extends WeekFigures {
  /** Its overbooked days, in date order (schedule-daily-view AC-06, AC-07). */
  readonly overbookedDays: ReadonlyArray<IsoDate>;
  /** The same days with their figures, for «Wed +8h» (design V3). */
  readonly daysOver: ReadonlyArray<DayOver>;
}

/** One resource-day of the day views and the timeline. */
export interface DayViewCell extends DayCell {
  /** The day has a time overlap between two non-leave allocations (schedule-daily-view AC-25). */
  readonly timeOverlap: boolean;
  /**
   * The day's working window: start + capacity + reserve, cut at 24:00 (working-day-lunch
   * ADR-0001 D1). Null on a day without one — non-working, a public holiday, an incomplete record,
   * or after an employment end hidden from the viewer — as the timeline's `workingHours`.
   */
  readonly workingHours: TimeSpan | null;
}

/**
 * Marks the days of `days` on which `overlaps` fall (AC-25: timeline, day view, own day view) and
 * gives each its working window from `hoursOf`.
 */
export const markTimeOverlaps = (
  days: ReadonlyArray<DayCell>,
  overlaps: ReadonlyArray<TimeOverlap>,
  hoursOf: (day: DayCell) => TimeSpan | null,
): ReadonlyArray<DayViewCell> => {
  const dates = new Set(overlaps.map((overlap) => overlap.date));
  return days.map((day) => ({
    ...day,
    timeOverlap: dates.has(day.date),
    workingHours: hoursOf(day),
  }));
};

/**
 * The working window of `day` for `resource` (working-day-lunch ADR-0001 D1): null when the day
 * has no capacity as the viewer sees it, so a day after a hidden employment end (zero capacity,
 * AC-29) gets none.
 */
const workingHoursOf =
  (resource: ResourceTerms, holidays: Holidays) =>
  (day: DayCell): TimeSpan | null =>
    Option.isSome(day.capacity) && day.capacity.value > 0
      ? Option.getOrNull(
          workingHoursOn(
            termsOf(resource),
            holidays,
            day.date,
            resource.workingDayStart,
            resource.reserveMinutes,
          ),
        )
      : null;

/** One resource row of the day view, already redacted for the viewer. */
export interface DayViewRow extends Omit<BoardRow, 'cells'> {
  /** One per day column, in exact ticks (AC-01), marked where time overlaps (AC-25). */
  readonly days: ReadonlyArray<DayViewCell>;
  /** One per ISO week, the same figures as the board: never sums of rounded days. */
  readonly weeks: ReadonlyArray<DayViewWeek>;
  /**
   * When the resource's working day starts, in minutes from midnight (schedule-effort-allocations
   * T17): with each day's capacity it gives that day's working hours, as on the timeline. Null when
   * no day of the window has working hours the viewer may see — an incomplete record, or every day
   * non-working or after an employment end hidden from the viewer — the same days the timeline
   * sends `workingHours: null`.
   */
  readonly workingDayStartMinute: number | null;
}

export interface DayView extends DayWindow {
  /** One per resource whose employment period overlaps the window, by full name (AC-01). */
  readonly rows: ReadonlyArray<DayViewRow>;
}

/**
 * A week is overbooked when its hours exceed its capacity plus the reserve of its days or it has
 * an overbooked day (AC-07, working-day-lunch ADR-0001 C2). A
 * week needing attention or of an incomplete record keeps that state (AC-06, AC-21b).
 */
const dayViewWeek = (week: WeekFigures, days: ReadonlyArray<DayCell>): DayViewWeek => {
  const overbookedDays = days.filter((day) => day.overbooked).map((day) => day.date);
  return {
    ...week,
    state: week.state === 'partly-booked' && overbookedDays.length > 0 ? 'overbooked' : week.state,
    overbookedDays,
    daysOver: daysOverOf(days),
  };
};

/**
 * One resource's day-view row, redacted for `viewer` before anything leaves the use case (QG-2):
 * leave keeps its project only when the viewer may see its type; a hidden employment end is sent
 * as `null`, and after it the days have zero capacity with nothing allocated, no overbooking, no
 * overlap and no needing-attention mark, and allocations are cut at it (AC-05, AC-22, AC-29). Time
 * overlaps are found among the allocations the viewer may see (AC-25). Under the summary, the
 * board's project rows and leave row (D-15, AC-14).
 */
export const buildDayViewRow = (
  viewer: Viewer,
  window: DayWindow,
  resource: ResourceTerms,
  allocations: ReadonlyArray<AllocationInWindow>,
  projects: ReadonlyMap<ProjectId, ProjectInfo>,
  holidays: Holidays,
): DayViewRow => {
  const { cells: _weeklyCells, ...row } = buildRow(
    viewer,
    window,
    resource,
    allocations,
    projects,
    holidays,
  );
  const visibility = employmentEndView(viewer, resource.employmentEnd);
  const terms = termsOf(resource);
  const days = dayCells({ terms, allocations }, holidays, window.from, window.to, visibility);
  const overlaps = timeOverlapsOf(
    { terms, allocations: visibleAllocations(viewer, resource, allocations) },
    holidays,
    window.from,
    window.to,
  );
  const working = days.some((day) => Option.isSome(day.capacity) && day.capacity.value > 0);
  return {
    ...row,
    workingDayStartMinute: working ? resource.workingDayStart : null,
    days: markTimeOverlaps(days, overlaps, workingHoursOf(resource, holidays)),
    weeks: weeksOfDays(days, window.from, window.to).map(({ week }) =>
      dayViewWeek(
        week,
        days.filter((day) => day.date >= week.from && day.date <= week.to),
      ),
    ),
  };
};

/**
 * Critical flow 1: the day view of the board for a window of 1 to 4 weeks, redacted for this
 * call's actor (schedule-daily-view AC-01 to AC-05; ADR-0001, ADR-0005).
 *
 * - A window of more than 4 weeks, or starting more than 12 months back or ending more than 52
 *   weeks ahead → `DayWindowOutOfRange`, nothing read (AC-03).
 * - Neither view-whole-board nor edit-allocations → `PermissionDenied`, nothing read (AC-04); the
 *   web then offers the own day view.
 * - The same rows and filters as the board (AC-01, AC-02), each with one cell per day and the
 *   board's week figures, judged per day and per week (AC-07).
 * - Leave shows as «away» without its project unless the viewer may see its type; employment
 *   ends, allocations after them and needing-attention marks are hidden from viewers who may not
 *   see them (AC-05, QG-2).
 */
export const getDayView = (query: DayViewQuery = {}) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;
    const window = yield* dayWindow(today, query.from, query.weeks);
    const boardViewer = yield* requireBoardViewer;
    const viewer = yield* withOwnEmployee(boardViewer);
    const scope = yield* boardScope(viewer, window, query);
    const view: DayView = {
      ...window,
      rows: yield* withLoggedTime(
        scope.resources
          .map((resource) =>
            buildDayViewRow(
              viewer,
              window,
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
    return view;
  });
