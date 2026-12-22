import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { type BookedSegment, type Holidays, isoWeeksInRange, type ScheduleTerms } from './capacity';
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

const fullTime: ScheduleTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
  reserveMinutes: 60,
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

describe('schedule-daily-view AC-06: a day over its daily capacity and reserve is overbooked', () => {
  // 8 h of daily capacity Monday to Friday, 8 h per day booked Monday to Wednesday.
  const monToWed = work('a', 'day', 8, MON, WED);

  it('the same rule reads a saved schedule: Wednesday over, week overbooked at 40/40', () => {
    const judged = overbookingOf(
      { terms: fullTime, allocations: [monToWed, work('b', 'day', 8, WED, THU)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    // 16 h on Wednesday against 8 h of capacity and the 1 h reserve: 7 h over.
    expect(judged.overbookedDays.map((d) => [d.date, d.over])).toEqual([[WED, h(7)]]);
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
      { terms: fullTime, allocations: [work('a', 'day', 9, MON, FRI), sliver] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays).toEqual([
      { date: THU, capacity: h(8), allocated: minutesToTicks(9 * 60 + 1), over: minutesToTicks(1) },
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

describe('working-day-lunch AC-04: overbooked above the working window (ADR-0001 C2)', () => {
  const leave = (from: string, to: string): Alloc => ({
    id: 'leave',
    segments: [{ startsOn: from, endsOn: to, startsAtMinute: null, endsAtMinute: null }],
  });
  /** One laid-out day of start + estimate work, `from` minutes from midnight. */
  const day = (id: string, on: string, from: number, to: number): Alloc => ({
    id,
    segments: [{ startsOn: on, endsOn: on, startsAtMinute: from, endsAtMinute: to }],
  });

  const minutes = (id: string, on: string, length: number): Alloc => ({
    id,
    segments: [{ startsOn: on, endsOn: on, startsAtMinute: 540, endsAtMinute: 540 + length }],
  });

  it('a 9-hour day against 8 of capacity is fully booked, not overbooked; its figures stay 9/8', () => {
    const days = dailyFigures(
      { terms: fullTime, allocations: [minutes('a', MON, 9 * 60)] },
      NO_HOLIDAYS,
      MON,
      MON,
    );
    expect(days.map((d) => [d.allocated, d.capacity, d.reserve])).toEqual([
      [h(9), Option.some(h(8)), h(1)],
    ]);
    expect(overbookedDays(days)).toEqual([]);
  });

  it('9 h 15 against 8 of capacity is overbooked by 15 minutes', () => {
    const judged = overbookingOf(
      { terms: fullTime, allocations: [minutes('a', MON, 9 * 60 + 15)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays).toEqual([
      {
        date: MON,
        capacity: h(8),
        allocated: minutesToTicks(9 * 60 + 15),
        over: minutesToTicks(15),
      },
    ]);
    expect(judged.overbookedWeeks).toEqual([
      {
        weekStart: MON,
        capacity: h(40),
        allocated: minutesToTicks(9 * 60 + 15),
        over: h(0),
        overbookedDays: [MON],
      },
    ]);
  });

  it('a leave day carrying one hour of work is overbooked by that hour (no reserve on leave)', () => {
    const judged = overbookingOf(
      { terms: fullTime, allocations: [leave(TUE, TUE), minutes('a', TUE, 60)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays).toEqual([
      { date: TUE, capacity: h(8), allocated: h(9), over: h(1) },
    ]);
    expect(judged.overbookedWeeks.map((w) => w.overbookedDays)).toEqual([[TUE]]);
  });

  it('a day without capacity is overbooked by anything allocated on it (no reserve)', () => {
    // After the employment end, for a viewer who may not see that mark (AC-22): capacity zero,
    // the work still counted, so the day is judged without a reserve.
    const days = dailyFigures(
      { terms: { ...fullTime, employmentEnd: TUE }, allocations: [minutes('a', WED, 60)] },
      NO_HOLIDAYS,
      MON,
      SUN,
      { allocationsUntil: null, needingAttention: false },
    );
    expect(overbookedDays(days)).toEqual([
      { date: WED, capacity: h(0), allocated: h(1), over: h(1) },
    ]);
  });

  it('overtime AC-03: work laid out on a public holiday counts and is over; a date range skips it', () => {
    // A laid-out day (one day, with a time) counts on any day (overtime D-03, D-04): the threshold
    // on a public holiday is zero, so any work there is over. An older date range segment across
    // the holiday still books nothing on it.
    const days = dailyFigures(
      {
        terms: fullTime,
        allocations: [minutes('a', WED, 60), work('b', 'day', 1, TUE, THU)],
      },
      new Set([WED]),
      MON,
      SUN,
    );
    expect(days.find((d) => d.date === WED)).toMatchObject({ allocated: h(1), reserve: h(0) });
    expect(overbookedDays(days).map((d) => [d.date, d.over])).toEqual([[WED, h(1)]]);
  });

  it('overtime AC-03: a Saturday with work laid out by the clock is over, and so is its week', () => {
    const SAT = '2026-11-21';
    const judged = overbookingOf(
      {
        terms: fullTime,
        allocations: [day('o', SAT, 600, 840)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays.map((d) => [d.date, d.over])).toEqual([[SAT, h(4)]]);
    expect(judged.overbookedWeeks.map((w) => [w.over, w.overbookedDays])).toEqual([[h(0), [SAT]]]);
  });

  it('overtime AC-01: Mon 09:00–18:00 plus 18:00–21:00 by the clock is 12/8, 3 h over, the week names Monday', () => {
    const judged = overbookingOf(
      {
        terms: fullTime,
        allocations: [minutes('a', MON, 9 * 60), day('o', MON, 1080, 1260)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays).toEqual([
      { date: MON, capacity: h(8), allocated: h(12), over: h(3) },
    ]);
    expect(judged.overbookedWeeks.map((w) => w.overbookedDays)).toEqual([[MON]]);
  });

  it('overtime AC-02: a shifted day, Mon 15:00–20:00 by the clock, reads 5/8 and is not over', () => {
    const judged = overbookingOf(
      {
        terms: fullTime,
        allocations: [day('o', MON, 900, 1200)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged).toEqual({ overbookedDays: [], overbookedWeeks: [] });
  });

  it('a 45/40 week of five 9-hour days is not overbooked and reads partly booked', () => {
    const days = dailyFigures(
      { terms: fullTime, allocations: [work('a', 'day', 9, MON, FRI)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    const [week] = isoWeeksInRange(MON, SUN).map((slice) => summariseWeek(slice, days));
    expect(week).toMatchObject({ allocated: h(45), reserve: h(5), state: 'partly-booked' });
    expect(overbookedDays(days)).toEqual([]);
    expect(overbookedWeeks(week === undefined ? [] : [week], days)).toEqual([]);
  });

  it('a week with one 10-hour day is overbooked and names that day', () => {
    const judged = overbookingOf(
      {
        terms: fullTime,
        allocations: [work('a', 'day', 9, MON, TUE), minutes('b', WED, 10 * 60)],
      },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(judged.overbookedDays.map((d) => [d.date, d.over])).toEqual([[WED, h(1)]]);
    expect(judged.overbookedWeeks).toEqual([
      { weekStart: MON, capacity: h(40), allocated: h(28), over: h(0), overbookedDays: [WED] },
    ]);
  });

  it('a week above capacity plus the reserve of each day with capacity has hours over of its own', () => {
    // 46 h on the five days of a 40-hour week with a 1-hour reserve each: 1 h over the week's 45.
    const weeks = weeklyFigures(
      { terms: fullTime, allocations: [work('a', 'week', 46, MON, FRI)] },
      NO_HOLIDAYS,
      MON,
      SUN,
    );
    expect(overbookedWeeks(weeks).map((w) => [w.allocated, w.over])).toEqual([[h(46), h(1)]]);
  });
});
