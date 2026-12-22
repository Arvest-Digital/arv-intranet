import { Either, Schema } from 'effect';
import { describe, expect, it } from 'vitest';
import { ApiErrorBody } from '../shared';
import { PastChangeNeedsConfirmation, SchedulingErrorCodes } from './errors';
import { GestureStepsQuery, GestureStepTable, LayoutPreview, LayoutPreviewQuery } from './gestures';
import {
  AllocationBar,
  AllocationDetail,
  AllocationMove,
  AllocationSplitParts,
  BoardByPerson,
  BoardPersonRow,
  DayViewByPerson,
  DayViewPersonRow,
  MyDayViewByPerson,
  MyScheduleByPerson,
  MyTimelineByPerson,
  ProjectRow,
  TimelineByPerson,
  TimelinePersonRow,
} from './reads';
import {
  AllocationRemovalResult,
  AllocationSaveResult,
  AllocationTerms,
  AllocationTermsChange,
  AllocationTermsConflictDetails,
  AllocationTermsRemovalQuery,
  AllocationTermsRuleViolations,
} from './writes';

// The examples of docs/features/scheduling/contracts/openapi.yaml
// (components.examples), copied verbatim: the contract and these schemas must agree.

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const fails = (schema: Schema.Schema.AnyNoContext, value: unknown): boolean =>
  Either.isLeft(Schema.decodeUnknownEither(schema)(value));
const roundTrips = <A, I>(schema: Schema.Schema<A, I>, value: unknown) => {
  const decoded = Schema.decodeUnknownSync(schema)(value);
  expect(Schema.encodeSync(schema)(decoded)).toEqual(value);
};

const employee = {
  id: '01933b8e-0000-7000-8000-000000000301',
  fullName: 'Test User 1',
  team: null,
};
const project = {
  id: '01933b8e-0000-7000-8000-000000000501',
  name: 'Test Project',
  type: 'client',
};
const project2 = {
  id: '01933b8e-0000-7000-8000-000000000503',
  name: 'Test Project 2',
  type: 'internal',
};
const changedBy = { id: '01933b8e-0000-7000-8000-000000000102', name: 'Test User 2' };
const at = '2026-11-28T09:00:00.000Z';
const noOverflow = { pastEmploymentEnd: false, pastProjectClose: false };

// AC-01: Mon 10:00 + 20 h over 09:00–17:00 → Mon 10–17, Tue 09–17, Wed 09–14.
const allocationTerms = {
  employeeId: '01933b8e-0000-7000-8000-000000000301',
  projectId: '01933b8e-0000-7000-8000-000000000501',
  startsOn: '2026-11-30',
  startsAtMinute: 600,
  estimateMinutes: 1200,
  title: 'Checkout redesign',
};
const allocationChange = { version: 2, estimateMinutes: 1440, confirmPast: true };
const pieces = [
  { date: '2026-11-30', startMinute: 600, endMinute: 1020 },
  { date: '2026-12-01', startMinute: 540, endMinute: 1020 },
  { date: '2026-12-02', startMinute: 540, endMinute: 840 },
];
const workDetail = {
  id: '01933b8e-0000-7000-8000-000000000601',
  employee,
  away: false,
  project,
  title: 'Checkout redesign',
  startsAt: { date: '2026-11-30', minute: 600 },
  endsAt: { date: '2026-12-02', minute: 840 },
  estimateMinutes: 1200,
  pieces,
  needsAttention: false,
  version: 1,
  lastChangedBy: changedBy,
  lastChangedAt: at,
  createdAt: at,
};
const leaveDetail = {
  id: '01933b8e-0000-7000-8000-000000000605',
  employee,
  away: true,
  project: null,
  startsOn: '2026-12-04',
  endsOn: '2026-12-04',
  needsAttention: null,
  version: 1,
  lastChangedBy: changedBy,
  lastChangedAt: at,
  createdAt: at,
};
const shiftedOne = {
  allocationId: '01933b8e-0000-7000-8000-000000000602',
  kind: 'shifted',
  project: project2,
  title: null,
  before: {
    startsAt: { date: '2026-12-02', minute: 540 },
    endsAt: { date: '2026-12-02', minute: 1020 },
  },
  after: {
    startsAt: { date: '2026-12-02', minute: 840 },
    endsAt: { date: '2026-12-03', minute: 840 },
  },
  touchesPast: false,
  overflow: noOverflow,
};
const saveResult = { allocation: workDetail, shifted: [shiftedOne] };

const pastConfirmation = {
  error: {
    _tag: 'ConfirmationRequired',
    code: 'scheduling.past_change_needs_confirmation',
    message: 'This change touches days before today; confirm what moves',
    details: {
      affected: [
        {
          allocationId: '01933b8e-0000-7000-8000-000000000603',
          kind: 'changed',
          project,
          title: 'Checkout redesign',
          before: {
            startsAt: { date: '2026-11-26', minute: 540 },
            endsAt: { date: '2026-11-26', minute: 1020 },
          },
          after: {
            startsAt: { date: '2026-11-26', minute: 600 },
            endsAt: { date: '2026-11-27', minute: 600 },
          },
          touchesPast: true,
          overflow: noOverflow,
        },
        {
          allocationId: '01933b8e-0000-7000-8000-000000000604',
          kind: 'shifted',
          project: project2,
          title: null,
          before: {
            startsAt: { date: '2026-11-27', minute: 540 },
            endsAt: { date: '2026-11-27', minute: 1020 },
          },
          after: {
            startsAt: { date: '2026-11-27', minute: 600 },
            endsAt: { date: '2026-11-30', minute: 600 },
          },
          touchesPast: true,
          overflow: noOverflow,
        },
      ],
    },
  },
};

const barPieces = pieces.map((p) => ({ ...p, needsAttention: false }));
const bar1 = {
  id: '01933b8e-0000-7000-8000-000000000601',
  project,
  title: 'Checkout redesign',
  startsAt: { date: '2026-11-30', minute: 600 },
  endsAt: { date: '2026-12-02', minute: 840 },
  estimateMinutes: 1200,
  pieces: barPieces,
  minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 1200 }],
  needsAttention: false,
  version: 1,
  lastChangedBy: changedBy,
  lastChangedAt: at,
};
const bar2 = {
  id: '01933b8e-0000-7000-8000-000000000602',
  project: project2,
  title: null,
  startsAt: { date: '2026-12-02', minute: 840 },
  endsAt: { date: '2026-12-03', minute: 840 },
  estimateMinutes: 480,
  pieces: [
    { date: '2026-12-02', startMinute: 840, endMinute: 1020, needsAttention: false },
    { date: '2026-12-03', startMinute: 540, endMinute: 840, needsAttention: null },
  ],
  minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 480 }],
  needsAttention: false,
  version: 2,
  lastChangedBy: changedBy,
  lastChangedAt: at,
};
const leaveBar = {
  id: '01933b8e-0000-7000-8000-000000000605',
  project: null,
  startsOn: '2026-12-04',
  endsOn: '2026-12-04',
  minutesPerWeek: [{ weekStart: '2026-11-30', minutes: 480 }],
  needsAttention: null,
  version: 1,
  lastChangedBy: changedBy,
  lastChangedAt: at,
};
const weekCell = {
  weekStart: '2026-11-30',
  state: 'partly-booked',
  allocatedMinutes: 1680,
  capacityMinutes: 2400,
  leaveDays: 1,
  overbookedDays: [],
  daysOver: [],
};
const projects = [
  { project, allocations: [bar1] },
  { project: project2, allocations: [bar2] },
];
const boardPersonRow = {
  employee,
  employmentEnd: null,
  incomplete: false,
  cells: [weekCell],
  projects,
  leave: [leaveBar],
};
const dayCell = {
  date: '2026-12-01',
  state: 'partly-booked',
  allocatedMinutes: 480,
  capacityMinutes: 480,
  away: false,
  timeOverlap: false,
  workingHours: { startMinute: 540, endMinute: 1080 },
};

const gestureTable = {
  allocationId: '01933b8e-0000-7000-8000-000000000601',
  version: 1,
  kind: 'move',
  scale: 'week',
  from: '2026-11-30',
  to: '2026-12-13',
  positions: [
    {
      steps: -1,
      startsAt: { date: '2026-11-27', minute: 600 },
      endsAt: { date: '2026-12-01', minute: 840 },
      estimateMinutes: 1200,
      shifted: [],
      touchesPast: true,
      overflow: noOverflow,
      refusal: null,
    },
    {
      steps: 1,
      startsAt: { date: '2026-12-01', minute: 600 },
      endsAt: { date: '2026-12-03', minute: 840 },
      estimateMinutes: 1200,
      shifted: [
        {
          allocationId: '01933b8e-0000-7000-8000-000000000602',
          kind: 'shifted',
          project: project2,
          title: null,
          before: {
            startsAt: { date: '2026-12-02', minute: 840 },
            endsAt: { date: '2026-12-03', minute: 840 },
          },
          after: {
            startsAt: { date: '2026-12-03', minute: 840 },
            endsAt: { date: '2026-12-07', minute: 840 },
          },
          touchesPast: false,
          overflow: noOverflow,
        },
      ],
      touchesPast: false,
      overflow: noOverflow,
      refusal: null,
    },
  ],
};

describe('schedule-effort-allocations writes', () => {
  it('round-trips the AC-01 terms, with and without a title', () => {
    roundTrips(AllocationTerms, allocationTerms);
    const { title: _title, ...untitled } = allocationTerms;
    roundTrips(AllocationTerms, untitled);
  });

  it('refuses terms without an estimate, with an end date or with the old confirm', () => {
    const { estimateMinutes: _estimate, ...noEstimate } = allocationTerms;
    expect(fails(AllocationTerms, noEstimate)).toBe(true);
    expect(fails(AllocationTerms, { ...allocationTerms, endsOn: '2026-12-02' })).toBe(true);
    expect(fails(AllocationTerms, { ...allocationTerms, endsAtMinute: 840 })).toBe(true);
    expect(fails(AllocationTerms, { ...allocationTerms, confirm: true })).toBe(true);
  });

  it('refuses an estimate that is not a whole positive number of minutes', () => {
    for (const estimateMinutes of [0, -15, 7.5, '1200']) {
      expect(fails(AllocationTerms, { ...allocationTerms, estimateMinutes })).toBe(true);
    }
  });

  it('refuses a start time outside the day', () => {
    expect(fails(AllocationTerms, { ...allocationTerms, startsAtMinute: -15 })).toBe(true);
    expect(fails(AllocationTerms, { ...allocationTerms, startsAtMinute: 1455 })).toBe(true);
  });

  it('takes a title of 1–200 trimmed chars (AC-16)', () => {
    expect(fails(AllocationTerms, { ...allocationTerms, title: 'x'.repeat(200) })).toBe(false);
    expect(fails(AllocationTerms, { ...allocationTerms, title: 'x'.repeat(201) })).toBe(true);
    expect(fails(AllocationTerms, { ...allocationTerms, title: '' })).toBe(true);
    expect(fails(AllocationTerms, { ...allocationTerms, title: ' padded ' })).toBe(true);
  });

  it('round-trips the change example; title null clears, fields are optional', () => {
    roundTrips(AllocationTermsChange, allocationChange);
    roundTrips(AllocationTermsChange, { version: 3, title: null });
    roundTrips(AllocationTermsChange, {
      version: 3,
      startsOn: '2026-12-01',
      startsAtMinute: 540,
    });
  });

  it('refuses a change without a version or with the old interval fields', () => {
    expect(fails(AllocationTermsChange, { estimateMinutes: 480 })).toBe(true);
    expect(fails(AllocationTermsChange, { version: 0 })).toBe(true);
    expect(fails(AllocationTermsChange, { version: 1, endsAtMinute: 840 })).toBe(true);
  });

  it('takes the last day for leave (T08); the api refuses it for work (end_date_on_work)', () => {
    roundTrips(AllocationTermsChange, { version: 1, startsOn: '2026-12-01', endsOn: '2026-12-02' });
  });

  it('round-trips the save result; a leave save carries the leave detail', () => {
    roundTrips(AllocationSaveResult, saveResult);
    roundTrips(AllocationSaveResult, { allocation: leaveDetail, shifted: [shiftedOne] });
    roundTrips(AllocationSaveResult, { allocation: workDetail, shifted: [] });
  });

  it('reads the removal query and round-trips the removal result', () => {
    const decode = Schema.decodeUnknownEither(AllocationTermsRemovalQuery);
    expect(decode({ version: '3' })).toEqual(Either.right({ version: 3 }));
    expect(decode({ version: '3', confirmPast: 'true' })).toEqual(
      Either.right({ version: 3, confirmPast: true }),
    );
    expect(Either.isLeft(decode({ version: '3', confirmPast: 'yes' }))).toBe(true);
    expect(Either.isLeft(decode({}))).toBe(true);
    // D-21, AC-24: what a removal takes; left out = the allocation alone.
    expect(decode({ version: '3', scope: 'allocation' })).toEqual(
      Either.right({ version: 3, scope: 'allocation' }),
    );
    expect(Either.isLeft(decode({ version: '3', scope: 'all' }))).toBe(true);
    // Ruling 2026-12-09: `scope=split` carries the listed parts with their versions.
    const p1 = '01933b8e-0000-7000-8000-000000000601';
    const p2 = '01933b8e-0000-7000-8000-000000000602';
    expect(decode({ version: '3', scope: 'split', parts: `${p1}:3,${p2}:1` })).toEqual(
      Either.right({
        version: 3,
        scope: 'split',
        parts: [
          { allocationId: p1, version: 3 },
          { allocationId: p2, version: 1 },
        ],
      }),
    );
    expect(
      Schema.encodeSync(AllocationTermsRemovalQuery)({
        version: 3,
        scope: 'split',
        parts: [{ allocationId: p1, version: 3 }],
      }),
    ).toEqual({ version: '3', scope: 'split', parts: `${p1}:3` });
    // Without the parts, with parts for one allocation, or with a malformed part: refused.
    expect(Either.isLeft(decode({ version: '3', scope: 'split' }))).toBe(true);
    expect(Either.isLeft(decode({ version: '3', parts: `${p1}:3` }))).toBe(true);
    expect(Either.isLeft(decode({ version: '3', scope: 'split', parts: '' }))).toBe(true);
    expect(Either.isLeft(decode({ version: '3', scope: 'split', parts: `${p1}:0` }))).toBe(true);
    expect(Either.isLeft(decode({ version: '3', scope: 'split', parts: `${p1}` }))).toBe(true);
    expect(Either.isLeft(decode({ version: '3', scope: 'split', parts: 'nope:1' }))).toBe(true);
    roundTrips(AllocationRemovalResult, {
      allocationId: '01933b8e-0000-7000-8000-000000000601',
      shifted: [shiftedOne],
    });
  });

  it('reads the start + estimate rule violations and refuses the retired past rules', () => {
    roundTrips(AllocationTermsRuleViolations, { rules: ['estimate_off_quarter_hour'] });
    roundTrips(AllocationTermsRuleViolations, {
      rules: ['outside_employment_period'],
      lastBookableDate: '2026-12-15',
    });
    roundTrips(AllocationTermsRuleViolations, { rules: ['work_on_leave_project'] });
    expect(fails(AllocationTermsRuleViolations, { rules: ['starts_before_today'] })).toBe(true);
    expect(fails(AllocationTermsRuleViolations, { rules: [] })).toBe(true);
  });

  it('round-trips the version conflict with the current detail', () => {
    roundTrips(AllocationTermsConflictDetails, { current: workDetail });
  });
});

describe('schedule-effort-allocations past-change confirmation', () => {
  it('decodes the PastChangeNeedsConfirmation example as an error body and its details', () => {
    const body = Schema.decodeUnknownSync(ApiErrorBody)(pastConfirmation);
    expect(body.error.code).toBe(SchedulingErrorCodes.pastChangeNeedsConfirmation);
    roundTrips(PastChangeNeedsConfirmation, pastConfirmation.error.details);
  });

  it('refuses an empty list of affected allocations', () => {
    expect(fails(PastChangeNeedsConfirmation, { affected: [] })).toBe(true);
  });
});

describe('schedule-effort-allocations moves', () => {
  it('takes a created part with no id and no before, and a removed one with no after', () => {
    roundTrips(AllocationMove, {
      ...shiftedOne,
      allocationId: null,
      kind: 'created',
      before: null,
    });
    roundTrips(AllocationMove, { ...shiftedOne, kind: 'removed', after: null });
  });

  it('refuses an unknown kind, a missing overflow or an off-day minute', () => {
    expect(fails(AllocationMove, { ...shiftedOne, kind: 'reflowed' })).toBe(true);
    const { overflow: _overflow, ...noOverflowField } = shiftedOne;
    expect(fails(AllocationMove, noOverflowField)).toBe(true);
    const bad = clone(shiftedOne);
    bad.after.endsAt.minute = 1441;
    expect(fails(AllocationMove, bad)).toBe(true);
  });

  it('keeps an exact, fractional computed end (part-timers, ADR-0009)', () => {
    const exact = clone(shiftedOne);
    exact.after.endsAt.minute = 913.5;
    roundTrips(AllocationMove, exact);
  });
});

describe('schedule-effort-allocations reads', () => {
  it('round-trips work and leave details, told apart by away', () => {
    roundTrips(AllocationDetail, workDetail);
    roundTrips(AllocationDetail, leaveDetail);
    const decoded = Schema.decodeUnknownSync(AllocationDetail)(workDetail);
    expect(decoded.away ? null : decoded.estimateMinutes).toBe(1200);
  });

  it('refuses a work detail without a project or pieces, and leave with an estimate shape', () => {
    expect(fails(AllocationDetail, { ...workDetail, project: null })).toBe(true);
    const { pieces: _p, ...noPieces } = workDetail;
    expect(fails(AllocationDetail, noPieces)).toBe(true);
    // An incomplete record has no working time to lay the estimate out over (T08).
    roundTrips(AllocationDetail, { ...workDetail, pieces: [] });
    const { startsOn: _s, endsOn: _e, ...leaveNoDates } = leaveDetail;
    expect(fails(AllocationDetail, { ...leaveNoDates, startsAt: workDetail.startsAt })).toBe(true);
  });

  it('round-trips the BoardPersonRow example: two projects, two rows, then leave (AC-14)', () => {
    roundTrips(BoardPersonRow, boardPersonRow);
    const row = Schema.decodeUnknownSync(BoardPersonRow)(boardPersonRow);
    expect(row.projects.map((r) => r.project.id)).toEqual([project.id, project2.id]);
  });

  it('round-trips the same rows on the day view and the timeline', () => {
    roundTrips(DayViewPersonRow, {
      employee,
      employmentEnd: null,
      incomplete: false,
      workingDayStartMinute: 540,
      days: [dayCell],
      weeks: [weekCell],
      projects,
      leave: [leaveBar],
    });
    roundTrips(TimelinePersonRow, {
      employee,
      employmentEnd: '2027-03-31',
      incomplete: false,
      day: dayCell,
      workingHours: { startMinute: 540, endMinute: 1020 },
      freeTime: [],
      dayWork: [{ startMinute: 540, endMinute: 780, project: projects[0]!.project }],
      projects,
      leave: [],
    });
  });

  it('requires the working-day start on a day-view row, null or a minute of the day (T17)', () => {
    const dayRow = {
      employee,
      employmentEnd: null,
      incomplete: false,
      workingDayStartMinute: 480,
      days: [dayCell],
      weeks: [weekCell],
      projects,
      leave: [leaveBar],
    };
    roundTrips(DayViewPersonRow, dayRow);
    const { workingDayStartMinute: _start, ...without } = dayRow;
    expect(fails(DayViewPersonRow, without)).toBe(true);
    expect(fails(DayViewPersonRow, { ...dayRow, workingDayStartMinute: 1441 })).toBe(true);
  });

  it('refuses an empty project row and the old flat allocations list', () => {
    expect(fails(ProjectRow, { project, allocations: [] })).toBe(true);
    const { projects: _p, ...flat } = boardPersonRow;
    expect(fails(BoardPersonRow, { ...flat, allocations: [bar1] })).toBe(true);
  });

  it('keeps a trimmed, fractional estimate on a bar but refuses a title over 200 chars', () => {
    roundTrips(AllocationBar, { ...bar1, estimateMinutes: 1012.5, needsAttention: true });
    expect(fails(AllocationBar, { ...bar1, title: 'x'.repeat(201) })).toBe(true);
    expect(fails(AllocationBar, { ...bar1, project: null })).toBe(true);
  });

  it('marks the part of a bar past a limit per piece, and refuses a piece without the mark (AC-08)', () => {
    const overflowing = clone(bar1);
    overflowing.needsAttention = true;
    overflowing.pieces[2]!.needsAttention = true;
    roundTrips(AllocationBar, overflowing);
    expect(fails(AllocationBar, { ...bar1, pieces })).toBe(true);
  });

  it('round-trips every read answer as person rows (AC-14, AC-15)', () => {
    const window = { from: '2026-11-30', to: '2026-12-06', weeks: ['2026-11-30'] };
    // own-schedule-editing AC-03: what the own schedule may edit, and the projects it offers.
    const editing = {
      canEdit: true,
      projectOptions: [{ ...project2, closeDate: '2026-12-31' }],
    };
    roundTrips(BoardByPerson, { ...window, rows: [boardPersonRow] });
    roundTrips(MyScheduleByPerson, {
      employee,
      ...window,
      cells: [weekCell],
      projects,
      leave: [leaveBar],
      ...editing,
    });
    const days = [
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ];
    const dayRow = {
      employee,
      employmentEnd: null,
      incomplete: false,
      workingDayStartMinute: null,
      days: [dayCell],
      weeks: [weekCell],
      projects,
      leave: [leaveBar],
    };
    roundTrips(DayViewByPerson, { ...window, days, rows: [dayRow] });
    roundTrips(MyDayViewByPerson, { ...window, days, row: dayRow, ...editing });
    const timelineRow = {
      employee,
      employmentEnd: null,
      incomplete: false,
      day: dayCell,
      workingHours: null,
      freeTime: [],
      dayWork: [],
      projects,
      leave: [],
    };
    roundTrips(TimelineByPerson, { date: '2026-12-01', rows: [timelineRow] });
    roundTrips(MyTimelineByPerson, { date: '2026-12-01', row: timelineRow, ...editing });
    // Additive but required: an own read without its editing context is not the contract.
    expect(fails(MyTimelineByPerson, { date: '2026-12-01', row: timelineRow })).toBe(true);
    expect(
      fails(BoardByPerson, { ...window, rows: [{ ...boardPersonRow, projects: undefined }] }),
    ).toBe(true);
  });
});

describe('schedule-effort-allocations layout preview (AC-01, T27)', () => {
  const decode = Schema.decodeUnknownEither(LayoutPreviewQuery);
  const terms = { startsOn: '2026-11-23', startsAtMinute: '600', estimateMinutes: '1200' };
  const ID = '01933b8e-0000-7000-8000-000000000701';

  it('takes a new allocation (person + project) or a change (allocation id), from query strings', () => {
    expect(Either.getOrThrow(decode({ ...terms, employeeId: ID, projectId: ID }))).toEqual({
      startsOn: '2026-11-23',
      startsAtMinute: 600,
      estimateMinutes: 1200,
      employeeId: ID,
      projectId: ID,
    });
    expect(Either.getOrThrow(decode({ ...terms, allocationId: ID }))).toMatchObject({
      allocationId: ID,
      estimateMinutes: 1200,
    });
  });

  it('refuses neither, a person without a project, and an estimate of 0', () => {
    expect(Either.isLeft(decode(terms))).toBe(true);
    expect(Either.isLeft(decode({ ...terms, employeeId: ID }))).toBe(true);
    expect(Either.isLeft(decode({ ...terms, allocationId: ID, estimateMinutes: '0' }))).toBe(true);
  });

  it('round-trips the answer', () => {
    roundTrips(LayoutPreview, {
      startsAt: { date: '2026-11-23', minute: 600 },
      endsAt: { date: '2026-11-25', minute: 840 },
      estimateMinutes: 1200,
      shifted: [],
      touchesPast: false,
      overflow: { pastEmploymentEnd: false, pastProjectClose: false },
    });
  });
});

describe('schedule-effort-allocations gesture outcome table', () => {
  it('round-trips the GestureStepTable example', () => {
    roundTrips(GestureStepTable, gestureTable);
  });

  it('takes a refusal and a leave step without an estimate', () => {
    const table = clone(gestureTable) as unknown as {
      positions: Array<Record<string, unknown>>;
    };
    table.positions[0]!.refusal = {
      code: 'scheduling.project_closed',
      rules: [],
      lastBookableDate: '2026-11-30',
    };
    table.positions[1]!.estimateMinutes = null;
    roundTrips(GestureStepTable, table);
  });

  it('refuses the retired start-edge kind, the past refusal and an unknown scale', () => {
    expect(fails(GestureStepTable, { ...gestureTable, kind: 'start-edge' })).toBe(true);
    expect(fails(GestureStepTable, { ...gestureTable, scale: 'hour' })).toBe(true);
    const past = clone(gestureTable) as unknown as { positions: Array<Record<string, unknown>> };
    past.positions[0]!.refusal = {
      code: 'scheduling.past_not_rewritable',
      rules: ['starts_before_today'],
      lastBookableDate: null,
    };
    expect(fails(GestureStepTable, past)).toBe(true);
  });

  it('reads the query: kind and scale required, weeks a whole number', () => {
    const decode = Schema.decodeUnknownEither(GestureStepsQuery);
    expect(decode({ kind: 'end', scale: 'quarter', from: '2026-12-01', weeks: '1' })).toEqual(
      Either.right({ kind: 'end', scale: 'quarter', from: '2026-12-01', weeks: 1 }),
    );
    expect(Either.isLeft(decode({ kind: 'move' }))).toBe(true);
    expect(Either.isLeft(decode({ scale: 'day' }))).toBe(true);
    expect(Either.isLeft(decode({ kind: 'end-edge', scale: 'day' }))).toBe(true);
    expect(Either.isLeft(decode({ kind: 'move', scale: 'day', weeks: '1.5' }))).toBe(true);
  });
});

describe('schedule-effort-allocations split parts (D-21, AC-24)', () => {
  // components.examples.AllocationSplitParts
  const example = {
    allocationId: '01933b8e-0000-7000-8000-000000000611',
    parts: [
      {
        allocationId: '01933b8e-0000-7000-8000-000000000610',
        version: 2,
        startsAt: { date: '2026-12-07', minute: 540 },
        endsAt: { date: '2026-12-07', minute: 780 },
        estimateMinutes: 240,
      },
      {
        allocationId: '01933b8e-0000-7000-8000-000000000611',
        version: 1,
        startsAt: { date: '2026-12-08', minute: 540 },
        endsAt: { date: '2026-12-08', minute: 1020 },
        estimateMinutes: 480,
      },
    ],
  };

  it('round-trips the AllocationSplitParts example, and none for leave', () => {
    roundTrips(AllocationSplitParts, example);
    roundTrips(AllocationSplitParts, { allocationId: example.allocationId, parts: [] });
  });

  it('refuses a part without a version or with a version of 0', () => {
    const first = example.parts[0] as (typeof example.parts)[number];
    const { version: _, ...noVersion } = first;
    expect(fails(AllocationSplitParts, { ...example, parts: [noVersion] })).toBe(true);
    expect(fails(AllocationSplitParts, { ...example, parts: [{ ...first, version: 0 }] })).toBe(
      true,
    );
  });
});
