import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import type { EmploymentTerms } from './capacity';
import {
  byClockByEstimate,
  canEverWork,
  usualWindowMinutes,
  type WorkCalendar,
  workingSlotOn,
} from './work-calendar';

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
  reserveMinutes: 60,
  ...overrides,
});

const slot = (startMinute: number, endMinute: number) => Option.some({ startMinute, endMinute });

describe('workingSlotOn', () => {
  it.each([
    [
      'a full-time working day is 09:00–18:00 with the reserve hour (working-day-lunch AC-01)',
      calendar(),
      MON,
      slot(540, 1080),
    ],
    [
      'without a reserve it is the capacity alone, 09:00–17:00',
      calendar({ reserveMinutes: 0 }),
      MON,
      slot(540, 1020),
    ],
    [
      '20 h over 5 days is 09:00–14:00 (working-day-lunch AC-02)',
      calendar({ terms: { ...fullTime, contractMinutes: 20 * 60 } }),
      MON,
      slot(540, 840),
    ],
    [
      '8 h from 15:15 is cut at 24:00, less than the reserve hour (open question 3)',
      calendar({ workingDayStartMinute: 915 }),
      MON,
      slot(915, 1440),
    ],
    [
      'the working-day start moves the slot',
      calendar({ workingDayStartMinute: 480 }),
      MON,
      slot(480, 1020),
    ],
    [
      "a part-timer's 32 h over 5 days is 09:00–16:24 (6 h 24 min + the reserve hour)",
      calendar({ terms: { ...fullTime, contractMinutes: 32 * 60 } }),
      MON,
      slot(540, 984),
    ],
    [
      'an end off a whole minute is cut to the whole minute before it (38 h over 7 days)',
      calendar({
        terms: { ...fullTime, contractMinutes: 38 * 60, workingDays: [1, 2, 3, 4, 5, 6, 7] },
      }),
      MON,
      slot(540, 925),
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
      slot(540, 1080),
    ],
    [
      'the first day of employment works',
      calendar({ terms: { ...fullTime, employmentStart: MON } }),
      MON,
      slot(540, 1080),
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

describe('byClockByEstimate (planner-tracker D-06, AC-13)', () => {
  it('the usual window is the daily share plus the reserve: 9 h at 40 h / 5', () => {
    expect(usualWindowMinutes(calendar())).toEqual(Option.some(540));
    expect(usualWindowMinutes(calendar({ reserveMinutes: 0 }))).toEqual(Option.some(480));
  });

  it.each([
    ['3 h fits: by the clock', 180, true],
    ['9 h fits exactly: by the clock', 540, true],
    ['9¼ h is longer: over working days', 555, false],
    ['20 h is longer: over working days', 1200, false],
  ])('%s', (_, estimate, expected) => {
    expect(byClockByEstimate(estimate, calendar())).toBe(expected);
  });

  it('a part-timer’s window is their own: 20 h / 5 → 5 h', () => {
    const partTime = calendar({ terms: { ...fullTime, contractMinutes: 20 * 60 } });
    expect(byClockByEstimate(300, partTime)).toBe(true);
    expect(byClockByEstimate(315, partTime)).toBe(false);
  });

  it('an incomplete record books by the clock', () => {
    const unknown = calendar({ terms: { ...fullTime, contractMinutes: null } });
    expect(byClockByEstimate(1200, unknown)).toBe(true);
  });
});
