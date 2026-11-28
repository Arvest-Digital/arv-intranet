import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import type { EmploymentTerms } from './capacity';
import { canEverWork, type WorkCalendar, workingSlotOn } from './work-calendar';

const MON = '2026-11-16';
const TUE = '2026-11-17';
const FRI = '2026-11-20';
const SAT = '2026-11-21';

const fullTime: EmploymentTerms = {
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2020-01-01',
  employmentEnd: null,
};

const calendar = (overrides: Partial<WorkCalendar> = {}): WorkCalendar => ({
  terms: fullTime,
  holidays: new Set(),
  leaveDays: new Set(),
  workingDayStartMinute: 540,
  ...overrides,
});

const slot = (startMinute: number, endMinute: number) => Option.some({ startMinute, endMinute });

describe('workingSlotOn', () => {
  it.each([
    ['a full-time working day is 09:00–17:00', calendar(), MON, slot(540, 1020)],
    [
      'the working-day start moves the slot',
      calendar({ workingDayStartMinute: 480 }),
      MON,
      slot(480, 960),
    ],
    [
      "a part-timer's 32 h over 5 days is 09:00–15:24 (6 h 24 min)",
      calendar({ terms: { ...fullTime, contractMinutes: 32 * 60 } }),
      MON,
      slot(540, 924),
    ],
    [
      'an end off a whole minute is cut to the whole minute before it (38 h over 7 days)',
      calendar({
        terms: { ...fullTime, contractMinutes: 38 * 60, workingDays: [1, 2, 3, 4, 5, 6, 7] },
      }),
      MON,
      slot(540, 865),
    ],
    [
      'a day reaching past midnight stops at 24:00',
      calendar({ workingDayStartMinute: 1200 }),
      MON,
      slot(1200, 1440),
    ],
    [
      'the last day of employment still works',
      calendar({ terms: { ...fullTime, employmentEnd: MON } }),
      MON,
      slot(540, 1020),
    ],
    [
      'the first day of employment works',
      calendar({ terms: { ...fullTime, employmentStart: MON } }),
      MON,
      slot(540, 1020),
    ],
  ])('%s', (_, cal, date, expected) => {
    expect(workingSlotOn(cal, date)).toEqual(expected);
  });

  it.each([
    ['a weekend day', calendar(), SAT],
    ['a public holiday', calendar({ holidays: new Set([TUE]) }), TUE],
    ['a leave day', calendar({ leaveDays: new Set([TUE]) }), TUE],
    ['a non-working weekday', calendar({ terms: { ...fullTime, workingDays: [1, 2, 3, 4] } }), FRI],
    [
      'a day before the employment start',
      calendar({ terms: { ...fullTime, employmentStart: TUE } }),
      MON,
    ],
    [
      'a day after the employment end',
      calendar({ terms: { ...fullTime, employmentEnd: MON } }),
      TUE,
    ],
    [
      'an incomplete record (unknown capacity)',
      calendar({ terms: { ...fullTime, contractMinutes: null } }),
      MON,
    ],
    ['zero contract hours', calendar({ terms: { ...fullTime, contractMinutes: 0 } }), MON],
  ])('has no working time on %s', (_, cal, date) => {
    expect(workingSlotOn(cal, date)).toEqual(Option.none());
  });
});

describe('canEverWork', () => {
  it('is true for a complete record with working days and contract hours', () => {
    expect(canEverWork(calendar())).toBe(true);
  });

  it.each([
    ['an incomplete record', calendar({ terms: { ...fullTime, employmentStart: null } })],
    ['no working days', calendar({ terms: { ...fullTime, workingDays: [] } })],
    ['zero contract hours', calendar({ terms: { ...fullTime, contractMinutes: 0 } })],
    [
      'less than a minute a day',
      calendar({ terms: { ...fullTime, contractMinutes: 1, workingDays: [1, 2] } }),
    ],
  ])('is false for %s', (_, cal) => {
    expect(canEverWork(cal)).toBe(false);
  });
});
