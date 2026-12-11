import { EmployeeId, ProjectId } from '@arv/kernel';
import { describe, expect, it } from 'vitest';
import { AllocationId, type IsoDate } from './allocation';
import type { EmploymentTerms } from './capacity';
import type { LeaveAllocation } from './effort-allocation';
import { type ImportQueue, type ImportRowProject, queueImport } from './import-queue';
import type {
  ImportAllocation,
  ImportLeaveRow,
  ImportResource,
  ImportWorkRow,
} from './import-rows';
import type { WorkCalendar } from './work-calendar';

// Monday 2026-11-02; working hours 09:00–18:00 (40 h over Mon–Fri from 09:00, plus the reserve
// hour of working-day-lunch ADR-0001).
const TODAY: IsoDate = '2026-10-28';
const EMPLOYEE = EmployeeId.make('00000000-0000-4000-8000-000000000001');
const ATLAS: ImportRowProject = {
  id: ProjectId.make('00000000-0000-4000-8000-000000000101'),
  name: 'Atlas',
  isLeave: false,
  closeDate: null,
};
const ORION: ImportRowProject = {
  id: ProjectId.make('00000000-0000-4000-8000-000000000102'),
  name: 'Orion',
  isLeave: false,
  closeDate: '2026-11-03',
};
const LEAVE: ImportRowProject = {
  id: ProjectId.make('00000000-0000-4000-8000-000000000103'),
  name: 'Annual leave',
  isLeave: true,
  closeDate: null,
};
const PROJECTS = new Map([
  ['atlas', ATLAS],
  ['orion', ORION],
  ['annual leave', LEAVE],
]);

const RESOURCE: ImportResource = {
  fullName: 'Ada Lovelace',
  firstRow: 2,
  teamName: null,
  contractMinutes: 40 * 60,
  workingDays: [1, 2, 3, 4, 5],
  employmentStart: '2025-01-06',
  employmentEnd: null,
};

const queueOf = (resource: ImportResource): ImportQueue => {
  const terms: EmploymentTerms = {
    contractMinutes: resource.contractMinutes,
    workingDays: resource.workingDays ?? [1, 2, 3, 4, 5],
    employmentStart: resource.employmentStart,
    employmentEnd: resource.employmentEnd,
  };
  const calendarWith = (leave: ReadonlyArray<LeaveAllocation>): WorkCalendar => {
    const leaveDays = new Set<IsoDate>();
    for (const l of leave) {
      for (let d = new Date(`${l.startsOn}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
        const day = d.toISOString().slice(0, 10);
        if (day > l.endsOn) break;
        leaveDays.add(day);
      }
    }
    return {
      terms,
      holidays: new Set(),
      leaveDays,
      workingDayStartMinute: 9 * 60,
      reserveMinutes: 60,
    };
  };
  return {
    work: [],
    leave: [],
    calendarWith,
    context: (calendar) => ({
      today: TODAY,
      employeeId: EMPLOYEE,
      calendar,
      projectCloseDates: new Map(
        [...PROJECTS.values()].flatMap((p) =>
          p.closeDate === null ? [] : [[p.id as string, p.closeDate]],
        ),
      ),
      newId: nextId,
    }),
    leaveContext: (projectCloseDate) => ({
      today: TODAY,
      employeeId: EMPLOYEE,
      employment: { startsOn: terms.employmentStart, endsOn: terms.employmentEnd },
      projectCloseDate,
    }),
  };
};

let sequence = 0;
const nextId = () =>
  AllocationId.make(`00000000-0000-7000-8000-${String(++sequence).padStart(12, '0')}`);

const work = (row: number, cells: Partial<ImportWorkRow> = {}): ImportWorkRow => ({
  kind: 'work',
  row,
  employee: 'Ada Lovelace',
  projectKey: 'atlas',
  startsOn: '2026-11-02',
  startsAtMinute: 9 * 60,
  estimateMinutes: 8 * 60,
  title: null,
  ...cells,
});

const leave = (row: number, cells: Partial<ImportLeaveRow> = {}): ImportLeaveRow => ({
  kind: 'leave',
  row,
  employee: 'Ada Lovelace',
  projectKey: 'annual leave',
  startsOn: '2026-11-03',
  endsOn: '2026-11-03',
  ...cells,
});

const run = (rows: ReadonlyArray<ImportAllocation>, resource: ImportResource = RESOURCE) =>
  queueImport(
    queueOf(resource),
    resource,
    rows,
    (key) => PROJECTS.get(key) as ImportRowProject,
    nextId,
  );

/** Each row's laid-out span: [row, start date, start minute, end date, end minute, parts]. */
const spans = (result: ReturnType<typeof run>) =>
  result.rows.map((r) => [r.row, r.startsOn, r.startsAtMinute, r.endsOn, r.endsAtMinute, r.parts]);

describe('queueImport — laying rows out (AC-22, ADR-0001)', () => {
  it('lays a start + estimate out over the working hours: working-day-lunch D-02 ends Wed 12:00', () => {
    const result = run([work(2, { startsAtMinute: 600, estimateMinutes: 20 * 60, title: 'API' })]);
    expect(result.problems).toEqual([]);
    expect(result.rows).toEqual([
      {
        row: 2,
        kind: 'work',
        startsOn: '2026-11-02',
        startsAtMinute: 600,
        estimateMinutes: 1200,
        title: 'API',
        endsOn: '2026-11-04',
        endsAtMinute: 720,
        // One allocation per day (D-22): the row is laid out as three parts.
        parts: 3,
        needsAttention: false,
      },
    ]);
    const [write] = result.writes;
    expect(result.writes).toHaveLength(3);
    expect(write?.before).toBeNull();
    expect(write?.after).toMatchObject({
      kind: 'work',
      version: 1,
      projectId: ATLAS.id,
      startsOn: '2026-11-02',
      startsAtMinute: 600,
      estimateMinutes: 480,
      title: 'API',
      pieces: [{ date: '2026-11-02', startsAtMinute: 600, endsAtMinute: 1080 }],
    });
    expect(
      result.writes.map((w) =>
        w.after?.kind === 'work' ? [w.after.startsOn, w.after.pieces] : null,
      ),
    ).toEqual([
      ['2026-11-02', [{ date: '2026-11-02', startsAtMinute: 600, endsAtMinute: 1080 }]],
      ['2026-11-03', [{ date: '2026-11-03', startsAtMinute: 540, endsAtMinute: 1080 }]],
      ['2026-11-04', [{ date: '2026-11-04', startsAtMinute: 540, endsAtMinute: 720 }]],
    ]);
    for (const w of result.writes) {
      expect(w.history).toMatchObject({ changeKind: 'imported', before: null, splitOf: null });
    }
  });

  it('goes through the queue in file order: a later row splits an earlier one (D-06)', () => {
    const result = run([
      work(2, { estimateMinutes: 16 * 60 }),
      work(3, { projectKey: 'orion', startsAtMinute: 13 * 60, estimateMinutes: 4 * 60 }),
    ]);
    expect(result.problems).toEqual([]);
    // Row 2 → Mon 09–13, then row 3 at Mon 13–17, then row 2's other 12 h Mon 17 – Wed 11 (AC-03),
    // one allocation per day (D-22): Mon 09–13, Mon 17–18, Tue, Wed.
    expect(spans(result)).toEqual([
      [2, '2026-11-02', 540, '2026-11-04', 660, 4],
      [3, '2026-11-02', 780, '2026-11-02', 1020, 1],
    ]);
    expect(result.writes).toHaveLength(5);
    expect(
      result.writes.map((w) => [
        w.before,
        w.after?.version,
        w.history.changeKind,
        w.history.splitOf,
      ]),
    ).toEqual(Array.from({ length: 5 }, () => [null, 1, 'imported', null]));
  });

  it('ripple applies: a later row inside a chain pushes what follows (D-04, D-05)', () => {
    const result = run([
      // Row 2 fills Monday's window (9 h), so row 3 on Tuesday is contiguous with it.
      work(2, { estimateMinutes: 9 * 60 }),
      work(3, { startsOn: '2026-11-03' }),
      work(4, { projectKey: 'orion', startsAtMinute: 13 * 60, estimateMinutes: 2 * 60 }),
    ]);
    expect(result.problems).toEqual([]);
    // Row 4 cuts row 2 at Mon 13:00; row 2's rest and row 3 move back 2 h.
    expect(spans(result)).toEqual([
      // One allocation per day (D-22): row 2 Mon 09–13, Mon 15–18, Tue 09–11; row 3 Tue, Wed.
      [2, '2026-11-02', 540, '2026-11-03', 660, 3],
      [3, '2026-11-03', 660, '2026-11-04', 600, 2],
      [4, '2026-11-02', 780, '2026-11-02', 900, 1],
    ]);
  });

  it('books leave first, so work is laid out around every leave day of the file (D-11)', () => {
    const result = run([work(2, { startsAtMinute: 600, estimateMinutes: 20 * 60 }), leave(3)]);
    expect(result.problems).toEqual([]);
    expect(result.rows.map((r) => [r.row, r.kind, r.startsOn, r.endsOn, r.endsAtMinute])).toEqual([
      [2, 'work', '2026-11-02', '2026-11-05', 720],
      [3, 'leave', '2026-11-03', '2026-11-03', null],
    ]);
    // Work on Mon, Wed and Thu: one allocation per day (D-22).
    expect(result.writes.map((w) => w.after?.kind)).toEqual(['leave', 'work', 'work', 'work']);
  });

  it('allows rows in the past: the import brings in the current plan', () => {
    const result = run([
      work(2, { startsOn: '2025-03-03' }),
      leave(3, { startsOn: '2025-03-10', endsOn: '2025-03-14' }),
    ]);
    expect(result.problems).toEqual([]);
    expect(result.writes.every((w) => w.touchesPast)).toBe(true);
  });

  it('marks work running past the close date or the employment end as needing attention (D-17)', () => {
    // Orion closes Tue: row 3 starts that day and runs into Wed. Row 2 ends past the employment end.
    const result = run(
      [
        work(2, { estimateMinutes: 16 * 60 }),
        work(3, { projectKey: 'orion', startsOn: '2026-11-03', estimateMinutes: 16 * 60 }),
      ],
      { ...RESOURCE, employmentEnd: '2026-11-04' },
    );
    expect(result.problems).toEqual([]);
    expect(result.rows.map((r) => [r.row, r.endsOn, r.needsAttention])).toEqual([
      [2, '2026-11-05', true],
      [3, '2026-11-04', true],
    ]);
    expect(run([work(2)]).rows[0]?.needsAttention).toBe(false);
  });

  it('an incomplete record lays nothing out: no end, needs attention (AC-06)', () => {
    const result = run([work(2)], { ...RESOURCE, contractMinutes: null });
    expect(result.problems).toEqual([]);
    expect(result.rows.map((r) => [r.endsOn, r.endsAtMinute, r.needsAttention])).toEqual([
      [null, null, true],
    ]);
  });
});

describe('queueImport — rows breaking the aggregate rules (AC-31)', () => {
  it('reports the work rules as the form checks them, each on its row', () => {
    const result = run([
      work(2, { startsAtMinute: 550 }),
      work(3, { estimateMinutes: 426 }),
      work(4, { estimateMinutes: 0 }),
      work(5, { title: 'x'.repeat(201) }),
      work(6, { startsOn: '2024-12-30' }),
      work(7, { projectKey: 'orion', startsOn: '2026-11-04' }),
      work(8),
    ]);
    expect(result.problems).toEqual([
      {
        row: 2,
        reason: 'invalid_allocation',
        message: 'Start time 09:10: starts go in 15-minute steps, before 24:00',
      },
      {
        row: 3,
        reason: 'invalid_allocation',
        message: 'Estimate 7.1 h: estimates go in 15-minute steps, e.g. 7.25',
      },
      {
        row: 4,
        reason: 'invalid_allocation',
        message: 'Estimate 0 h: the estimate must be above 0',
      },
      { row: 5, reason: 'invalid_allocation', message: 'Title is longer than 200 characters' },
      {
        row: 6,
        reason: 'outside_employment_period',
        message:
          'Start 2024-12-30 falls outside the employment period of «Ada Lovelace» (2025-01-06 to …)',
      },
      {
        row: 7,
        reason: 'invalid_allocation',
        message: '«Orion» closes on 2026-11-03; the allocation starts after it',
      },
    ]);
    // The clean row still goes through, so every problem shows at once.
    expect(result.rows.map((r) => r.row)).toEqual([8]);
  });

  it('reports the leave rules as before', () => {
    const result = run(
      [
        leave(2, { startsOn: '2026-11-10', endsOn: '2026-11-09' }),
        leave(3, { startsOn: '2026-11-27', endsOn: '2026-12-02' }),
      ],
      { ...RESOURCE, employmentEnd: '2026-11-30' },
    );
    expect(result.problems).toEqual([
      { row: 2, reason: 'end_before_start', message: 'End 2026-11-09 is before start 2026-11-10' },
      {
        row: 3,
        reason: 'outside_employment_period',
        message:
          '2026-11-27…2026-12-02 falls outside the employment period of «Ada Lovelace» (2025-01-06 to 2026-11-30)',
      },
    ]);
    expect(result.writes).toEqual([]);
  });
});
