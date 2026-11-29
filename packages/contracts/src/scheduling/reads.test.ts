import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { ApiErrorBody } from '../shared';
import { ValidationIssues, WindowRuleViolations } from './errors';
import {
  AllocationHistoryPage,
  AllocationHistoryQuery,
  AllocationIdPath,
  AllocationSegment,
  Board,
  BoardCell,
  BoardQuery,
  DayCell,
  DayView,
  DayViewQuery,
  DayWindowWeeks,
  FreeList,
  FreeListQuery,
  MyDayView,
  MyDayViewQuery,
  MySchedule,
  MyScheduleQuery,
  MyTimeline,
  MyTimelineQuery,
  Timeline,
  TimelineQuery,
  TimelineRow,
  TimeSpan,
} from './reads';
import { AllocationImpact, WeekOver } from './writes';

// Examples from docs/features/resource-scheduling/contracts/openapi.yaml (components.examples).
const changer = { id: '01933b8e-0000-7000-8000-000000000102', name: 'Test User 2' };
const employee = {
  id: '01933b8e-0000-7000-8000-000000000301',
  fullName: 'Test User 1',
  team: null,
};
const workSegment = {
  startsOn: '2026-11-02',
  endsOn: '2026-12-31',
  startsAtMinute: 540,
  endsAtMinute: 780,
};
const leaveSegment = {
  startsOn: '2026-11-06',
  endsOn: '2026-11-06',
  startsAtMinute: null,
  endsAtMinute: null,
};
const board = {
  from: '2026-11-02',
  to: '2026-11-08',
  weeks: ['2026-11-02'],
  rows: [
    {
      employee: {
        ...employee,
        team: { id: '01933b8e-0000-7000-8000-000000000201', name: 'Platform' },
      },
      employmentEnd: null,
      incomplete: false,
      cells: [
        {
          weekStart: '2026-11-02',
          state: 'partly-booked',
          allocatedMinutes: 1200,
          capacityMinutes: 2400,
          leaveDays: 1,
        },
      ],
      allocations: [
        {
          id: '01933b8e-0000-7000-8000-000000000601',
          project: {
            id: '01933b8e-0000-7000-8000-000000000501',
            name: 'Test Project',
            type: 'client',
          },
          away: false,
          segments: [workSegment],
          minutesPerWeek: [{ weekStart: '2026-11-02', minutes: 720 }],
          needsAttention: false,
          version: 1,
          lastChangedBy: changer,
          lastChangedAt: '2026-10-31T09:00:00Z',
        },
        {
          id: '01933b8e-0000-7000-8000-000000000603',
          project: null,
          away: true,
          segments: [leaveSegment],
          minutesPerWeek: [{ weekStart: '2026-11-02', minutes: 480 }],
          needsAttention: false,
          version: 1,
          lastChangedBy: changer,
          lastChangedAt: '2026-10-31T09:00:00Z',
        },
      ],
    },
  ],
};
const freeList = {
  from: '2026-11-02',
  to: '2026-11-15',
  weeks: ['2026-11-02', '2026-11-09'],
  items: [
    {
      employee,
      freeMinutesTotal: 2160,
      freeMinutesPerWeek: [
        { weekStart: '2026-11-02', minutes: 1200 },
        { weekStart: '2026-11-09', minutes: 960 },
      ],
    },
  ],
  incompleteRecords: [
    { id: '01933b8e-0000-7000-8000-000000000304', fullName: 'Test User 4', team: null },
  ],
};
const mySchedule = {
  employee,
  from: '2026-11-02',
  to: '2026-11-08',
  weeks: ['2026-11-02'],
  cells: [
    {
      weekStart: '2026-11-02',
      state: 'partly-booked',
      allocatedMinutes: 480,
      capacityMinutes: 2400,
      leaveDays: 1,
    },
  ],
  allocations: [
    {
      id: '01933b8e-0000-7000-8000-000000000603',
      project: { id: '01933b8e-0000-7000-8000-000000000502', name: 'Annual leave', type: 'leave' },
      away: true,
      segments: [leaveSegment],
      minutesPerWeek: [{ weekStart: '2026-11-02', minutes: 480 }],
      needsAttention: false,
      version: 1,
      lastChangedBy: changer,
      lastChangedAt: '2026-10-31T09:00:00Z',
    },
  ],
};
const historyPage = {
  items: [
    {
      id: '01933b8e-0000-7000-8000-000000000701',
      allocationId: '01933b8e-0000-7000-8000-000000000601',
      employee,
      project: { id: '01933b8e-0000-7000-8000-000000000501', name: 'Test Project', type: 'client' },
      away: false,
      changeKind: 'created',
      effectiveFrom: null,
      before: null,
      after: [{ ...workSegment, startsOn: '2026-10-01', endsOn: '2026-11-30' }],
      beforeSpan: null,
      afterSpan: {
        startsAt: { date: '2026-10-01', minute: 540 },
        endsAt: { date: '2026-11-30', minute: 780 },
        estimateMinutes: 10080,
        title: 'Discovery',
      },
      splitOf: null,
      changedBy: changer,
      createdAt: '2026-09-30T09:00:00Z',
    },
    {
      id: '01933b8e-0000-7000-8000-000000000702',
      allocationId: '01933b8e-0000-7000-8000-000000000601',
      employee,
      project: { id: '01933b8e-0000-7000-8000-000000000501', name: 'Test Project', type: 'client' },
      away: false,
      changeKind: 'changed',
      effectiveFrom: '2026-10-28',
      before: [{ ...workSegment, startsOn: '2026-10-01', endsOn: '2026-11-30' }],
      after: [
        { ...workSegment, startsOn: '2026-10-01', endsOn: '2026-10-27' },
        { ...workSegment, startsOn: '2026-10-28', endsOn: '2026-11-30', endsAtMinute: 660 },
      ],
      beforeSpan: null,
      afterSpan: null,
      splitOf: null,
      changedBy: { id: '01933b8e-0000-7000-8000-000000000103', name: 'Test User 3' },
      createdAt: '2026-10-28T09:00:00Z',
    },
    {
      id: '01933b8e-0000-7000-8000-000000000703',
      allocationId: '01933b8e-0000-7000-8000-000000000604',
      employee,
      project: { id: '01933b8e-0000-7000-8000-000000000501', name: 'Test Project', type: 'client' },
      away: false,
      changeKind: 'created',
      effectiveFrom: null,
      before: null,
      after: [{ ...workSegment, startsOn: '2026-12-01', endsOn: '2026-12-01' }],
      beforeSpan: null,
      afterSpan: {
        startsAt: { date: '2026-12-01', minute: 540 },
        endsAt: { date: '2026-12-01', minute: 780 },
        estimateMinutes: 240,
        title: 'Discovery',
      },
      splitOf: '01933b8e-0000-7000-8000-000000000601',
      changedBy: changer,
      createdAt: '2026-11-20T09:00:00Z',
    },
  ],
  hasNext: false,
  hasPrev: false,
  nextCursor: null,
};
const errorExamples = [
  {
    _tag: 'Forbidden',
    code: 'scheduling.missing_permission',
    message: 'You lack the permission to view the whole board',
    details: { missingPermissions: ['scheduling:view-whole-board'] },
  },
  {
    _tag: 'ValidationError',
    code: 'scheduling.window_out_of_range',
    message: 'The board shows at most 12 months back and 52 weeks ahead',
    details: { rules: ['window_out_of_range'] },
  },
  {
    _tag: 'ValidationError',
    code: 'platform.validation_failed',
    message: 'The number of weeks must be from 1 to 12 and the free hours must be zero or more',
    details: { issues: [{ path: 'weeks', message: 'Expected a number between 1 and 12' }] },
  },
  {
    _tag: 'NotFound',
    code: 'scheduling.not_a_resource',
    message:
      'You are not set up as a resource yet; someone with the manage-employee-records permission can link you',
  },
  {
    _tag: 'NotFound',
    code: 'scheduling.allocation_not_found',
    message: 'Allocation 01933b8e-0000-7000-8000-000000000601 not found',
  },
];

const decodes = <A, I>(schema: Schema.Schema<A, I>, value: unknown) =>
  Either.isRight(Schema.decodeUnknownEither(schema)(value));

describe('scheduling read contracts accept the OpenAPI examples', () => {
  it.each([
    ['Board', Board, board],
    ['FreeList', FreeList, freeList],
    ['MySchedule', MySchedule, mySchedule],
    ['AllocationHistoryPage', AllocationHistoryPage, historyPage],
    ['WindowRuleViolations', WindowRuleViolations, { rules: ['window_out_of_range'] }],
    ['ValidationIssues', ValidationIssues, errorExamples[2]?.details],
  ] as const)('%s', (_, schema, example) => {
    expect(decodes(schema as Schema.Schema<unknown, unknown>, example)).toBe(true);
  });

  it.each(errorExamples)('error $code', (error) => {
    expect(decodes(ApiErrorBody, { error })).toBe(true);
  });

  it('round-trips the Board example unchanged', () => {
    const decoded = Schema.decodeUnknownSync(Board)(board);
    expect(Schema.encodeSync(Board)(decoded)).toEqual({
      ...board,
      rows: board.rows.map((row) => ({
        ...row,
        allocations: row.allocations.map((a) => ({
          ...a,
          lastChangedAt: '2026-10-31T09:00:00.000Z',
        })),
      })),
    });
  });
});

describe('scheduling read responses refuse what the contract forbids', () => {
  it('a time past 24:00', () => {
    expect(decodes(AllocationSegment, { ...workSegment, endsAtMinute: 1455 })).toBe(false);
  });

  it('a history entry without splitOf, or with one that is not a uuid', () => {
    const { splitOf: _, ...withoutSplitOf } = historyPage.items[0] ?? {};
    expect(decodes(AllocationHistoryPage, { ...historyPage, items: [withoutSplitOf] })).toBe(false);
    const notUuid = { ...historyPage.items[2], splitOf: 'A1' };
    expect(decodes(AllocationHistoryPage, { ...historyPage, items: [notUuid] })).toBe(false);
  });

  it('an unknown cell state', () => {
    const row = board.rows[0];
    const cell = { ...row?.cells[0], state: 'busy' };
    expect(decodes(Board, { ...board, rows: [{ ...row, cells: [cell] }] })).toBe(false);
  });
});

describe('scheduling read queries', () => {
  it('the board takes a window and filters, weeks as a query string from 1 to 12', () => {
    expect(
      Schema.decodeUnknownSync(BoardQuery)({
        from: '2026-11-04',
        weeks: '4',
        teamId: board.rows[0]?.employee.team?.id,
      }),
    ).toEqual({ from: '2026-11-04', weeks: 4, teamId: board.rows[0]?.employee.team?.id });
    expect(Schema.decodeUnknownSync(BoardQuery)({})).toEqual({});
    expect(decodes(BoardQuery, { weeks: '13' })).toBe(false);
    expect(decodes(BoardQuery, { weeks: '0' })).toBe(false);
    expect(decodes(BoardQuery, { from: '2026-02-30' })).toBe(false);
    expect(decodes(BoardQuery, { projectId: '42' })).toBe(false);
  });

  it('my schedule takes the same window', () => {
    expect(Schema.decodeUnknownSync(MyScheduleQuery)({ weeks: '12' })).toEqual({ weeks: 12 });
    expect(decodes(MyScheduleQuery, { weeks: '1.5' })).toBe(false);
  });

  it('the free list takes both values raw, so the server words every bad value (AC-05)', () => {
    expect(decodes(FreeListQuery, { weeks: '13', minFreeHours: '-1' })).toBe(true);
    expect(decodes(FreeListQuery, { weeks: '2' })).toBe(false);
  });

  it('history takes a page, the path a uuid', () => {
    expect(Schema.decodeUnknownSync(AllocationHistoryQuery)({ limit: '20' })).toEqual({
      limit: 20,
    });
    expect(
      decodes(AllocationIdPath, { allocationId: '01933b8e-0000-7000-8000-000000000601' }),
    ).toBe(true);
    expect(decodes(AllocationIdPath, { allocationId: '42' })).toBe(false);
  });
});

// Stage 1 examples from docs/features/schedule-daily-view/contracts/openapi.yaml (components.examples).
// That file is written at its S3 target; until S3 the bars keep the rate segment (api-sync-report
// D-5), so the example's 09:00–13:00 interval travels here as 240 minutes a day. Date-times are written as they encode (`.000Z`).
const testUser3 = { id: '01933b8e-0000-7000-8000-000000000101', name: 'Test User 3' };
const dayViewDates = [
  '2026-11-30',
  '2026-12-01',
  '2026-12-02',
  '2026-12-03',
  '2026-12-04',
  '2026-12-05',
  '2026-12-06',
];
const day = (date: string, state: string, allocatedMinutes: number, capacityMinutes: number) => ({
  date,
  state,
  allocatedMinutes,
  capacityMinutes,
  away: false,
  timeOverlap: false,
});
const dayView = {
  from: '2026-11-30',
  to: '2026-12-06',
  days: dayViewDates,
  weeks: ['2026-11-30'],
  rows: [
    {
      employee,
      employmentEnd: null,
      incomplete: false,
      days: [
        day('2026-11-30', 'partly-booked', 240, 480),
        day('2026-12-01', 'partly-booked', 240, 480),
        day('2026-12-02', 'partly-booked', 240, 480),
        { ...day('2026-12-03', 'partly-booked', 480, 480), away: true },
        day('2026-12-04', 'non-working', 0, 0),
        day('2026-12-05', 'non-working', 0, 0),
        day('2026-12-06', 'non-working', 0, 0),
      ],
      weeks: [
        {
          weekStart: '2026-11-30',
          state: 'partly-booked',
          allocatedMinutes: 1200,
          capacityMinutes: 1920,
          leaveDays: 1,
          overbookedDays: [],
        },
      ],
      allocations: [
        {
          id: '01933b8e-0000-7000-8000-000000000601',
          project: {
            id: '01933b8e-0000-7000-8000-000000000501',
            name: 'Test Project 1',
            type: 'client',
          },
          away: false,
          segments: [
            {
              startsOn: '2026-11-30',
              endsOn: '2026-12-02',
              startsAtMinute: 540,
              endsAtMinute: 780,
            },
          ],
          minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 720 }],
          needsAttention: false,
          version: 2,
          lastChangedBy: testUser3,
          lastChangedAt: '2026-11-22T12:00:00.000Z',
        },
        {
          id: '01933b8e-0000-7000-8000-000000000602',
          project: null,
          away: true,
          segments: [{ ...leaveSegment, startsOn: '2026-12-03', endsOn: '2026-12-03' }],
          minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 480 }],
          needsAttention: null,
          version: 1,
          lastChangedBy: testUser3,
          lastChangedAt: '2026-11-22T12:00:00.000Z',
        },
      ],
    },
  ],
};
const myDayView = {
  from: '2026-11-30',
  to: '2026-12-06',
  days: dayViewDates,
  weeks: ['2026-11-30'],
  row: {
    employee,
    employmentEnd: null,
    incomplete: false,
    days: [
      ...dayViewDates.slice(0, 5).map((date) => day(date, 'free', 0, 480)),
      ...dayViewDates.slice(5).map((date) => day(date, 'non-working', 0, 0)),
    ],
    weeks: [
      {
        weekStart: '2026-11-30',
        state: 'free',
        allocatedMinutes: 0,
        capacityMinutes: 2400,
        leaveDays: 0,
        overbookedDays: [],
      },
    ],
    allocations: [],
  },
};
// The Board example: a «40/40» week overbooked by one day (AC-06).
const overbookedWeekCell = {
  weekStart: '2026-11-30',
  state: 'overbooked',
  allocatedMinutes: 2400,
  capacityMinutes: 2400,
  leaveDays: 0,
  overbookedDays: ['2026-12-02'],
  daysOver: [{ date: '2026-12-02', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 }],
};
// DayOverbookingConfirmationRequired, LeaveConfirmationRequired and OverlapConfirmationRequired details.
const dayImpact = {
  overbookedDays: [
    { date: '2026-12-02', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
  ],
  overbookedWeeks: [
    {
      weekStart: '2026-11-30',
      capacityMinutes: 2400,
      allocatedMinutes: 2400,
      overMinutes: 0,
      overbookedDays: ['2026-12-02'],
      existingMinutes: 1440,
      changeMinutes: 960,
    },
  ],
  workOnLeaveDays: [],
  timeOverlaps: [],
};
const leaveImpact = {
  overbookedDays: [
    { date: '2026-12-03', capacityMinutes: 480, allocatedMinutes: 720, overMinutes: 240 },
  ],
  overbookedWeeks: [
    {
      weekStart: '2026-11-30',
      capacityMinutes: 2400,
      allocatedMinutes: 2640,
      overMinutes: 240,
      overbookedDays: ['2026-12-03'],
      existingMinutes: 2400,
      changeMinutes: 240,
    },
  ],
  workOnLeaveDays: [
    {
      allocationId: '01933b8e-0000-7000-8000-000000000601',
      project: {
        id: '01933b8e-0000-7000-8000-000000000501',
        name: 'Test Project 1',
        type: 'client',
      },
      days: ['2026-12-03'],
    },
  ],
  timeOverlaps: [],
};
const overlapImpact = {
  overbookedDays: [],
  overbookedWeeks: [],
  workOnLeaveDays: [],
  timeOverlaps: [
    {
      date: '2026-12-01',
      startMinute: 660,
      endMinute: 720,
      allocations: [
        {
          allocationId: '01933b8e-0000-7000-8000-000000000601',
          project: {
            id: '01933b8e-0000-7000-8000-000000000501',
            name: 'Test Project 1',
            type: 'client',
          },
        },
        {
          allocationId: null,
          project: {
            id: '01933b8e-0000-7000-8000-000000000503',
            name: 'Test Project 2',
            type: 'internal',
          },
        },
      ],
    },
  ],
};

const roundTrips = <A, I>(schema: Schema.Schema<A, I>, value: unknown) =>
  Schema.encodeSync(schema)(Schema.decodeUnknownSync(schema)(value));

describe('schedule-daily-view stage 1 contracts round-trip the OpenAPI examples', () => {
  it.each([
    ['DayView', DayView, dayView],
    ['MyDayView', MyDayView, myDayView],
    ['DayCell (away and booked)', DayCell, dayView.rows[0]?.days[3]],
    ['BoardCell.overbookedDays', BoardCell, overbookedWeekCell],
    ['AllocationImpact.overbookedDays', AllocationImpact, dayImpact],
    ['AllocationImpact on leave days', AllocationImpact, leaveImpact],
    ['AllocationImpact.timeOverlaps (AC-25)', AllocationImpact, overlapImpact],
    ['WeekOver.overbookedDays', WeekOver, dayImpact.overbookedWeeks[0]],
  ] as const)('%s', (_, schema, example) => {
    expect(roundTrips(schema as Schema.Schema<unknown, unknown>, example)).toEqual(example);
  });

  it('the day-view error examples', () => {
    const outOfRange = {
      _tag: 'ValidationError',
      code: 'scheduling.window_out_of_range',
      message: 'The day view shows one to four weeks within 12 months back and 52 weeks ahead',
      details: { rules: ['window_out_of_range'] },
    };
    expect(decodes(ApiErrorBody, { error: outOfRange })).toBe(true);
    expect(decodes(WindowRuleViolations, outOfRange.details)).toBe(true);
  });
});

describe('schedule-daily-view stage 1 shapes are additive', () => {
  it('week cells still decode without overbookedDays and daysOver', () => {
    const { overbookedDays: _cellDays, daysOver: _daysOver, ...weekCell } = overbookedWeekCell;
    expect(roundTrips(BoardCell, weekCell)).toEqual(weekCell);
  });

  it('the impact of every save names its overbooked days (T04)', () => {
    const { overbookedDays: _impactDays, ...weekImpact } = dayImpact;
    expect(decodes(AllocationImpact, { ...weekImpact, overbookedWeeks: [] })).toBe(false);
  });

  it('an impact from before stage 3 reads as no time overlaps (T19)', () => {
    const { timeOverlaps: _overlaps, ...beforeS3 } = dayImpact;
    expect(Schema.decodeUnknownSync(AllocationImpact)(beforeS3).timeOverlaps).toEqual([]);
  });

  it('a time overlap names exactly two sides (AC-25)', () => {
    const [overlap] = overlapImpact.timeOverlaps;
    const oneSide = { ...overlap, allocations: overlap?.allocations.slice(0, 1) };
    expect(decodes(AllocationImpact, { ...overlapImpact, timeOverlaps: [oneSide] })).toBe(false);
  });

  it('a week of the impact splits its hours into existing and this change (T34)', () => {
    const week = dayImpact.overbookedWeeks[0];
    expect(week && week.existingMinutes + week.changeMinutes).toBe(week?.allocatedMinutes);
    const { changeMinutes: _change, ...withoutSplit } = week ?? {};
    expect(decodes(WeekOver, withoutSplit)).toBe(false);
  });

  it('a cell names the hours over of each overbooked day (T34)', () => {
    expect(
      decodes(BoardCell, {
        ...overbookedWeekCell,
        daysOver: [
          { date: 'Wednesday', capacityMinutes: 480, allocatedMinutes: 960, overMinutes: 480 },
        ],
      }),
    ).toBe(false);
  });

  it('day views carry the interval segment from stage 3, not the rate (D-5)', () => {
    const row = dayView.rows[0];
    const bar = {
      ...row?.allocations[0],
      segments: [
        { startsOn: '2026-11-30', endsOn: '2026-12-02', rateMinutes: 240, ratePeriod: 'day' },
      ],
    };
    expect(decodes(DayView, dayView)).toBe(true);
    expect(decodes(DayView, { ...dayView, rows: [{ ...row, allocations: [bar] }] })).toBe(false);
  });

  it('a day view holds 7 to 28 days and 1 to 4 weeks', () => {
    expect(decodes(DayView, { ...dayView, days: dayViewDates.slice(1) })).toBe(false);
    expect(decodes(MyDayView, { ...myDayView, weeks: [] })).toBe(false);
    const fiveWeeks = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28'];
    expect(decodes(MyDayView, { ...myDayView, weeks: fiveWeeks })).toBe(false);
  });

  it('a day cell needs its away and overlap flags', () => {
    const { timeOverlap: _overlap, ...cell } = day('2026-12-01', 'free', 0, 480);
    expect(decodes(DayCell, cell)).toBe(false);
    expect(decodes(DayCell, { ...cell, timeOverlap: false, capacityMinutes: null })).toBe(true);
  });
});

describe('schedule-daily-view day window queries', () => {
  it('the day view takes a window and filters; weeks is a whole number as a query string', () => {
    expect(
      Schema.decodeUnknownSync(DayViewQuery)({
        from: '2026-11-30',
        weeks: '2',
        teamId: '01933b8e-0000-7000-8000-000000000201',
        projectId: '01933b8e-0000-7000-8000-000000000501',
      }),
    ).toEqual({
      from: '2026-11-30',
      weeks: 2,
      teamId: '01933b8e-0000-7000-8000-000000000201',
      projectId: '01933b8e-0000-7000-8000-000000000501',
    });
    expect(Schema.decodeUnknownSync(DayViewQuery)({})).toEqual({});
    expect(decodes(DayViewQuery, { from: '2026-02-30' })).toBe(false);
    expect(decodes(DayViewQuery, { weeks: '1.5' })).toBe(false);
    expect(decodes(DayViewQuery, { teamId: '42' })).toBe(false);
  });

  it('a weeks outside 1 to 4 passes the query, for the server to answer window_out_of_range (AC-03)', () => {
    expect(Schema.decodeUnknownSync(MyDayViewQuery)({ weeks: '5' })).toEqual({ weeks: 5 });
    expect(Schema.decodeUnknownSync(DayViewQuery)({ weeks: '0' })).toEqual({ weeks: 0 });
    expect([0, 1, 4, 5].map((weeks) => Schema.is(DayWindowWeeks)(weeks))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});

// Examples from docs/features/schedule-daily-view/contracts/openapi.yaml (`Timeline`, `MyTimeline`).
const timeline = {
  date: '2026-12-01',
  rows: [
    {
      employee,
      employmentEnd: null,
      incomplete: false,
      day: { ...day('2026-12-01', 'partly-booked', 360, 480) },
      workingHours: { startMinute: 540, endMinute: 1020 },
      blocks: [
        {
          allocationId: '01933b8e-0000-7000-8000-000000000601',
          project: {
            id: '01933b8e-0000-7000-8000-000000000501',
            name: 'Test Project 1',
            type: 'client',
          },
          away: false,
          span: { startMinute: 540, endMinute: 780 },
          minutes: 240,
          outsideWorkingHours: false,
        },
        {
          allocationId: '01933b8e-0000-7000-8000-000000000603',
          project: {
            id: '01933b8e-0000-7000-8000-000000000503',
            name: 'Test Project 2',
            type: 'internal',
          },
          away: false,
          span: { startMinute: 840, endMinute: 960 },
          minutes: 120,
          outsideWorkingHours: false,
        },
      ],
      freeTime: [
        { startMinute: 780, endMinute: 840 },
        { startMinute: 960, endMinute: 1020 },
      ],
      overlaps: [],
    },
  ],
};
const myTimeline = {
  date: '2026-12-03',
  row: {
    employee,
    employmentEnd: null,
    incomplete: false,
    day: { ...day('2026-12-03', 'partly-booked', 480, 480), away: true },
    workingHours: { startMinute: 540, endMinute: 1020 },
    blocks: [
      {
        allocationId: '01933b8e-0000-7000-8000-000000000602',
        project: { id: '01933b8e-0000-7000-8000-000000000502', name: 'Test Leave', type: 'leave' },
        away: true,
        span: { startMinute: 540, endMinute: 1020 },
        minutes: 480,
        outsideWorkingHours: false,
      },
    ],
    freeTime: [],
    overlaps: [],
  },
};

describe('schedule-daily-view stage 3 timeline contracts (getTimeline, getMyTimeline)', () => {
  it.each([
    ['Timeline', Timeline, timeline],
    ['MyTimeline', MyTimeline, myTimeline],
  ] as const)('round-trips the %s example unchanged', (_, schema, example) => {
    const decoded = Schema.decodeUnknownSync(schema as Schema.Schema<unknown, unknown>)(example);
    expect(Schema.encodeSync(schema as Schema.Schema<unknown, unknown>)(decoded)).toEqual(example);
  });

  it('a row after a hidden employment end carries null working hours and no blocks (AC-29)', () => {
    const [row] = timeline.rows;
    expect(
      decodes(TimelineRow, { ...row, workingHours: null, blocks: [], freeTime: [], overlaps: [] }),
    ).toBe(true);
  });

  it('a row names its overlaps with both projects (AC-25)', () => {
    const [row] = timeline.rows;
    const side = (id: string) => ({
      allocationId: id,
      project: {
        id: '01933b8e-0000-7000-8000-000000000501',
        name: 'Test Project 1',
        type: 'client',
      },
    });
    const overlap = {
      date: '2026-12-01',
      startMinute: 660,
      endMinute: 720,
      allocations: [
        side('01933b8e-0000-7000-8000-000000000601'),
        side('01933b8e-0000-7000-8000-000000000603'),
      ],
    };
    expect(decodes(TimelineRow, { ...row, overlaps: [overlap] })).toBe(true);
    expect(decodes(TimelineRow, { ...row, overlaps: [{ ...overlap, allocations: [] }] })).toBe(
      false,
    );
  });

  it('a computed span may end off a whole minute, within the day (AC-27b)', () => {
    expect(decodes(TimeSpan, { startMinute: 540, endMinute: 924.5 })).toBe(true);
    expect(decodes(TimeSpan, { startMinute: 540, endMinute: 1441 })).toBe(false);
    expect(decodes(TimeSpan, { startMinute: -1, endMinute: 60 })).toBe(false);
  });

  it('the timeline needs a date and takes the board filters; the own timeline only a date', () => {
    expect(
      Schema.decodeUnknownSync(TimelineQuery)({
        date: '2026-12-01',
        teamId: '01933b8e-0000-7000-8000-000000000201',
        projectId: '01933b8e-0000-7000-8000-000000000501',
      }),
    ).toEqual({
      date: '2026-12-01',
      teamId: '01933b8e-0000-7000-8000-000000000201',
      projectId: '01933b8e-0000-7000-8000-000000000501',
    });
    expect(decodes(TimelineQuery, {})).toBe(false);
    expect(decodes(TimelineQuery, { date: '2026-02-30' })).toBe(false);
    expect(decodes(TimelineQuery, { date: '2026-12-01', teamId: '42' })).toBe(false);
    expect(Schema.decodeUnknownSync(MyTimelineQuery)({ date: '2026-12-01' })).toEqual({
      date: '2026-12-01',
    });
    expect(decodes(MyTimelineQuery, {})).toBe(false);
  });
});
