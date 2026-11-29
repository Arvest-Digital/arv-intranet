import { describe, expect, it } from 'vitest';
import {
  type BookedSegment,
  type EmploymentTerms,
  type Holidays,
  isoWeeksInRange,
} from './capacity';
import { overbookedDays, overbookedWeeks } from './overbooking';
import { hoursToTicks, minutesToTicks } from './ticks';
import {
  dailyFigures,
  type ResourceSchedule,
  summariseWeek,
  weeklyFigures,
} from './weekly-figures';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const WED = '2026-11-18';
const THU = '2026-11-19';
const FRI = '2026-11-20';
const SUN = '2026-11-22';
const SUN2 = '2026-11-29';

const NO_HOLIDAYS: Holidays = new Set();
const h = hoursToTicks;

type Alloc = { readonly id: string; readonly segments: ReadonlyArray<BookedSegment> };

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const work = (
  id: string,
  period: 'day' | 'week',
  hours: number,
  startsOn: string,
  endsOn: string,
): Alloc => ({
  id,
  segments: [
    {
      startsOn,
      endsOn,
      startsAtMinute: 540,
      endsAtMinute: 540 + (period === 'week' ? (hours * 60) / 5 : hours * 60),
    },
  ],
});

/** The overbooked days and weeks of `schedule` over whole ISO weeks `from`…`to`, as the board reads them. */
const overbookingOf = (
  schedule: ResourceSchedule,
  holidays: Holidays,
  from: string,
  to: string,
) => {
  const days = dailyFigures(schedule, holidays, from, to);
  const weeks = isoWeeksInRange(from, to).map((week) =>
    summariseWeek(
      week,
      days.filter((day) => day.date >= week.from && day.date <= week.to),
    ),
  );
  return { overbookedDays: overbookedDays(days), overbookedWeeks: overbookedWeeks(weeks, days) };
};

describe('AC-10: overbooked weeks', () => {
  it('lists only overbooked weeks, never weeks needing attention (AC-21b)', () => {
    const weeks = weeklyFigures(
      {
        terms: { ...fullTime, employmentEnd: WED },
        allocations: [work('a', 'week', 48, MON, SUN2)],
      },
      NO_HOLIDAYS,
      MON,
      SUN2,
    );
    expect(overbookedWeeks(weeks)).toEqual([]);
  });
});

describe('schedule-daily-view AC-06: a day over its daily capacity is overbooked', () => {
  // 8 h of daily capacity Monday to Friday, 8 h per day booked Monday to Wednesday.
  const monToWed = work('a', 'day', 8, MON, WED);

  it('the same rule reads a saved schedule: Wednesday over, week overbooked at 40/40', () => {
    const judged = overbookingOf(
      { terms: fullTime, allocations: [monToWed, work('b', 'day', 8, WED, THU)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays.map((d) => [d.date, d.over])).toEqual([[WED, h(8)]]);
    expect(judged.overbookedWeeks).toEqual([
      { weekStart: MON, capacity: h(40), allocated: h(40), over: h(0), overbookedDays: [WED] },
    ]);
  });

  it('judges exact ticks: a sliver over a day is overbooked, a day exactly full is not', () => {
    const sliver: Alloc = {
      id: 's',
      segments: [{ startsOn: THU, endsOn: THU, startsAtMinute: 540, endsAtMinute: 540 + 1 }],
    };
    const judged = overbookingOf(
      { terms: fullTime, allocations: [work('a', 'day', 8, MON, FRI), sliver] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays).toEqual([
      { date: THU, capacity: h(8), allocated: minutesToTicks(8 * 60 + 1), over: minutesToTicks(1) },
    ]);
    expect(judged.overbookedWeeks.map((w) => [w.over, w.overbookedDays])).toEqual([
      [minutesToTicks(1), [THU]],
    ]);
  });

  it('an incomplete record has no overbooked days (capacity unknown)', () => {
    const judged = overbookingOf(
      {
        terms: { ...fullTime, contractMinutes: null },
        allocations: [monToWed, work('b', 'day', 8, WED, THU)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged).toEqual({ overbookedDays: [], overbookedWeeks: [] });
  });

  it('a week needing attention is not overbooked, nor are its days past the employment end', () => {
    const judged = overbookingOf(
      {
        terms: { ...fullTime, employmentEnd: WED },
        allocations: [work('a', 'day', 16, MON, FRI)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    // Monday to Wednesday are within employment and over; Thursday and Friday need attention.
    expect(judged.overbookedDays.map((d) => d.date)).toEqual([MON, TUE, WED]);
    expect(judged.overbookedWeeks).toEqual([]);
  });
});
