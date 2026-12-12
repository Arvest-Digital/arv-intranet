import { describe, expect, it } from 'vitest';
import {
  anchorDescription,
  anchorOf,
  durationText,
  pushedLabel,
  pushedOf,
  pushedWords,
} from './anchor';

describe('durationText', () => {
  it('says a push in hours and minutes', () => {
    expect(durationText(90)).toBe('1h 30m');
    expect(durationText(45)).toBe('45m');
    expect(durationText(120)).toBe('2h');
    expect(durationText(26 * 60 + 15)).toBe('26h 15m');
  });
});

describe('pushed (planner-tracker D-04)', () => {
  it('reads «+1h 30m» and its words on a pushed bar', () => {
    expect(pushedOf({ pushedMinutes: 90 })).toBe(90);
    expect(pushedLabel({ pushedMinutes: 90 })).toBe('+1h 30m');
    expect(pushedWords({ pushedMinutes: 90 })).toBe('Pushed 1h 30m from where it was put');
  });

  it('says nothing for a bar at its anchor', () => {
    expect(pushedOf({})).toBe(0);
    expect(pushedOf({ pushedMinutes: 0 })).toBe(0);
    expect(pushedLabel({})).toBe('');
    expect(pushedWords({ pushedMinutes: 0 })).toBeNull();
  });
});

describe('anchorDescription', () => {
  it('adds «follows» and the push to a bar’s description, in the order the bar shows them', () => {
    expect(anchorDescription({ follows: true, pushedMinutes: 30 })).toEqual([
      'follows the previous allocation',
      'pushed 30m from where it was put',
    ]);
    expect(anchorDescription({})).toEqual([]);
  });
});

describe('anchorOf (AC-10)', () => {
  it('is the start less the push, by the clock', () => {
    expect(anchorOf({ startsAt: { date: '2026-11-17', minute: 60 }, pushedMinutes: 30 })).toEqual({
      date: '2026-11-17',
      minute: 30,
    });
  });

  it('goes back over midnight', () => {
    expect(anchorOf({ startsAt: { date: '2026-11-17', minute: 60 }, pushedMinutes: 120 })).toEqual({
      date: '2026-11-16',
      minute: 1380,
    });
    expect(
      anchorOf({ startsAt: { date: '2026-11-17', minute: 0 }, pushedMinutes: 2 * 1440 }),
    ).toEqual({ date: '2026-11-15', minute: 0 });
  });

  it('is null for a bar at its anchor', () => {
    expect(anchorOf({ startsAt: { date: '2026-11-17', minute: 60 } })).toBeNull();
  });
});
