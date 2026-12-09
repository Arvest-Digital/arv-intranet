import {
  type EmploymentTerms,
  eachDay,
  type Holidays,
  type IsoDate,
  isWorkingDay,
} from './capacity';
import type { TimeSpan } from './working-hours';

/**
 * Time overlaps (schedule-daily-view AC-25; SAD §8 «Overbooking and overlap rule»): a resource is
 * booked twice when two of its non-leave allocations share time on the same day. Leave has no
 * interval and never takes part: work on a leave day is caught by overbooking only (AC-22). Spans
 * are half-open, so intervals that only touch (one ends at 13:00, the next starts at 13:00) do not
 * overlap.
 */

/**
 * The part of an allocation segment the overlap check needs (structurally matches the stored
 * segment with its daily interval, ADR-0002). Both minutes are null exactly for leave.
 */
export interface TimedSegment {
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
  readonly startsAtMinute: number | null;
  readonly endsAtMinute: number | null;
}

export interface TimedAllocation {
  /** The allocation's identity, the same before and after a change (pairs are matched by it). */
  readonly id: string;
  readonly segments: ReadonlyArray<TimedSegment>;
}

/** One resource: the terms that decide its working days and its allocations. */
export interface TimedSchedule<A extends TimedAllocation = TimedAllocation> {
  readonly terms: EmploymentTerms;
  readonly allocations: ReadonlyArray<A>;
}

/** Two allocations booked at the same time on `date`, from `startMinute` to `endMinute`. */
export interface TimeOverlap<A extends TimedAllocation = TimedAllocation> extends TimeSpan {
  readonly date: IsoDate;
  /** Both sides, in the order of the schedule's allocations (the warning names both projects). */
  readonly allocations: readonly [A, A];
}

/** The overlap of two spans; `null` when they share no time (touching ends included). */
export const overlapOf = (a: TimeSpan, b: TimeSpan): TimeSpan | null => {
  const startMinute = Math.max(a.startMinute, b.startMinute);
  const endMinute = Math.min(a.endMinute, b.endMinute);
  return startMinute < endMinute ? { startMinute, endMinute } : null;
};

/**
 * The interval `allocation` is booked at on `date`: the one of its segment covering the date, on a
 * working day that is not a public holiday, as its hours are counted (AC-23: «at that time on
 * every working day it covers»). The employment period is not applied, as for the hours. `null`
 * for leave and on days it books nothing.
 */
const intervalOn = (
  allocation: TimedAllocation,
  terms: EmploymentTerms,
  holidays: Holidays,
  date: IsoDate,
): TimeSpan | null => {
  if (!isWorkingDay(terms, holidays, date)) return null;
  const segment = allocation.segments.find((s) => date >= s.startsOn && date <= s.endsOn);
  if (segment === undefined || segment.startsAtMinute === null || segment.endsAtMinute === null) {
    return null;
  }
  return { startMinute: segment.startsAtMinute, endMinute: segment.endsAtMinute };
};

/**
 * Every time overlap of `schedule` over `from`…`to` (inclusive), by date then by start: one per
 * pair of allocations sharing time on a day, so three allocations booked at once give three pairs.
 */
export const timeOverlapsOf = <A extends TimedAllocation>(
  schedule: TimedSchedule<A>,
  holidays: Holidays,
  from: IsoDate,
  to: IsoDate,
): ReadonlyArray<TimeOverlap<A>> => {
  const { terms, allocations } = schedule;
  const overlaps: TimeOverlap<A>[] = [];
  for (const date of eachDay(from, to)) {
    const booked = allocations.flatMap((allocation) => {
      const span = intervalOn(allocation, terms, holidays, date);
      return span === null ? [] : [{ allocation, span }];
    });
    const day: TimeOverlap<A>[] = [];
    booked.forEach((first, i) => {
      for (const second of booked.slice(i + 1)) {
        const shared = overlapOf(first.span, second.span);
        if (shared !== null) {
          day.push({ date, ...shared, allocations: [first.allocation, second.allocation] });
        }
      }
    });
    day.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
    overlaps.push(...day);
  }
  return overlaps;
};
