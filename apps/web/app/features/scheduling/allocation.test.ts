import { describe, expect, it } from 'vitest';
import { type OverWeek, weekdayDate, weekOverDays, weekOverHours, worseText } from './allocation';

const week = (overMinutes: number, overbookedDays: ReadonlyArray<string>): OverWeek => ({
  weekStart: '2026-11-23',
  capacityMinutes: 2400,
  allocatedMinutes: 2400 + overMinutes,
  overMinutes,
  overbookedDays,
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
