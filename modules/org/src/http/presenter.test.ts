import { ApiErrorBody } from '@arv/contracts/shared';
import { EmployeeId, UserId } from '@arv/kernel';
import { toHttpError } from '@arv/platform/http';
import { Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import type { EmployeeRecordView } from '../application/employee-records';
import { EmployeeRecord } from '../domain/employee-record';
import {
  ContractHoursOutOfRange,
  DuplicateHolidayDate,
  DuplicateTeamName,
  EmploymentEndsBeforeStart,
  InvalidEmployeeRecord,
  NoWorkingDay,
  PublicHolidayNotFound,
  ReflowConfirmationRequired,
  TeamHasMembers,
  TeamLeadNotFound,
  TeamNotFound,
  UserNotFound,
  WorkingDayEndsAfterMidnight,
  WorkingDayStartOffQuarterHour,
} from '../domain/errors';
import { PublicHoliday, PublicHolidayId } from '../domain/public-holiday';
import { Team, TeamId } from '../domain/team';
import {
  employeeRecordVersionConflict,
  loginAlreadyLinked,
  presentEmployeeRecord,
  presentPublicHoliday,
  presentTeam,
  toOrgContractError,
} from './presenter';

const ids = {
  record: EmployeeId.make('01933b8e-0000-7000-8000-000000000301'),
  holder: EmployeeId.make('01933b8e-0000-7000-8000-000000000303'),
  login: UserId.make('01933b8e-0000-7000-8000-000000000101'),
  changer: UserId.make('01933b8e-0000-7000-8000-000000000102'),
  team: TeamId.make('01933b8e-0000-7000-8000-000000000201'),
};

const record = new EmployeeRecord({
  id: ids.record,
  fullName: 'Test User 1',
  userId: ids.login,
  teamId: ids.team,
  contractMinutes: 2400,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2026-11-02',
  employmentEnd: '2027-03-31',
  workingDayStart: 540,
  version: 1,
  lastChangedBy: ids.changer,
  lastChangedAt: new Date('2026-10-31T09:00:00Z'),
  createdAt: new Date('2026-10-31T09:00:00Z'),
});

const view: EmployeeRecordView = {
  record,
  team: { id: ids.team, name: 'Platform' },
  lastChangedBy: { id: ids.changer, name: 'Test User 2' },
};

/** The wire body `runEffect` would answer, checked against `ApiErrorBody`. */
const body = (error: Parameters<typeof toHttpError>[0]) => {
  const { status, body: raw } = toHttpError(error);
  return { status, error: Schema.decodeUnknownSync(ApiErrorBody)(raw).error };
};

describe('presentEmployeeRecord', () => {
  it('answers the contract shape, with the end date and the incomplete flag', () => {
    expect(presentEmployeeRecord(view)).toEqual({
      id: ids.record,
      fullName: 'Test User 1',
      userId: ids.login,
      team: { id: ids.team, name: 'Platform' },
      contractMinutes: 2400,
      workingDays: [1, 2, 3, 4, 5],
      workingDayStartMinute: 540,
      // The window end: 09:00 + 8 h + the reserve hour (working-day-lunch ADR-0001).
      workingDayEndMinute: 1080,
      employmentStart: '2026-11-02',
      employmentEnd: '2027-03-31',
      incomplete: false,
      version: 1,
      lastChangedBy: { id: ids.changer, name: 'Test User 2' },
      lastChangedAt: '2026-10-31T09:00:00.000Z',
      createdAt: '2026-10-31T09:00:00.000Z',
    });
  });

  it('marks a record without contract hours incomplete and names a removed changer', () => {
    const incomplete = new EmployeeRecord({ ...record, contractMinutes: null });
    expect(
      presentEmployeeRecord({
        ...view,
        record: incomplete,
        lastChangedBy: { id: ids.changer, name: null },
      }),
    ).toMatchObject({
      incomplete: true,
      workingDayEndMinute: null,
      lastChangedBy: { name: 'Former user' },
    });
  });

  it('shows an end off a 15-minute step exactly: 09:00 + 6 h 24 min + 1 h ends at 16:24 (AC-27b)', () => {
    const partTimer = new EmployeeRecord({ ...record, contractMinutes: 1920 });
    expect(presentEmployeeRecord({ ...view, record: partTimer })).toMatchObject({
      workingDayStartMinute: 540,
      workingDayEndMinute: 984,
    });
  });
});

describe('employee-record errors', () => {
  it('end before start → 400 org.invalid_employee_record with rules (AC-20)', () => {
    const error = new InvalidEmployeeRecord({
      violations: [
        new EmploymentEndsBeforeStart({
          employmentStart: '2026-11-02',
          employmentEnd: '2026-11-01',
        }),
      ],
    });
    expect(body(toOrgContractError(error))).toEqual({
      status: 400,
      error: {
        _tag: 'ValidationError',
        code: 'org.invalid_employee_record',
        message: 'The end date is before the start date',
        details: { rules: ['end_before_start'] },
      },
    });
  });

  it('a working day ending after 24:00 → 400 org.invalid_employee_record with the AC-27b sentence', () => {
    const error = new InvalidEmployeeRecord({
      violations: [new WorkingDayEndsAfterMidnight({ workingDayStart: 1020, workingDayEnd: 1560 })],
    });
    expect(body(toOrgContractError(error))).toEqual({
      status: 400,
      error: {
        _tag: 'ValidationError',
        code: 'org.invalid_employee_record',
        message: 'The working day starts on a 15-minute step and must end by 24:00',
        details: { rules: ['working_day_ends_after_midnight'] },
      },
    });
  });

  it('a start of 24:00 and an end before start name both rules, each sentence once', () => {
    const error = new InvalidEmployeeRecord({
      violations: [
        new EmploymentEndsBeforeStart({
          employmentStart: '2026-11-02',
          employmentEnd: '2026-11-01',
        }),
        new WorkingDayStartOffQuarterHour({ workingDayStart: 1440 }),
      ],
    });
    expect(body(toOrgContractError(error)).error).toMatchObject({
      code: 'org.invalid_employee_record',
      message:
        'The end date is before the start date\nThe working day starts on a 15-minute step and must end by 24:00',
      details: { rules: ['end_before_start', 'working_day_start_off_quarter_hour'] },
    });
  });

  it('rules the schema checks answer platform.validation_failed naming each field', () => {
    const error = new InvalidEmployeeRecord({
      violations: [new ContractHoursOutOfRange({ contractMinutes: 0 }), new NoWorkingDay()],
    });
    const { status, error: wire } = body(toOrgContractError(error));
    expect(status).toBe(400);
    expect(wire).toMatchObject({
      _tag: 'ValidationError',
      code: 'platform.validation_failed',
      details: {
        issues: [
          { path: 'contractMinutes', message: expect.stringContaining('Contract hours') },
          { path: 'workingDays', message: 'Choose at least one working day' },
        ],
      },
    });
  });

  it('an unknown login → 404 org.user_not_found', () => {
    expect(body(toOrgContractError(new UserNotFound({ id: ids.login })))).toEqual({
      status: 404,
      error: {
        _tag: 'NotFound',
        code: 'org.user_not_found',
        message: `Login ${ids.login} not found`,
      },
    });
  });

  it('a linked login → 409 naming the record it belongs to (AC-19b)', () => {
    const holder = { id: ids.holder, fullName: 'Test User 3', team: null };
    expect(body(loginAlreadyLinked(holder))).toEqual({
      status: 409,
      error: {
        _tag: 'Conflict',
        code: 'org.login_already_linked',
        message: 'This login is already linked to Test User 3',
        details: { employeeRecord: holder },
      },
    });
  });

  it('a stale version → 409 with the current values and who changed them', () => {
    const { status, error } = body(employeeRecordVersionConflict(view));
    expect(status).toBe(409);
    expect(error).toEqual({
      _tag: 'Conflict',
      code: 'org.version_conflict',
      message: 'Test User 2 changed this record meanwhile',
      details: { current: presentEmployeeRecord(view) },
    });
  });

  it('a change that moves work → 409 ConfirmationRequired naming how many (T09)', () => {
    expect(
      body(toOrgContractError(new ReflowConfirmationRequired({ allocations: 5, people: 2 }))),
    ).toEqual({
      status: 409,
      error: {
        _tag: 'ConfirmationRequired',
        code: 'org.capacity_confirmation_required',
        message: '5 allocations of 2 people will move',
        details: { reflow: { allocations: 5, people: 2 } },
      },
    });
  });

  it('one allocation of one person reads in the singular', () => {
    expect(
      body(toOrgContractError(new ReflowConfirmationRequired({ allocations: 1, people: 1 }))).error
        .message,
    ).toBe('1 allocation of 1 person will move');
  });
});

describe('teams and holidays', () => {
  it('presents a team with its lead (openapi Team example)', () => {
    const team = new Team({
      id: ids.team,
      name: 'Platform',
      teamLeadId: ids.record,
      createdAt: new Date('2026-10-31T09:00:00Z'),
    });
    const teamLead = { id: ids.record, fullName: 'Test User 1', team: null };
    expect(presentTeam({ team, teamLead })).toEqual({
      id: ids.team,
      name: 'Platform',
      teamLead,
      createdAt: '2026-10-31T09:00:00.000Z',
    });
  });

  it('presents a holiday (openapi PublicHoliday example)', () => {
    const holiday = new PublicHoliday({
      id: PublicHolidayId.make('01933b8e-0000-7000-8000-000000000401'),
      holidayDate: '2026-12-28',
      name: 'Test holiday',
      createdAt: new Date('2026-10-31T09:00:00Z'),
    });
    expect(presentPublicHoliday(holiday)).toEqual({
      id: '01933b8e-0000-7000-8000-000000000401',
      holidayDate: '2026-12-28',
      name: 'Test holiday',
      createdAt: '2026-10-31T09:00:00.000Z',
    });
  });

  it.each([
    [
      new DuplicateTeamName({ name: 'Platform' }),
      409,
      {
        _tag: 'Conflict',
        code: 'org.duplicate_team_name',
        message: 'A team named «Platform» already exists',
      },
    ],
    [
      new TeamHasMembers({ id: ids.team, memberCount: 4 }),
      409,
      {
        _tag: 'Conflict',
        code: 'org.team_has_members',
        message: 'The team still has 4 resources',
        details: { memberCount: 4 },
      },
    ],
    [
      new TeamNotFound({ id: ids.team }),
      404,
      { _tag: 'NotFound', code: 'org.team_not_found', message: `Team ${ids.team} not found` },
    ],
    [
      new TeamLeadNotFound({ id: ids.record }),
      404,
      {
        _tag: 'NotFound',
        code: 'org.team_lead_not_found',
        message: `Employee record ${ids.record} not found`,
      },
    ],
    [
      new DuplicateHolidayDate({ holidayDate: '2026-12-28' }),
      409,
      {
        _tag: 'Conflict',
        code: 'org.duplicate_holiday_date',
        message: '2026-12-28 is already a public holiday',
      },
    ],
    [
      new PublicHolidayNotFound({ id: '01933b8e-0000-7000-8000-000000000401' }),
      404,
      {
        _tag: 'NotFound',
        code: 'org.holiday_not_found',
        message: 'Public holiday 01933b8e-0000-7000-8000-000000000401 not found',
      },
    ],
  ] as const)('%s → the contract example', (error, status, expected) => {
    expect(body(toOrgContractError(error))).toEqual({ status, error: expected });
  });

  it('one remaining resource reads in the singular', () => {
    expect(
      body(toOrgContractError(new TeamHasMembers({ id: ids.team, memberCount: 1 }))).error.message,
    ).toBe('The team still has 1 resource');
  });
});
