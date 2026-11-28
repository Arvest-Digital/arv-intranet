import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { ApiErrorBody } from '../shared';
import { AllocationImpact, AllocationRuleViolations, LeaveBooking } from './writes';

// Examples from docs/features/resource-scheduling/contracts/openapi.yaml (components.examples). The
// date range + interval bodies went in schedule-effort-allocations T08; their replacements are
// covered by effort-allocations.test.ts.
const project = {
  id: '01933b8e-0000-7000-8000-000000000501',
  name: 'Test Project',
  type: 'client',
};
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
  past: {
    _tag: 'ValidationError',
    code: 'scheduling.past_not_rewritable',
    message: 'Past plans are not rewritten; only today onwards can change',
    details: { rules: ['starts_before_today'] },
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
  confirm: {
    _tag: 'ConfirmationRequired',
    code: 'scheduling.overbooking_confirmation_required',
    message: 'The resource will be overbooked on 4 days and in 1 week',
    details: {
      overbookedDays: [
        { date: '2026-11-09', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 120 },
        { date: '2026-11-10', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 120 },
        { date: '2026-11-11', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 120 },
        { date: '2026-11-12', capacityMinutes: 480, allocatedMinutes: 600, overMinutes: 120 },
      ],
      overbookedWeeks: [
        {
          weekStart: '2026-11-09',
          capacityMinutes: 1920,
          allocatedMinutes: 2400,
          overMinutes: 480,
          overbookedDays: ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'],
          existingMinutes: 1200,
          changeMinutes: 1200,
        },
      ],
      workOnLeaveDays: [],
    },
  },
  leaveConfirm: {
    _tag: 'ConfirmationRequired',
    code: 'scheduling.overbooking_confirmation_required',
    message: '1 work allocation falls on the leave days',
    details: {
      overbookedDays: [],
      overbookedWeeks: [],
      workOnLeaveDays: [
        { allocationId: '01933b8e-0000-7000-8000-000000000601', project, days: ['2026-11-06'] },
      ],
    },
  },
} as const;

const decodes = <A, I>(schema: Schema.Schema<A, I>, value: unknown) =>
  Either.isRight(Schema.decodeUnknownEither(schema)(value));

describe('scheduling write contracts accept the OpenAPI examples', () => {
  it.each([
    ['LeaveBooking', LeaveBooking, leaveBooking],
    ['RuleViolations (invalid)', AllocationRuleViolations, errorExamples.invalid.details],
    ['RuleViolations (outside)', AllocationRuleViolations, errorExamples.outside.details],
    ['RuleViolations (past)', AllocationRuleViolations, errorExamples.past.details],
    ['RuleViolations (not leave)', AllocationRuleViolations, errorExamples.notLeave.details],
    ['AllocationImpact (overbooked)', AllocationImpact, errorExamples.confirm.details],
    ['AllocationImpact (work on leave)', AllocationImpact, errorExamples.leaveConfirm.details],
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

  it('work on leave days for the allocation being created has no id yet', () => {
    expect(
      decodes(AllocationImpact, {
        overbookedDays: [],
        overbookedWeeks: [],
        workOnLeaveDays: [{ allocationId: null, project, days: ['2026-11-06'] }],
      }),
    ).toBe(true);
  });

  it('every save names its overbooked days (schedule-daily-view AC-06)', () => {
    const { overbookedDays: _days, ...withoutDays } = errorExamples.confirm.details;
    expect(decodes(AllocationImpact, withoutDays)).toBe(false);
    const week = errorExamples.confirm.details.overbookedWeeks[0];
    const { overbookedDays: _weekDays, ...weekWithoutDays } = week;
    expect(
      decodes(AllocationImpact, {
        ...errorExamples.confirm.details,
        overbookedWeeks: [weekWithoutDays],
      }),
    ).toBe(false);
  });
});
