import { describe, expect, it } from 'vitest';
import {
  ALLOCATION_MESSAGE,
  type OverWeek,
  prefilledDates,
  ruleErrors,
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
