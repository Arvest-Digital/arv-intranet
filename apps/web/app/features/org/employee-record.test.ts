import { describe, expect, it } from 'vitest';
import { type OverbookedWeek, weekOverDays, weekOverHours } from './employee-record';

const week = (overMinutes: number, overbookedDays?: ReadonlyArray<string>): OverbookedWeek => ({
  employeeId: 'e1',
  employeeName: 'Olena Kovalenko',
  weekStart: '2026-11-23',
  overMinutes,
  ...(overbookedDays ? { overbookedDays } : {}),
});

describe('capacity impact text (schedule-daily-view AC-07)', () => {
  it('names the days of a week within its capacity, never «+0h»', () => {
    const fri = week(0, ['2026-11-27']);
    expect(weekOverHours(fri)).toBeNull();
    expect(weekOverDays(fri)).toEqual(['Fri 27 Nov']);
  });

  it('keeps a week’s own hours over, with its days when there are any', () => {
    expect(weekOverHours(week(480))).toBe('+8h');
    expect(weekOverDays(week(480))).toEqual([]);
    expect(weekOverDays(week(240, ['2026-12-24', '2026-12-25']))).toEqual([
      'Thu 24 Dec',
      'Fri 25 Dec',
    ]);
  });
});
