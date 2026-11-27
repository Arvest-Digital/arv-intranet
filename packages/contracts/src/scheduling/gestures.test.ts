import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { GestureOutcomesQuery, GestureOutcomeTable } from './gestures';

// The `GestureOutcomeTable` example of docs/features/schedule-daily-view/contracts/openapi.yaml.
const table = {
  allocationId: '01933b8e-0000-7000-8000-000000000601',
  version: 2,
  kind: 'move',
  from: '2026-11-30',
  to: '2026-12-13',
  positions: [
    {
      steps: -1,
      startsOn: '2026-11-27',
      endsOn: '2026-12-01',
      weeks: [],
      minutesPerWeek: [],
      impact: null,
      refusal: {
        code: 'scheduling.past_not_rewritable',
        rules: ['starts_before_today'],
        lastBookableDate: null,
      },
    },
    {
      steps: 2,
      startsOn: '2026-12-02',
      endsOn: '2026-12-04',
      weeks: [
        {
          weekStart: '2026-11-30',
          state: 'partly-booked',
          allocatedMinutes: 1680,
          capacityMinutes: 2400,
          leaveDays: 0,
          overbookedDays: [],
          daysOver: [],
        },
      ],
      minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 720 }],
      impact: { overbookedDays: [], overbookedWeeks: [], workOnLeaveDays: [], timeOverlaps: [] },
      refusal: null,
    },
  ],
};

describe('schedule-daily-view stage 2 gesture contracts', () => {
  it('round-trips the GestureOutcomeTable example', () => {
    const decoded = Schema.decodeUnknownSync(GestureOutcomeTable)(table);
    expect(Schema.encodeSync(GestureOutcomeTable)(decoded)).toEqual(table);
  });

  it('refuses a refusal code the drop never answers for a gesture', () => {
    const bad = JSON.parse(JSON.stringify(table)) as typeof table;
    (bad.positions[0]!.refusal as { code: string }).code = 'scheduling.invalid_allocation';
    expect(Either.isLeft(Schema.decodeUnknownEither(GestureOutcomeTable)(bad))).toBe(true);
  });

  it('reads the query: a kind is required, weeks a whole number', () => {
    const decode = Schema.decodeUnknownEither(GestureOutcomesQuery);
    expect(decode({ kind: 'end-edge', from: '2026-11-30', weeks: '2' })).toEqual(
      Either.right({ kind: 'end-edge', from: '2026-11-30', weeks: 2 }),
    );
    expect(Either.isLeft(decode({}))).toBe(true);
    expect(Either.isLeft(decode({ kind: 'resize' }))).toBe(true);
    expect(Either.isLeft(decode({ kind: 'move', weeks: '1.5' }))).toBe(true);
  });
});
