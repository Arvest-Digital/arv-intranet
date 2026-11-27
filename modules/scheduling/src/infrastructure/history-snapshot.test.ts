import { describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import { decodeSnapshot, encodeSnapshot } from './history-snapshot';

describe('history snapshots', () => {
  it('reads a legacy leave segment (the rate shape before stage 3) as a segment with no interval', () => {
    const decoded = decodeSnapshot([
      { startsOn: '2026-12-01', endsOn: '2026-12-04', rateMinutes: null, ratePeriod: 'full-day' },
    ]);
    expect(decoded).toEqual([
      new Segment({
        startsOn: '2026-12-01',
        endsOn: '2026-12-04',
        startsAtMinute: null,
        endsAtMinute: null,
      }),
    ]);
  });

  it('round-trips a current segment with a daily interval', () => {
    const segments = [
      new Segment({
        startsOn: '2026-12-01',
        endsOn: '2026-12-04',
        startsAtMinute: 540,
        endsAtMinute: 780,
      }),
    ];
    const stored = encodeSnapshot(segments);
    expect(stored).toEqual([
      { startsOn: '2026-12-01', endsOn: '2026-12-04', startsAtMinute: 540, endsAtMinute: 780 },
    ]);
    expect(decodeSnapshot(JSON.parse(JSON.stringify(stored)))).toEqual(segments);
  });

  it('reads a missing snapshot as null', () => {
    expect(decodeSnapshot(null)).toBeNull();
  });

  it('refuses a half-set interval: it is neither work nor leave', () => {
    expect(() =>
      decodeSnapshot([
        { startsOn: '2026-12-01', endsOn: '2026-12-04', startsAtMinute: 540, endsAtMinute: null },
      ]),
    ).toThrow();
  });

  it('refuses a legacy work segment: those are deleted before the stage 3 migration', () => {
    expect(() =>
      decodeSnapshot([
        { startsOn: '2026-12-01', endsOn: '2026-12-04', rateMinutes: 480, ratePeriod: 'day' },
      ]),
    ).toThrow();
  });
});
