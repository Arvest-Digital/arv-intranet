import { Option } from 'effect';
import type { IsoDate } from './capacity';
import { addTicks, subtractTicks, type Ticks, ZERO_TICKS } from './ticks';
import { type DayFigures, overbookingThreshold, type WeekFigures } from './weekly-figures';

/**
 * Overbooking (resource-scheduling AC-10, AC-19c; schedule-daily-view AC-06, AC-07): one rule for
 * every read view (SAD §8 «Overbooking and overlap rule»). Saves never ask to confirm overbooking
 * (schedule-effort-allocations D-16). Exact ticks, no rounding (resource-scheduling ADR-0009).
 *
 * Above the working window (working-day-lunch ADR-0001 C2, open question 1 ruled 2026-12-04): a day
 * with capacity is overbooked when its allocated ticks exceed its capacity plus the reserve; a leave
 * day when it carries any work (above its capacity); a day without capacity when anything is
 * allocated. A week when its ticks exceed its capacity plus the reserve of each of its days with
 * capacity (`WeekFigures.reserve`), or it has an overbooked day. So a 9-hour day against 8 of
 * capacity, or five of them (45/40), is fully booked, not overbooked; the figures themselves stay
 * against capacity.
 */

/** An overbooked day with its exact figures (AC-06: «overbooked on Wednesday by 8 hours»). */
export interface DayOver {
  readonly date: IsoDate;
  readonly capacity: Ticks;
  readonly allocated: Ticks;
  /** The hours over capacity plus the day's reserve; always above zero. */
  readonly over: Ticks;
}

/** An overbooked week with its exact figures (AC-10: «8 hours over in that week»). */
export interface WeekOver {
  readonly weekStart: IsoDate;
  readonly capacity: Ticks;
  readonly allocated: Ticks;
  /**
   * The week's own hours over its capacity plus its reserve; zero when only its days are
   * overbooked (AC-06: a «40/40» week overbooked on Wednesday has no hours over of its own).
   */
  readonly over: Ticks;
  /** Its overbooked days, in date order (AC-06: «naming Wednesday as the overbooked day»). */
  readonly overbookedDays: ReadonlyArray<IsoDate>;
}

/**
 * The overbooked days among `days`. A day of an incomplete record (capacity unknown, AC-06) or
 * needing attention (hours outside the employment period, AC-21b) is never overbooked.
 */
export const overbookedDays = (days: ReadonlyArray<DayFigures>): ReadonlyArray<DayOver> =>
  days.flatMap((day) => {
    const threshold = overbookingThreshold(day);
    return Option.isSome(day.capacity) &&
      Option.isSome(threshold) &&
      !day.needsAttention &&
      day.allocated > threshold.value
      ? [
          {
            date: day.date,
            capacity: day.capacity.value,
            allocated: day.allocated,
            over: subtractTicks(day.allocated, threshold.value),
          },
        ]
      : [];
  });

/**
 * The overbooked weeks among `weeks`, each naming its overbooked days among `days`. A week needing
 * attention or of an incomplete record is never overbooked (AC-06, AC-21b). Without `days` only the
 * weekly total is judged.
 */
export const overbookedWeeks = (
  weeks: ReadonlyArray<WeekFigures>,
  days: ReadonlyArray<DayFigures> = [],
): ReadonlyArray<WeekOver> => {
  const daysOver = overbookedDays(days);
  return weeks.flatMap((week) => {
    if (Option.isNone(week.capacity) || week.needsAttention) return [];
    const capacity = week.capacity.value;
    const threshold = addTicks(capacity, week.reserve);
    const named = daysOver
      .filter((day) => day.date >= week.from && day.date <= week.to)
      .map((day) => day.date);
    if (week.allocated <= threshold && named.length === 0) return [];
    return [
      {
        weekStart: week.weekStart,
        capacity,
        allocated: week.allocated,
        over: week.allocated > threshold ? subtractTicks(week.allocated, threshold) : ZERO_TICKS,
        overbookedDays: named,
      },
    ];
  });
};
