import { describe, expect, it } from 'vitest';
import {
  ALLOCATION_MESSAGE,
  END_TIMES,
  type OverWeek,
  overlapText,
  prefilledDates,
  ruleErrors,
  START_TIMES,
  timeSummary,
  weekdayDate,
  weekOverDays,
  weekOverHours,
  worseText,
} from './allocation';

const week = (overMinutes: number, overbookedDays: ReadonlyArray<string>): OverWeek => ({
  weekStart: '2026-11-23',
  capacityMinutes: 2400,
  allocatedMinutes: 2400 + overMinutes,
  overMinutes,
  overbookedDays,
  existingMinutes: 1600,
  changeMinutes: 800 + overMinutes,
});

describe('overbooking confirm text (schedule-daily-view AC-06)', () => {
  it('names a week within its capacity by its days, never «+0h»', () => {
    const wed = week(0, ['2026-11-25']);
    expect(weekOverHours(wed)).toBeNull();
    expect(weekOverDays(wed)).toBe('Wed');
    expect(weekOverDays(week(0, ['2026-11-25', '2026-11-27']))).toBe('Wed, Fri');
  });

  it('keeps a week’s own hours over, with no days when none are over', () => {
    const over = week(480, []);
    expect(weekOverHours(over)).toBe('+8h');
    expect(weekOverDays(over)).toBeNull();
    expect(weekOverHours(week(90, ['2026-11-25']))).toBe('+1.5h');
  });

  it('counts what the change makes worse', () => {
    expect(worseText(1, 1)).toBe('This change makes 1 day and 1 week worse.');
    expect(worseText(0, 2)).toBe('This change makes 2 weeks worse.');
    expect(worseText(3, 0)).toBe('This change makes 3 days worse.');
    expect(worseText(0, 0)).toBeNull();
  });

  it('reads a day as «Wed 25 Nov»', () => {
    expect(weekdayDate('2026-11-25')).toBe('Wed 25 Nov');
  });
});

describe('prefilledDates', () => {
  const today = '2026-11-18';
  it('keeps dates from today on', () => {
    expect(prefilledDates('2026-11-19', '2026-11-20', today)).toEqual({
      startsOn: '2026-11-19',
      endsOn: '2026-11-20',
    });
  });
  it('moves a past start to today and keeps an end from today on', () => {
    expect(prefilledDates('2026-11-16', '2026-11-18', today)).toEqual({
      startsOn: today,
      endsOn: '2026-11-18',
    });
  });
  it('drops an end before the start', () => {
    expect(prefilledDates('2026-11-16', '2026-11-17', today)).toEqual({
      startsOn: today,
      endsOn: '',
    });
  });
  it('starts today without dates', () => {
    expect(prefilledDates(null, undefined, today)).toEqual({ startsOn: today, endsOn: '' });
  });
});

describe('ruleErrors (schedule-daily-view AC-24, T19)', () => {
  it('puts the interval rules under the time and a time on leave under the project', () => {
    expect(ruleErrors(['interval_end_not_after_start', 'interval_on_leave'], null)).toEqual({
      time: [ALLOCATION_MESSAGE.rules.interval_end_not_after_start],
      projectId: [ALLOCATION_MESSAGE.rules.interval_on_leave],
    });
  });
});

describe('the daily time in the form (schedule-daily-view AC-23)', () => {
  it('offers the start and end in 15-minute steps, the end up to 24:00', () => {
    expect(START_TIMES).toHaveLength(96);
    expect(START_TIMES.slice(0, 3)).toEqual(['00:00', '00:15', '00:30']);
    expect(START_TIMES.at(-1)).toBe('23:45');
    expect(END_TIMES).toHaveLength(96);
    expect(END_TIMES[0]).toBe('00:15');
    expect(END_TIMES.at(-1)).toBe('24:00');
  });

  it('gives the hours per day, the weekdays and the total', () => {
    expect(
      timeSummary({
        startsAt: '09:00',
        endsAt: '13:00',
        startsOn: '2026-11-23',
        endsOn: '2026-12-04',
      }),
    ).toBe('4h per day · 10 weekdays · 40h in total');
    expect(
      timeSummary({
        startsAt: '9:00',
        endsAt: '17:30',
        startsOn: '2026-11-25',
        endsOn: '2026-11-25',
      }),
    ).toBe('8.5h per day · 1 weekday · 8.5h in total');
  });

  it('counts from today for an allocation that has started', () => {
    expect(
      timeSummary({
        startsAt: '09:00',
        endsAt: '17:00',
        startsOn: '2026-11-18',
        endsOn: '2026-11-29',
        fromToday: true,
      }),
    ).toBe('8h per day · 8 weekdays from today · 64h in total');
  });

  it('gives the hours per day alone without dates, and nothing for times the form refuses', () => {
    expect(timeSummary({ startsAt: '09:00', endsAt: '13:00', startsOn: '', endsOn: '' })).toBe(
      '4h per day',
    );
    const dates = { startsOn: '2026-11-23', endsOn: '2026-11-27' };
    expect(timeSummary({ startsAt: '13:00', endsAt: '09:00', ...dates })).toBeNull();
    expect(timeSummary({ startsAt: '09:10', endsAt: '13:00', ...dates })).toBeNull();
    expect(timeSummary({ startsAt: '', endsAt: '', ...dates })).toBeNull();
  });
});

describe('overlapText (schedule-daily-view AC-25)', () => {
  const overlap = (date: string) => ({
    date,
    startMinute: 660,
    endMinute: 720,
    projects: ['Atlas CRM', 'Cobalt billing'] as const,
  });
  it('counts the days booked twice', () => {
    expect(overlapText('Olena', [overlap('2026-11-24')])).toBe(
      'Olena will be booked twice on 1 day.',
    );
    expect(
      overlapText('Olena', [overlap('2026-11-24'), overlap('2026-11-24'), overlap('2026-11-25')]),
    ).toBe('Olena will be booked twice on 2 days.');
    expect(overlapText('Olena', [])).toBeNull();
  });
});
