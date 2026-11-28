import { ProjectId } from '@arv/kernel';
import { describe, expect, it } from 'vitest';
import { Segment } from '../domain/allocation';
import type { AllocationTerms } from '../domain/effort-allocation';
import { decodeSnapshot, decodeTerms, encodeSnapshot, encodeTerms } from './history-snapshot';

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

describe('start + estimate history snapshots (schedule-effort-allocations ADR-0002)', () => {
  const PROJECT = ProjectId.make('0190a0b0-0000-7000-8000-000000000201');
  const work: AllocationTerms = {
    kind: 'work',
    projectId: PROJECT,
    startsOn: '2026-12-07',
    startsAtMinute: 600,
    estimateMinutes: 1200,
    title: 'Checkout redesign',
    pieces: [
      { date: '2026-12-07', startsAtMinute: 600, endsAtMinute: 1020 },
      { date: '2026-12-08', startsAtMinute: 540, endsAtMinute: 1020 },
      { date: '2026-12-09', startsAtMinute: 540, endsAtMinute: 840 },
    ],
  };
  const leave: AllocationTerms = {
    kind: 'leave',
    projectId: PROJECT,
    startsOn: '2026-12-21',
    endsOn: '2026-12-24',
  };
  const stored = (terms: AllocationTerms | null) => JSON.parse(JSON.stringify(encodeTerms(terms)));

  it('round-trips work terms with start, estimate, title and a multi-day layout', () => {
    expect(decodeTerms(stored(work), PROJECT)).toEqual(work);
  });

  it('round-trips a title-less work snapshot and leave terms', () => {
    const untitled = { ...work, title: null };
    expect(decodeTerms(stored(untitled), PROJECT)).toEqual(untitled);
    expect(decodeTerms(stored(leave), PROJECT)).toEqual(leave);
  });

  it('reads a missing snapshot as null', () => {
    expect(decodeTerms(null, PROJECT)).toBeNull();
  });

  it('reads an old stage 3 leave snapshot as leave on the row project', () => {
    expect(
      decodeTerms(
        [
          {
            startsOn: '2026-12-21',
            endsOn: '2026-12-24',
            startsAtMinute: null,
            endsAtMinute: null,
          },
        ],
        PROJECT,
      ),
    ).toEqual(leave);
  });

  it('reads an old rate-shaped leave snapshot as leave on the row project', () => {
    expect(
      decodeTerms(
        [
          {
            startsOn: '2026-12-21',
            endsOn: '2026-12-24',
            rateMinutes: null,
            ratePeriod: 'full-day',
          },
        ],
        PROJECT,
      ),
    ).toEqual(leave);
  });

  it.each([
    [
      'an old work segment with a daily interval',
      [{ startsOn: '2026-12-01', endsOn: '2026-12-04', startsAtMinute: 540, endsAtMinute: 780 }],
    ],
    [
      'an old rate-shaped work segment',
      [{ startsOn: '2026-12-01', endsOn: '2026-12-04', rateMinutes: 480, ratePeriod: 'day' }],
    ],
    [
      'old leave over several segments',
      [
        { startsOn: '2026-12-01', endsOn: '2026-12-02', startsAtMinute: null, endsAtMinute: null },
        { startsOn: '2026-12-03', endsOn: '2026-12-04', startsAtMinute: null, endsAtMinute: null },
      ],
    ],
    ['work terms without an estimate', { ...work, estimateMinutes: undefined }],
  ])('refuses %s: migration 0008 deleted work history', (_name, snapshot) => {
    expect(() => decodeTerms(snapshot, PROJECT)).toThrow();
  });
});
