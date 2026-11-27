import { describe, expect, it } from 'vitest';
import {
  type OverbookedWeek,
  weekAllocatedText,
  weekDayNotes,
  weekOverHours,
} from './employee-record';

const week = (
  overMinutes: number,
  overbookedDays: ReadonlyArray<string> = [],
  extra: Partial<OverbookedWeek> = {},
): OverbookedWeek => ({
  employeeId: 'e1',
  employeeName: 'Olena Kovalenko',
  weekStart: '2026-11-23',
  allocatedMinutes: 1920 + overMinutes,
  capacityMinutes: 1920,
  overMinutes,
  overbookedDays,
  daysOver: [],
  daysLost: [],
  ...extra,
});

const texts = (w: OverbookedWeek) => weekDayNotes(w).map((note) => note.text);

describe('capacity impact text (schedule-daily-view AC-07)', () => {
  it('names the days of a week within its capacity, never «+0h»', () => {
    const fri = week(0, ['2026-11-27']);
    expect(weekOverHours(fri)).toBeNull();
    expect(texts(fri)).toEqual(['Fri 27 Nov']);
  });

  it('keeps a week’s own hours over, with its days when there are any', () => {
    expect(weekOverHours(week(480))).toBe('+8h');
    expect(texts(week(480))).toEqual([]);
    expect(texts(week(240, ['2026-12-24', '2026-12-25']))).toEqual(['Thu 24 Dec', 'Fri 25 Dec']);
  });
});

describe('capacity impact per day (design V3, T34)', () => {
  it('reads allocated of capacity after the change: «36/32»', () => {
    expect(
      weekAllocatedText(week(240, [], { capacityMinutes: 1920, allocatedMinutes: 2160 })),
    ).toBe('36/32');
  });

  it('notes each day over with its hours and each booked day taken away, in date order', () => {
    const w = week(0, ['2026-11-24', '2026-11-26'], {
      daysOver: [
        { date: '2026-11-24', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 120 },
        { date: '2026-11-26', capacityMinutes: 480, allocatedMinutes: 720, overMinutes: 240 },
      ],
      daysLost: [
        { date: '2026-11-25', reason: 'public_holiday', bookedMinutes: 270 },
        { date: '2026-11-27', reason: 'not_a_working_day', bookedMinutes: 480 },
      ],
    });
    expect(weekDayNotes(w)).toEqual([
      { date: '2026-11-24', kind: 'over', text: 'Tue 24 Nov (+2h)' },
      { date: '2026-11-25', kind: 'lost', text: 'Wed 25 Nov — public holiday, 4.5h booked' },
      { date: '2026-11-26', kind: 'over', text: 'Thu 26 Nov (+4h)' },
      { date: '2026-11-27', kind: 'lost', text: 'Fri 27 Nov — no longer a working day, 8h booked' },
    ]);
  });
});
