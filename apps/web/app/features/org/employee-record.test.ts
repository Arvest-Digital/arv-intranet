import { describe, expect, it } from 'vitest';
import {
  clockText,
  DEFAULT_WORKING_DAY_START,
  type OverbookedWeek,
  WORKING_DAY_STARTS,
  weekAllocatedText,
  weekDayNotes,
  weekOverHours,
  workingHoursText,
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

describe('working-day start (schedule-daily-view AC-27, AC-27b)', () => {
  it('offers every 15-minute step of the day, from 00:00 to 23:45, starting at 09:00 by default', () => {
    expect(WORKING_DAY_STARTS).toHaveLength(96);
    expect(WORKING_DAY_STARTS[0]).toBe(0);
    expect(WORKING_DAY_STARTS.at(-1)).toBe(1425);
    expect(WORKING_DAY_STARTS.every((minute) => minute % 15 === 0)).toBe(true);
    expect(DEFAULT_WORKING_DAY_START).toBe(540);
    expect(clockText(DEFAULT_WORKING_DAY_START)).toBe('09:00');
  });

  it('reads working hours as start plus daily capacity, exactly', () => {
    expect(workingHoursText(480, 480)).toBe('08:00–16:00');
    // 09:00 + 6 h 24 min ends off a 15-minute step and is shown as it is (AC-27b).
    expect(workingHoursText(540, 384)).toBe('09:00–15:24');
    expect(workingHoursText(960, 480)).toBe('16:00–24:00');
    // A capacity off a whole minute (e.g. 25h over 7 days) keeps its seconds.
    expect(workingHoursText(540, 1500 / 7)).toBe('09:00–12:34:17');
  });
});
