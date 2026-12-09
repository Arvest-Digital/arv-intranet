import { Option } from 'effect';
import { dailyCapacity, type EmploymentTerms, type Holidays, type IsoDate } from './capacity';
import { TICKS_PER_MINUTE, type Ticks } from './ticks';

/**
 * Working hours and the time of day (schedule-daily-view AC-21, AC-26, AC-27; SAD §8 «Hour and
 * time arithmetic»). A time of day is minutes from midnight in the company time zone, 1440 = 24:00
 * (ADR-0002). Working hours are the working-day start plus the day's capacity plus the reserve
 * (working-day-lunch ADR-0001), cut at 24:00, computed exactly and never stored, so their end may fall off a 15-minute step or a whole minute for part-timers
 * (AC-27b). Every span here only copies or compares the endpoints it is given, so an exact end
 * stays exact.
 */

/** A span of one day from `startMinute` up to (not including) `endMinute`, minutes from midnight. */
export interface TimeSpan {
  readonly startMinute: number;
  readonly endMinute: number;
}

const MINUTES_PER_DAY = 1440;

/**
 * The working hours of a day worth `capacity`: from `startMinute` for `capacity` plus
 * `reserveMinutes` (AC-27, working-day-lunch ADR-0001), cut at 24:00 (owner ruling 2026-12-04).
 */
export const workingHours = (
  startMinute: number,
  capacity: Ticks,
  reserveMinutes: number,
): TimeSpan => ({
  startMinute,
  endMinute: Math.min(startMinute + capacity / TICKS_PER_MINUTE + reserveMinutes, MINUTES_PER_DAY),
});

/**
 * The resource's working hours on `date` from its working-day start (AC-21, AC-27). `None` when the
 * day has no capacity: a non-working day, a public holiday or a day outside the employment period
 * (non-working all day, AC-22), and an incomplete record, whose capacity is unknown (AC-06).
 */
export const workingHoursOn = (
  terms: EmploymentTerms,
  holidays: Holidays,
  date: IsoDate,
  workingDayStartMinute: number,
  reserveMinutes: number,
): Option.Option<TimeSpan> =>
  dailyCapacity(terms, holidays, date).pipe(
    Option.filter((capacity) => capacity > 0),
    Option.map((capacity) => workingHours(workingDayStartMinute, capacity, reserveMinutes)),
  );

/** The span's length in exact ticks (e.g. a block's hours on the timeline). */
export const spanTicks = (span: TimeSpan): Ticks =>
  Math.round((span.endMinute - span.startMinute) * TICKS_PER_MINUTE) as Ticks;

/**
 * The parts of `within` that none of `busy` covers, in time order (AC-21: working hours 09:00–17:00
 * with blocks at 09:00–13:00 and 14:00–16:00 leave 13:00–14:00 and 16:00–17:00 free). Busy spans
 * may overlap each other or reach outside `within`; empty parts are left out.
 */
export const freeSpans = (
  within: TimeSpan,
  busy: ReadonlyArray<TimeSpan>,
): ReadonlyArray<TimeSpan> => {
  const sorted = [...busy]
    .filter((span) => span.endMinute > span.startMinute)
    .sort((a, b) => a.startMinute - b.startMinute);
  const free: TimeSpan[] = [];
  let cursor = within.startMinute;
  for (const span of sorted) {
    if (cursor >= within.endMinute) break;
    if (span.startMinute > cursor) {
      free.push({ startMinute: cursor, endMinute: Math.min(span.startMinute, within.endMinute) });
    }
    if (span.endMinute > cursor) cursor = span.endMinute;
  }
  if (cursor < within.endMinute) free.push({ startMinute: cursor, endMinute: within.endMinute });
  return free;
};

/**
 * The parts of `span` outside `hours`: before their start and after their end, in time order
 * (AC-26: 17:00–19:00 against 09:00–17:00 is wholly outside). Only marked on the timeline; it never
 * warns.
 */
export const partsOutside = (span: TimeSpan, hours: TimeSpan): ReadonlyArray<TimeSpan> => {
  const parts: TimeSpan[] = [];
  if (span.startMinute < hours.startMinute) {
    parts.push({
      startMinute: span.startMinute,
      endMinute: Math.min(span.endMinute, hours.startMinute),
    });
  }
  if (span.endMinute > hours.endMinute) {
    parts.push({
      startMinute: Math.max(span.startMinute, hours.endMinute),
      endMinute: span.endMinute,
    });
  }
  return parts;
};

/** Part of `span` lies outside `hours` (the timeline block's mark, AC-26). */
export const isOutsideWorkingHours = (span: TimeSpan, hours: TimeSpan): boolean =>
  partsOutside(span, hours).length > 0;
