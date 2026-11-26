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

/** A day's overlapping time: the sum over its overlapping pairs, in minutes. */
const overlapMinutesByDate = (
  overlaps: ReadonlyArray<TimeOverlap<TimedAllocation>>,
): ReadonlyMap<IsoDate, number> => {
  const byDate = new Map<IsoDate, number>();
  for (const overlap of overlaps) {
    const minutes = overlap.endMinute - overlap.startMinute;
    byDate.set(overlap.date, (byDate.get(overlap.date) ?? 0) + minutes);
  }
  return byDate;
};

/** An overlap's day and pair of allocations, whichever order the pair is in. */
const pairKey = (overlap: TimeOverlap<TimedAllocation>): string => {
  const [a, b] = overlap.allocations;
  const ids = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
  return JSON.stringify([overlap.date, ...ids]);
};

/**
 * The overlaps of `after` on the days it makes worse than `before` (AC-25, like `madeWorse` for
 * overbooking, AC-08): a day counts when it gains an overlap it did not have — a pair of
 * allocations (by id, in either order) that did not overlap on that day before — or its
 * overlapping time grows, which includes extending an overlapping allocation onto new days. A
 * day's overlapping time sums its pairs, so a third allocation booked at an already double-booked
 * time makes the day worse; a new pair replacing an old one of the same length makes it worse too,
 * while the same pair moved within the day at the same length does not. Only days from `today` on
 * count (AC-09b). Every overlap of a worse day is named, as the warning lists the day.
 */
export const overlapImpact = <A extends TimedAllocation>(
  before: ReadonlyArray<TimeOverlap<TimedAllocation>>,
  after: ReadonlyArray<TimeOverlap<A>>,
  today: IsoDate,
): ReadonlyArray<TimeOverlap<A>> => {
  const was = overlapMinutesByDate(before);
  const now = overlapMinutesByDate(after);
  const hadPair = new Set(before.map(pairKey));
  const worse = new Set<IsoDate>();
  for (const overlap of after) {
    if (overlap.date < today) continue;
    if (
      !hadPair.has(pairKey(overlap)) ||
      (now.get(overlap.date) ?? 0) > (was.get(overlap.date) ?? 0)
    ) {
      worse.add(overlap.date);
    }
  }
  return after.filter((overlap) => worse.has(overlap.date));
};
