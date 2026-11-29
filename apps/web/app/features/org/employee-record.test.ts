import { describe, expect, it } from 'vitest';
import {
  clockText,
  DEFAULT_WORKING_DAY_START,
  reflowText,
  WORKING_DAY_STARTS,
  workingHoursText,
} from './employee-record';

describe('what a change would move (schedule-effort-allocations T21)', () => {
  it('counts allocations and people, singular and plural', () => {
    expect(reflowText({ allocations: 5, people: 2 })).toBe('5 allocations of 2 people will move');
    expect(reflowText({ allocations: 1, people: 1 })).toBe('1 allocation of 1 person will move');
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
