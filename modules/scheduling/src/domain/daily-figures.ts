import { Option } from 'effect';
import { type Holidays, type IsoDate, isFullDay } from './capacity';
import {
  type CellState,
  cellState,
  type DayFigures,
  dailyFigures,
  type EndVisibility,
  FULL_VISIBILITY,
  overbookingThreshold,
  type ResourceSchedule,
  type ScheduledAllocation,
} from './weekly-figures';

/**
 * The day view (AC-01, AC-05, AC-07, AC-12): one cell per resource-day and the allocations as bars
 * across the days they cover. Built on the per-day figures of `weekly-figures.ts`, so the day view,
 * the weekly board and the free list share one capacity calendar (ADR-0005). Exact ticks only;
 * presenters round for display.
 */

/** One resource-day as the day view shows it. */
export interface DayCell extends DayFigures {
  /** The same states as a board cell, judged on this one day's figures. */
  readonly state: CellState;
  /**
   * Allocated above the day's capacity plus its reserve, on exact ticks (AC-07, working-day-lunch
   * ADR-0001 C2): a 9-hour day against 8 of capacity is not overbooked. A leave day that also
   * carries work is overbooked and still `away` (AC-01). Not set on a day needing attention
   * (AC-21b) or with unknown capacity (AC-06).
   */
  readonly overbooked: boolean;
}

/**
 * Whether one day is overbooked: allocated above daily capacity plus the day's reserve
 * (`overbookingThreshold`). Kept local to the day view until `overbooking.ts` exposes the per-day
 * rule; both must judge the same way.
 */
export const isDayOverbooked = (day: DayFigures): boolean => {
  const threshold = overbookingThreshold(day);
  return Option.isSome(threshold) && !day.needsAttention && day.allocated > threshold.value;
};

export const dayCell = (day: DayFigures): DayCell => ({
  ...day,
  state: cellState(day),
  overbooked: isDayOverbooked(day),
});

/**
 * One cell per day of `from`…`to` (inclusive). Bounding the window (one to four ISO weeks, AC-02,
 * AC-03) is the caller's job. A viewer who may not see the employment end gets zero capacity and
 * nothing allocated after it, so those days are non-working with no mark (AC-05).
 */
export const dayCells = (
  schedule: ResourceSchedule,
  holidays: Holidays,
  from: IsoDate,
  to: IsoDate,
  visibility: EndVisibility = FULL_VISIBILITY,
): ReadonlyArray<DayCell> => dailyFigures(schedule, holidays, from, to, visibility).map(dayCell);

/** An allocation drawn as one bar from `from` to `to` (inclusive), clipped to the window. */
export interface AllocationBar<A extends ScheduledAllocation = ScheduledAllocation> {
  readonly allocation: A;
  readonly from: IsoDate;
  readonly to: IsoDate;
  /** Leave (only `full-day` segments): labelled «away» or with its type, per visibility (AC-01). */
  readonly away: boolean;
}

/**
 * The bars of `allocations` over `from`…`to`: one per allocation, from its first to its last
 * segment day, clipped to the window. A bar spans the weekends and public holidays inside it
 * (AC-01). After a hidden employment end the bar stops at the end date and an allocation lying
 * wholly after it has no bar (AC-05). Allocations with no day in the window are left out.
 */
export const allocationBars = <A extends ScheduledAllocation>(
  allocations: ReadonlyArray<A>,
  from: IsoDate,
  to: IsoDate,
  visibility: EndVisibility = FULL_VISIBILITY,
): ReadonlyArray<AllocationBar<A>> => {
  const until =
    visibility.allocationsUntil !== null && visibility.allocationsUntil < to
      ? visibility.allocationsUntil
      : to;
  const bars: AllocationBar<A>[] = [];
  for (const allocation of allocations) {
    const { segments } = allocation;
    if (segments.length === 0) continue;
    let first = segments[0]?.startsOn ?? from;
    let last = segments[0]?.endsOn ?? to;
    for (const segment of segments) {
      if (segment.startsOn < first) first = segment.startsOn;
      if (segment.endsOn > last) last = segment.endsOn;
    }
    const barFrom = first < from ? from : first;
    const barTo = last > until ? until : last;
    if (barFrom > barTo) continue;
    bars.push({
      allocation,
      from: barFrom,
      to: barTo,
      away: segments.every(isFullDay),
    });
  }
  return bars;
};

/** One resource's row on the day view: its day cells and its bars. */
export interface DayRow<A extends ScheduledAllocation = ScheduledAllocation> {
  readonly days: ReadonlyArray<DayCell>;
  readonly bars: ReadonlyArray<AllocationBar<A>>;
}

export const dayRow = <A extends ScheduledAllocation>(
  schedule: ResourceSchedule<A>,
  holidays: Holidays,
  from: IsoDate,
  to: IsoDate,
  visibility: EndVisibility = FULL_VISIBILITY,
): DayRow<A> => ({
  days: dayCells(schedule, holidays, from, to, visibility),
  bars: allocationBars(schedule.allocations, from, to, visibility),
});
