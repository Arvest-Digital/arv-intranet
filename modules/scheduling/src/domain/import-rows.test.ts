import { Either, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { Segment } from './allocation';
import { ImportFileInvalid } from './errors';
import {
  checkImport,
  type ImportReference,
  importWindow,
  LEAVE_TIME_MESSAGE,
  MAX_IMPORT_ROWS,
  RATE_ROW_MESSAGE,
  readImportFile,
} from './import-rows';

/** Stage 3 rows (PRD §8): a daily start and end time; the retired Hours and Per left empty. */
const HEADER =
  'Employee,Team,Contract hours,Working days,Employment start,Employment end,Project,Project type,Start,End,Start time,End time,Hours,Per';

/** A row in `HEADER` order; anything left out is empty. */
const row = (cells: {
  employee?: string;
  team?: string;
  contract?: string;
  days?: string;
  empStart?: string;
  empEnd?: string;
  project?: string;
  type?: string;
  start?: string;
  end?: string;
  from?: string;
  to?: string;
  hours?: string;
  per?: string;
}) =>
  [
    cells.employee ?? 'Ada Lovelace',
    cells.team ?? 'Platform',
    cells.contract ?? '40',
    cells.days ?? 'Mon-Fri',
    cells.empStart ?? '2025-01-06',
    cells.empEnd ?? '',
    cells.project ?? 'Atlas',
    cells.type ?? 'client',
    cells.start ?? '2026-11-02',
    cells.end ?? '2026-11-27',
    cells.from ?? '09:00',
    cells.to ?? '13:00',
    cells.hours ?? '',
    cells.per ?? '',
  ].join(',');

const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

const REFERENCE: ImportReference = {
  today: '2026-10-28',
  employeeNames: [],
  openProjects: [],
  holidays: new Set(),
};

const read = (text: string) => {
  const result = readImportFile(text);
  if (Either.isLeft(result)) throw new Error(result.left.message);
  return result.right;
};

const check = (text: string, reference: Partial<ImportReference> = {}) =>
  checkImport(read(text), { ...REFERENCE, ...reference });

const reasons = (text: string, reference: Partial<ImportReference> = {}) =>
  check(text, reference).problems.map((p) => [p.row, p.reason]);

describe('readImportFile', () => {
  it('fails ImportFileInvalid naming the missing required columns', () => {
    expect(readImportFile('Employee,Team\nAda,Platform')).toEqual(
      Either.left(
        new ImportFileInvalid({
          message: 'The header row lacks the columns «Project», «Start», «End»',
        }),
      ),
    );
  });

  it('fails on an empty file, a header without rows and an open quote', () => {
    expect(Either.isLeft(readImportFile(''))).toBe(true);
    expect(Either.isLeft(readImportFile(`${HEADER}\n,,,\n`))).toBe(true);
    expect(Either.isLeft(readImportFile(`${HEADER}\n"Ada`))).toBe(true);
  });

  it(`refuses more than ${MAX_IMPORT_ROWS} rows`, () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, () => row({}));
    expect(Either.isLeft(readImportFile(csv(...rows)))).toBe(true);
  });

  it('matches headers ignoring case, extra spaces and order, and ignores unknown columns', () => {
    const parsed = read(
      'END  TIME ,  project,notes,employee,end,start,Start Time\n13:30,Atlas,whatever,Ada Lovelace,2026-11-06,2026-11-02,09:15',
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      row: 2,
      employee: 'Ada Lovelace',
      project: 'Atlas',
      startsOn: '2026-11-02',
      endsOn: '2026-11-06',
      startsAtMinute: 555,
      endsAtMinute: 810,
      givesRate: false,
    });
  });

  it('skips empty rows but keeps the spreadsheet row numbers', () => {
    const parsed = read(csv(row({}), ',,,,,,,,,,,', row({})));
    expect(parsed.rows.map((r) => r.row)).toEqual([2, 4]);
  });

  it('keeps formula-like names as plain text (PRD §6.1)', () => {
    const parsed = read(csv(row({ employee: '=HYPERLINK("x")', project: '@Atlas' })));
    expect(parsed.rows[0]?.employee).toBe('=HYPERLINK("x")');
    expect(parsed.rows[0]?.project).toBe('@Atlas');
  });

  it('reads decimal contract hours with a dot or a comma, and working-day lists', () => {
    const parsed = read(csv(row({ contract: '"37,5"', days: '"Mon, Wed, Fri"' })));
    expect(parsed.rows[0]?.employeeCells).toMatchObject({
      contractMinutes: 2250,
      workingDays: [1, 3, 5],
    });
  });

  it('reads times as H:MM or HH:MM up to 24:00, with spreadsheet seconds allowed', () => {
    const parsed = read(
      csv(row({ from: '7:45', to: '24:00' }), row({ from: '00:00', to: '13:15:00' })),
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows.map((r) => [r.startsAtMinute, r.endsAtMinute])).toEqual([
      [465, 1440],
      [0, 795],
    ]);
  });

  it('tells empty time cells and a rate apart from unreadable ones', () => {
    const parsed = read(csv(row({ from: '', to: '', hours: '8', per: 'day' })));
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      startsAtMinute: null,
      endsAtMinute: null,
      startTimeEmpty: true,
      endTimeEmpty: true,
      givesRate: true,
    });
  });

  it('reports unreadable cells with the column and value', () => {
    const parsed = read(
      csv(row({ start: '02/11/2026', days: 'Funday', type: 'gig', from: '9.30', to: '24:15' })),
    );
    expect(parsed.problems.map((p) => p.message)).toEqual([
      'Working days «Funday» are not weekdays such as «Mon-Fri»',
      'Project type «gig» is not one of client, internal, bench, training, leave',
      'Start «02/11/2026» is not a date between 2000 and 2099 (YYYY-MM-DD)',
      'Start time «9.30» is not a time of day between 00:00 and 24:00 (HH:MM)',
      'End time «24:15» is not a time of day between 00:00 and 24:00 (HH:MM)',
    ]);
    expect(read(csv(row({ from: '12:60' }))).problems).toHaveLength(1);
  });

  it('refuses dates that do not exist', () => {
    expect(read(csv(row({ end: '2026-02-30' }))).problems).toHaveLength(1);
  });
});

describe('checkImport — problem rows (AC-31)', () => {
  it('empty_hours: a work row without its start or end time, saying which', () => {
    expect(
      check(csv(row({ from: '', to: '' }), row({ from: '' }), row({ to: '' }))).problems,
    ).toEqual([
      { row: 2, reason: 'empty_hours', message: 'Start time and End time are empty' },
      { row: 3, reason: 'empty_hours', message: 'Start time is empty' },
      { row: 4, reason: 'empty_hours', message: 'End time is empty' },
    ]);
  });

  it('a leave row needs no time: it books whole working days (AC-15)', () => {
    const result = check(
      csv(row({ project: 'Annual leave', type: 'leave', from: '', to: '', hours: '8' })),
    );
    expect(result.problems).toEqual([]);
    expect(result.plan.allocations[0]?.segment).toEqual(
      new Segment({
        startsOn: '2026-11-02',
        endsOn: '2026-11-27',
        startsAtMinute: null,
        endsAtMinute: null,
      }),
    );
  });

  it('end_before_start: an allocation ending before it starts', () => {
    expect(reasons(csv(row({ start: '2026-11-10', end: '2026-11-09' })))).toEqual([
      [2, 'end_before_start'],
    ]);
  });

  it('invalid_allocation: times breaking the interval rules of the form (AC-24), each reported', () => {
    expect(
      check(
        csv(
          row({ from: '09:10', to: '13:00' }),
          row({ from: '13:00', to: '09:00' }),
          row({ from: '09:00', to: '09:00' }),
          row({ from: '24:00', to: '23:50' }),
        ),
      ).problems,
    ).toEqual([
      {
        row: 2,
        reason: 'invalid_allocation',
        message: 'Start time 09:10 and end time 13:00: times go in 15-minute steps',
      },
      {
        row: 3,
        reason: 'invalid_allocation',
        message: 'Start time 13:00 and end time 09:00: the end must be after the start',
      },
      {
        row: 4,
        reason: 'invalid_allocation',
        message: 'Start time 09:00 and end time 09:00: the end must be after the start',
      },
      {
        row: 5,
        reason: 'invalid_allocation',
        message: 'Start time 24:00 and end time 23:50: times go in 15-minute steps',
      },
      {
        row: 5,
        reason: 'invalid_allocation',
        message: 'Start time 24:00 and end time 23:50: the end must be after the start',
      },
    ]);
  });

  it('a whole day 00:00–24:00 is a valid interval', () => {
    expect(reasons(csv(row({ from: '00:00', to: '24:00' })))).toEqual([]);
  });

  it('invalid_allocation: a work row giving the retired rate, even next to times (PRD §8)', () => {
    const result = check(
      csv(
        row({ hours: '20', per: 'week' }),
        row({ hours: '8', per: 'day', from: '', to: '' }),
        row({ per: 'week' }),
      ),
    );
    expect(RATE_ROW_MESSAGE).toBe(
      'Hours per day or week can no longer be imported: give the allocation a daily Start time and End time instead, e.g. 09:00 and 13:00',
    );
    expect(result.problems).toEqual(
      [2, 3, 4].map((r) => ({ row: r, reason: 'invalid_allocation', message: RATE_ROW_MESSAGE })),
    );
    expect(result.plan.allocations).toEqual([]);
  });

  it('invalid_allocation: a leave row with a time, as the leave form takes none', () => {
    expect(check(csv(row({ project: 'Annual leave', type: 'leave', to: '' }))).problems).toEqual([
      { row: 2, reason: 'invalid_allocation', message: LEAVE_TIME_MESSAGE },
    ]);
  });

  it('allows allocations that started in the past: the import brings in the current plan', () => {
    expect(reasons(csv(row({ start: '2025-03-03', end: '2025-03-28' })))).toEqual([]);
  });

  it('outside_employment_period: dates past the employment end (AC-13)', () => {
    const result = check(csv(row({ empEnd: '2026-11-15', end: '2026-11-27' })));
    expect(result.problems).toEqual([
      {
        row: 2,
        reason: 'outside_employment_period',
        message:
          '2026-11-02…2026-11-27 falls outside the employment period of «Ada Lovelace» (2025-01-06 to 2026-11-15)',
      },
    ]);
  });

  it('outside_employment_period: the employment period comes from any of the employee rows', () => {
    // Row 2 leaves the start empty; row 3 gives it, and row 2's dates fall before it.
    expect(
      reasons(
        csv(
          row({ empStart: '', start: '2026-01-05', end: '2026-01-09' }),
          row({ empStart: '2026-06-01', start: '2026-06-01', end: '2026-06-05' }),
        ),
      ),
    ).toEqual([[2, 'outside_employment_period']]);
  });

  it('invalid_allocation: running past the close date of an open project it reuses (AC-25)', () => {
    expect(
      reasons(csv(row({ project: 'atlas' })), {
        openProjects: [{ name: 'Atlas', type: 'client', closeDate: '2026-11-20' }],
      }),
    ).toEqual([
      [2, 'invalid_allocation'],
      [2, 'similar_name'],
    ]);
  });

  it('invalid_employee_record: an employee column contradicting an earlier row', () => {
    const result = check(csv(row({ contract: '40' }), row({ contract: '32' })));
    expect(result.problems).toEqual([
      {
        row: 3,
        reason: 'invalid_employee_record',
        message: 'Contract hours of «Ada Lovelace» differs from row 2',
      },
    ]);
  });

  it('invalid_allocation: one project given two types, or a type unlike the existing project', () => {
    expect(reasons(csv(row({ type: 'client' }), row({ type: 'internal' })))).toEqual([
      [3, 'invalid_allocation'],
    ]);
    expect(
      reasons(csv(row({ type: 'leave', from: '', to: '' })), {
        openProjects: [{ name: 'Atlas', type: 'client', closeDate: null }],
      }),
    ).toEqual([
      [2, 'empty_hours'],
      [2, 'invalid_allocation'],
    ]);
  });

  it('similar_name: employee spellings differing in initials, case or spaces', () => {
    const result = check(
      csv(
        row({ employee: 'Test User 1' }),
        row({ employee: 'T. User 1' }),
        row({ employee: 'test user 1' }),
        row({ employee: 'Test User 1' }),
      ),
    );
    expect(result.problems).toEqual([
      {
        row: 3,
        reason: 'similar_name',
        message: '«T. User 1» and «Test User 1» (row 2) look like the same person',
      },
      {
        row: 4,
        reason: 'similar_name',
        message: '«test user 1» and «Test User 1» (row 2) look like the same person',
      },
      {
        row: 4,
        reason: 'similar_name',
        message: '«test user 1» and «T. User 1» (row 3) look like the same person',
      },
    ]);
  });

  it('similar_name: project spellings, and names like existing records and projects', () => {
    expect(
      reasons(
        csv(
          row({ project: 'Atlas Web' }),
          row({ project: 'AtlasWeb' }),
          row({ employee: 'A. Byron', project: 'Orion' }),
        ),
        {
          employeeNames: ['Ada Byron'],
          openProjects: [{ name: 'orion', type: 'client', closeDate: null }],
        },
      ),
    ).toEqual([
      [3, 'similar_name'],
      [4, 'similar_name'],
      [4, 'similar_name'],
    ]);
  });

  it('similar_name: an employee who already has a record (the import only creates records)', () => {
    expect(check(csv(row({})), { employeeNames: ['Ada Lovelace'] }).problems).toEqual([
      {
        row: 2,
        reason: 'similar_name',
        message: '«Ada Lovelace» already has an employee record; the import only creates new ones',
      },
    ]);
  });

  it('reports every problem of every row, in row order, and no overbooking', () => {
    const result = check(
      csv(
        row({ from: '', to: '', start: '2026-11-10', end: '2026-11-09' }),
        row({ employee: 'B. Lovelace', from: '00:00', to: '24:00' }),
      ),
    );
    expect(result.problems.map((p) => [p.row, p.reason])).toEqual([
      [2, 'empty_hours'],
      [2, 'end_before_start'],
    ]);
    expect(result.overbookedWeeks).toEqual([]);
  });
});

describe('checkImport — a clean file (AC-30)', () => {
  const clean = csv(
    row({ employee: 'Ada Lovelace', project: 'Atlas', from: '09:00', to: '14:00' }),
    row({ employee: 'Ada Lovelace', project: 'Orion', type: '', from: '14:00', to: '18:00' }),
    row({ employee: 'Grace Hopper', contract: '', project: 'Atlas', from: '09:00', to: '13:00' }),
    row({ employee: 'Alan Turing', project: 'Annual leave', type: 'leave', from: '', to: '' }),
  );

  it('plans one record per employee, one project per name and one allocation per row', () => {
    const { problems, plan } = check(clean, {
      openProjects: [{ name: 'Orion', type: 'internal', closeDate: null }],
    });
    expect(problems).toEqual([]);
    expect(plan.resources.map((r) => [r.fullName, r.contractMinutes, r.firstRow])).toEqual([
      ['Ada Lovelace', 2400, 2],
      ['Grace Hopper', null, 4],
      ['Alan Turing', 2400, 5],
    ]);
    expect(plan.projects.map((p) => [p.name, p.type, p.created])).toEqual([
      ['Atlas', 'client', true],
      ['Orion', 'internal', false],
      ['Annual leave', 'leave', true],
    ]);
    expect(
      plan.allocations.map((a) => [
        a.row,
        a.employee,
        a.projectKey,
        a.segment.startsAtMinute,
        a.segment.endsAtMinute,
      ]),
    ).toEqual([
      [2, 'Ada Lovelace', 'atlas', 540, 840],
      [3, 'Ada Lovelace', 'orion', 840, 1080],
      [4, 'Grace Hopper', 'atlas', 540, 780],
      [5, 'Alan Turing', 'annual leave', null, null],
    ]);
  });

  it('lists the overbooked resource-weeks by name and week, in exact minutes', () => {
    // Ada: 5 h + 4 h a day = 45 h a week on a 40 h contract → 5 h over in each of the 4 weeks.
    const { overbookedWeeks } = check(clean);
    expect(overbookedWeeks).toEqual(
      ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'].map((weekStart) => ({
        fullName: 'Ada Lovelace',
        weekStart,
        overMinutes: 5 * 60,
      })),
    );
  });

  it('counts public holidays against capacity', () => {
    const { overbookedWeeks } = check(
      csv(row({ from: '08:00', to: '18:00', start: '2026-11-02', end: '2026-11-06' })),
      {
        holidays: new Set(['2026-11-04']),
      },
    );
    // Capacity 32 h that week; 10 h on each working day, none on the holiday → 40 h, 8 h over.
    expect(overbookedWeeks).toEqual([
      { fullName: 'Ada Lovelace', weekStart: '2026-11-02', overMinutes: 8 * 60 },
    ]);
  });

  it('the first explicit project type wins over earlier empty ones', () => {
    const { problems, plan } = check(
      csv(row({ type: '' }), row({ type: 'internal', start: '2026-12-01', end: '2026-12-04' })),
    );
    expect(problems).toEqual([]);
    expect(plan.projects.map((p) => p.type)).toEqual(['internal']);
  });
});

describe('importWindow', () => {
  it('spans the rows from the Monday of the first date to the Sunday of the last', () => {
    expect(
      importWindow(read(csv(row({ start: '2026-11-04', end: '2026-11-05' }), row({}))).rows),
    ).toEqual(Option.some({ from: '2026-11-02', to: '2026-11-29' }));
  });
});
