import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import type { EmploymentTerms, Holidays } from './capacity';
import { hoursToTicks, minutesToTicks } from './ticks';
import {
  freeSpans,
  isOutsideWorkingHours,
  partsOutside,
  spanTicks,
  type TimeSpan,
  workingHours,
  workingHoursOn,
} from './working-hours';

const TUE = '2026-11-17';
const WED = '2026-11-18';
const SAT = '2026-11-21';
const NO_HOLIDAYS: Holidays = new Set();

const at = (start: string, end: string): TimeSpan => {
  const minute = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  return { startMinute: minute(start), endMinute: minute(end) };
};

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

describe('workingHours', () => {
  it.each([
    [
      '40 h over 5 days from 09:00 → 09:00–18:00 with the reserve hour (AC-21, working-day-lunch AC-01)',
      540,
      hoursToTicks(8),
      at('09:00', '18:00'),
    ],
    ['20 h over 5 days from 09:00 → 09:00–14:00', 540, hoursToTicks(4), at('09:00', '14:00')],
    [
      '40 h over 5 days from 08:00 → 08:00–17:00 (AC-27)',
      480,
      hoursToTicks(8),
      at('08:00', '17:00'),
    ],
    [
      '32 h over 5 days → 09:00–16:24, off a 15-minute step and shown exactly (AC-27b)',
      540,
      minutesToTicks(384),
      at('09:00', '16:24'),
    ],
    [
      '8 h from 15:15 → cut at 24:00 (working-day-lunch open question 3)',
      915,
      hoursToTicks(8),
      { startMinute: 915, endMinute: 1440 },
    ],
  ])('%s', (_, start, capacity, expected) => {
    expect(workingHours(start, capacity, 60)).toEqual(expected);
  });

  it('keeps an end off a whole minute exact', () => {
    // 25 h over 7 days: 214 2/7 minutes a day.
    const hours = workingHours(540, minutesToTicks((25 * 60) / 7), 60);
    expect(spanTicks(hours)).toBe(minutesToTicks((25 * 60) / 7 + 60));
  });
});

describe('workingHoursOn', () => {
  it('is start + daily capacity + reserve on a working day (AC-21, working-day-lunch AC-01)', () => {
    expect(workingHoursOn(fullTime, NO_HOLIDAYS, TUE, 540, 60)).toEqual(
      Option.some(at('09:00', '18:00')),
    );
  });

  it('is cut at 24:00 (working-day-lunch open question 3)', () => {
    expect(workingHoursOn(fullTime, NO_HOLIDAYS, TUE, 915, 60)).toEqual(
      Option.some({ startMinute: 915, endMinute: 1440 }),
    );
  });

  it.each([
    ['a non-working day', fullTime, NO_HOLIDAYS, SAT],
    ['a public holiday (AC-22)', fullTime, new Set([WED]), WED],
    [
      'a day after the employment end',
      { ...fullTime, employmentEnd: '2026-11-16' },
      NO_HOLIDAYS,
      TUE,
    ],
    ['an incomplete record (AC-06)', { ...fullTime, contractMinutes: null }, NO_HOLIDAYS, TUE],
  ])('has none on %s', (_, terms, holidays, date) => {
    expect(workingHoursOn(terms, holidays, date, 540, 60)).toEqual(Option.none());
  });
});

describe('freeSpans', () => {
  it('AC-21: 09:00–13:00 and 14:00–16:00 in 09:00–17:00 leave 13:00–14:00 and 16:00–17:00', () => {
    expect(freeSpans(at('09:00', '17:00'), [at('14:00', '16:00'), at('09:00', '13:00')])).toEqual([
      at('13:00', '14:00'),
      at('16:00', '17:00'),
    ]);
  });

  it('is all of the working hours with nothing booked', () => {
    expect(freeSpans(at('09:00', '17:00'), [])).toEqual([at('09:00', '17:00')]);
  });

  it('is nothing when leave fills the working hours (AC-22)', () => {
    expect(freeSpans(at('09:00', '17:00'), [at('09:00', '17:00')])).toEqual([]);
  });

  it('merges overlapping and touching blocks and ignores parts outside the working hours', () => {
    expect(
      freeSpans(at('09:00', '17:00'), [
        at('07:00', '10:00'),
        at('09:30', '11:00'),
        at('11:00', '12:00'),
        at('16:30', '19:00'),
      ]),
    ).toEqual([at('12:00', '16:30')]);
  });

  it('keeps an exact working-day end off a step (AC-27b)', () => {
    expect(freeSpans(at('09:00', '15:24'), [at('09:00', '15:00')])).toEqual([at('15:00', '15:24')]);
  });
});

describe('partsOutside', () => {
  const hours = at('09:00', '17:00');

  it.each([
    ['AC-26: 17:00–19:00 is wholly outside', at('17:00', '19:00'), [at('17:00', '19:00')]],
    ['inside is not outside', at('09:00', '17:00'), []],
    ['an early start', at('08:00', '10:00'), [at('08:00', '09:00')]],
    ['a late end', at('16:00', '18:00'), [at('17:00', '18:00')]],
    ['both sides', at('07:00', '19:00'), [at('07:00', '09:00'), at('17:00', '19:00')]],
    ['wholly before', at('06:00', '08:00'), [at('06:00', '08:00')]],
  ])('%s', (_, span, expected) => {
    expect(partsOutside(span, hours)).toEqual(expected);
    expect(isOutsideWorkingHours(span, hours)).toBe(expected.length > 0);
  });
});

describe('AC-21 one-day timeline row', () => {
  it('09:00–13:00 + 14:00–16:00 on a 40-hour week is «6/8» with free 13:00–14:00 and 16:00–18:00', () => {
    const hours = Option.getOrThrow(workingHoursOn(fullTime, NO_HOLIDAYS, TUE, 540, 60));
    const blocks = [at('09:00', '13:00'), at('14:00', '16:00')];
    const booked = blocks.reduce((sum, span) => sum + spanTicks(span), 0);
    expect(booked).toBe(hoursToTicks(6));
    expect(spanTicks(hours)).toBe(hoursToTicks(9));
    expect(freeSpans(hours, blocks)).toEqual([at('13:00', '14:00'), at('16:00', '18:00')]);
    expect(blocks.some((span) => isOutsideWorkingHours(span, hours))).toBe(false);
  });

  it('a day booked to capacity, 09:00–17:00, keeps 17:00–18:00 free (open question 5)', () => {
    const hours = Option.getOrThrow(workingHoursOn(fullTime, NO_HOLIDAYS, TUE, 540, 60));
    expect(freeSpans(hours, [at('09:00', '17:00')])).toEqual([at('17:00', '18:00')]);
  });
});
