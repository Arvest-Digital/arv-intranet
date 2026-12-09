import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { ApiErrorBody } from '../shared';
import { AllocationRuleViolations, LeaveBooking } from './writes';

// Examples from docs/features/resource-scheduling/contracts/openapi.yaml (components.examples). The
// date range + interval bodies went in schedule-effort-allocations T08; their replacements are
// covered by effort-allocations.test.ts.
const leaveBooking = {
  employeeId: '01933b8e-0000-7000-8000-000000000301',
  projectId: '01933b8e-0000-7000-8000-000000000502',
  startsOn: '2026-11-09',
  endsOn: '2026-11-13',
  confirm: false,
};
const errorExamples = {
  invalid: {
    _tag: 'ValidationError',
    code: 'scheduling.invalid_allocation',
    message: 'The end date is before the start date',
    details: { rules: ['end_before_start'] },
  },
  outside: {
    _tag: 'ValidationError',
    code: 'scheduling.outside_employment_period',
    message:
      "The allocation falls outside the resource's employment period; the last date they can be allocated is 2026-11-15",
    details: { rules: ['outside_employment_period'], lastBookableDate: '2026-11-15' },
  },
  notLeave: {
    _tag: 'ValidationError',
    code: 'scheduling.not_a_leave_project',
    message: 'Leave can only be booked on a leave-type project',
    details: { rules: ['not_a_leave_project'] },
  },
  closed: {
    _tag: 'Conflict',
    code: 'scheduling.project_closed',
    message: 'The project is closed and accepts no new, changed or removed allocations',
  },
} as const;

const decodes = <A, I>(schema: Schema.Schema<A, I>, value: unknown) =>
  Either.isRight(Schema.decodeUnknownEither(schema)(value));

describe('scheduling write contracts accept the OpenAPI examples', () => {
  it.each([
    ['LeaveBooking', LeaveBooking, leaveBooking],
    ['RuleViolations (invalid)', AllocationRuleViolations, errorExamples.invalid.details],
    ['RuleViolations (outside)', AllocationRuleViolations, errorExamples.outside.details],
    ['RuleViolations (not leave)', AllocationRuleViolations, errorExamples.notLeave.details],
  ] as const)('%s', (_, schema, example) => {
    expect(decodes(schema as Schema.Schema<unknown, unknown>, example)).toBe(true);
  });

  it.each(Object.entries(errorExamples))('error %s', (_, error) => {
    expect(decodes(ApiErrorBody, { error })).toBe(true);
  });
});

describe('scheduling write bodies refuse what the contract forbids', () => {
  it('unknown keys (additionalProperties: false)', () => {
    expect(decodes(LeaveBooking, { ...leaveBooking, startsAtMinute: 540 })).toBe(false);
  });
});
