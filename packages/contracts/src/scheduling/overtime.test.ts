import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { LayoutPreviewQuery } from './gestures';
import { AllocationTerms, AllocationTermsChange, AllocationTermsRuleViolations } from './writes';

// Overtime (docs/features/scheduling/decisions.md D-01, D-07; base contract 0.9.0): `byClock` on the
// write bodies and the layout preview; a create defaults to by the clock; no midnight rule.
const ID = '01933b8e-0000-7000-8000-000000000701';
const terms = {
  employeeId: ID,
  projectId: ID,
  startsOn: '2026-12-14',
  startsAtMinute: 1080,
  estimateMinutes: 180,
};

describe('overtime contract', () => {
  it('takes byClock on create and change; a create without it is by the clock (D-07)', () => {
    const create = Schema.decodeUnknownSync(AllocationTerms);
    expect(create({ ...terms, byClock: true }).byClock).toBe(true);
    expect(create({ ...terms, byClock: false }).byClock).toBe(false);
    // Left out, the body stays without it: the api books it by the clock (D-07).
    expect(create(terms)).not.toHaveProperty('byClock');
    expect(
      Either.isLeft(Schema.decodeUnknownEither(AllocationTerms)({ ...terms, byClock: 'yes' })),
    ).toBe(true);
    expect(Schema.decodeUnknownSync(AllocationTermsChange)({ version: 2, byClock: false })).toEqual(
      {
        version: 2,
        byClock: false,
      },
    );
  });

  it('takes byClock on the preview query as true / false', () => {
    const decode = Schema.decodeUnknownEither(LayoutPreviewQuery);
    const query = { ...terms, startsAtMinute: '1080', estimateMinutes: '180' };
    expect(Either.getOrThrow(decode({ ...query, byClock: 'true' }))).toMatchObject({
      byClock: true,
    });
    expect(Either.getOrThrow(decode({ ...query, byClock: 'false' }))).toMatchObject({
      byClock: false,
    });
    expect(Either.getOrThrow(decode(query))).not.toHaveProperty('byClock');
    expect(Either.isLeft(decode({ ...query, byClock: '1' }))).toBe(true);
  });

  it('no longer names ends_after_midnight among the rules (D-07)', () => {
    expect(
      Either.isLeft(
        Schema.decodeUnknownEither(AllocationTermsRuleViolations)({
          rules: ['ends_after_midnight'],
        }),
      ),
    ).toBe(true);
  });
});
