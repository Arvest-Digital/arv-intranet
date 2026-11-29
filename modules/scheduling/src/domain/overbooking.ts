import { Option } from 'effect';
import type { IsoDate } from './capacity';
import { subtractTicks, type Ticks, ZERO_TICKS } from './ticks';
import type { DayFigures, WeekFigures } from './weekly-figures';

/**
 * Overbooking (resource-scheduling AC-10, AC-19c; schedule-daily-view AC-06, AC-07): one rule for
 * every read view (SAD §8 «Overbooking and overlap rule»). Saves never ask to confirm overbooking
 * (schedule-effort-allocations D-16). A day is overbooked when its allocated ticks exceed its daily
 * capacity; a week when its ticks exceed its capacity or it has an overbooked day. Exact ticks, no
 * rounding (resource-scheduling ADR-0009).
 */

/** An overbooked day with its exact figures (AC-06: «overbooked on Wednesday by 8 hours»). */
export interface DayOver {
  readonly date: IsoDate;
  readonly capacity: Ticks;
  readonly allocated: Ticks;
  /** Always above zero. */
  readonly over: Ticks;
}

/** An overbooked week with its exact figures (AC-10: «8 hours over in that week»). */
export interface WeekOver {
  readonly weekStart: IsoDate;
  readonly capacity: Ticks;
  readonly allocated: Ticks;
  /**
   * The week's own hours over its capacity; zero when only its days are overbooked (AC-06: a
   * «40/40» week overbooked on Wednesday has no hours over of its own).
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
  days.flatMap((day) =>
    Option.isSome(day.capacity) && !day.needsAttention && day.allocated > day.capacity.value
      ? [
          {
            date: day.date,
            capacity: day.capacity.value,
            allocated: day.allocated,
            over: subtractTicks(day.allocated, day.capacity.value),
          },
        ]
      : [],
  );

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
    const named = daysOver
      .filter((day) => day.date >= week.from && day.date <= week.to)
      .map((day) => day.date);
    if (week.allocated <= capacity && named.length === 0) return [];
    return [
      {
        weekStart: week.weekStart,
        capacity,
        allocated: week.allocated,
        over: week.allocated > capacity ? subtractTicks(week.allocated, capacity) : ZERO_TICKS,
        overbookedDays: named,
      },
    ];
  });
};
