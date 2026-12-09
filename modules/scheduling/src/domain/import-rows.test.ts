import { Either, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { ImportFileInvalid } from './errors';
import {
  checkImport,
  type ImportReference,
  INTERVAL_ROW_MESSAGE,
  importWindow,
  LEAVE_TIME_MESSAGE,
  MAX_IMPORT_ROWS,
  RANGE_ROW_MESSAGE,
  RATE_ROW_MESSAGE,
  readImportFile,
} from './import-rows';

/**
 * schedule-effort-allocations rows (AC-22): a start date, a start time, an estimate in hours and an
 * optional title; End only on leave rows; End time, Hours and Per retired.
 */
const HEADER =
  'Employee,Team,Contract hours,Working days,Employment start,Employment end,Project,Project type,Start,Start time,Estimate,Title,End,End time,Hours,Per';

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
  at?: string;
  estimate?: string;
  title?: string;
  end?: string;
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
    cells.at ?? '09:00',
    cells.estimate ?? '20',
    cells.title ?? '',
    cells.end ?? '',
    cells.to ?? '',
    cells.hours ?? '',
    cells.per ?? '',
  ].join(',');

/** A leave row: whole days, no time, estimate or title. */
const leave = (cells: Parameters<typeof row>[0] = {}) =>
  row({
    project: 'Annual leave',
    type: 'leave',
    at: '',
    estimate: '',
    end: '2026-11-06',
    ...cells,
  });

const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

const REFERENCE: ImportReference = {
  today: '2026-10-28',
  employeeNames: [],
  openProjects: [],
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
          message: 'The header row lacks the columns «Project», «Start»',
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
      ' TITLE ,  project,notes,employee,ESTIMATE,start,Start Time\nLogin page,Atlas,whatever,Ada Lovelace,"7,5",2026-11-02,09:15',
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      row: 2,
      employee: 'Ada Lovelace',
      project: 'Atlas',
      startsOn: '2026-11-02',
      startsAtMinute: 555,
      estimateMinutes: 450,
      title: 'Login page',
      endsOn: null,
      givesEndDate: false,
      givesEndTime: false,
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

  it('reads start times as H:MM or HH:MM up to 24:00, with spreadsheet seconds allowed', () => {
    const parsed = read(csv(row({ at: '7:45' }), row({ at: '13:15:00' })));
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows.map((r) => r.startsAtMinute)).toEqual([465, 795]);
  });

  it('tells empty cells, a date range, an end time and a rate apart from unreadable ones', () => {
    const parsed = read(
      csv(row({ at: '', estimate: '', end: '2026-11-27', to: '13:00', hours: '8', per: 'day' })),
    );
    expect(parsed.problems).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      startsAtMinute: null,
      estimateMinutes: null,
      startTimeEmpty: true,
      estimateEmpty: true,
      givesEndDate: true,
      givesEndTime: true,
      givesRate: true,
    });
  });

  it('reports unreadable cells with the column and value', () => {
    const parsed = read(
      csv(
        row({
          start: '02/11/2026',
          days: 'Funday',
          type: 'gig',
          at: '9.30',
          estimate: 'lots',
        }),
      ),
    );
    expect(parsed.problems.map((p) => p.message)).toEqual([
      'Working days «Funday» are not weekdays such as «Mon-Fri»',
      'Project type «gig» is not one of client, internal, bench, training, leave',
      'Start «02/11/2026» is not a date between 2000 and 2099 (YYYY-MM-DD)',
      'Start time «9.30» is not a time of day between 00:00 and 24:00 (HH:MM)',
      'Estimate «lots» is not a number of hours',
    ]);
    expect(read(csv(row({ at: '12:60' }))).problems).toHaveLength(1);
  });

  it('refuses dates that do not exist', () => {
    expect(read(csv(leave({ end: '2026-02-30' }))).problems).toHaveLength(1);
  });
});

describe('checkImport — problem rows (AC-31, AC-22)', () => {
  it('empty_hours: a work row without its start time or estimate, saying which', () => {
    expect(
      check(csv(row({ at: '', estimate: '' }), row({ at: '' }), row({ estimate: '' }))).problems,
    ).toEqual([
      { row: 2, reason: 'empty_hours', message: 'Start time and Estimate are empty' },
      { row: 3, reason: 'empty_hours', message: 'Start time is empty' },
      { row: 4, reason: 'empty_hours', message: 'Estimate is empty' },
    ]);
  });

  it('invalid_allocation: a work row with a date range is refused with an explanation (AC-22)', () => {
    const result = check(csv(row({ end: '2026-11-27' })));
    expect(RANGE_ROW_MESSAGE).toBe(
      'A date range can no longer be imported for work: give the Start date, a Start time and an Estimate in hours, and leave End empty; the end is laid out over the working hours',
    );
    expect(result.problems).toEqual([
      { row: 2, reason: 'invalid_allocation', message: RANGE_ROW_MESSAGE },
    ]);
    expect(result.plan.allocations).toEqual([]);
  });

  it('invalid_allocation: a work row with a daily interval is refused with an explanation (AC-22)', () => {
    const result = check(csv(row({ to: '13:00' }), row({ estimate: '', to: '17:00' })));
    expect(INTERVAL_ROW_MESSAGE).toBe(
      'A daily End time can no longer be imported: give a Start time and an Estimate in hours; the end is laid out over the working hours',
    );
    expect(result.problems).toEqual([
      { row: 2, reason: 'invalid_allocation', message: INTERVAL_ROW_MESSAGE },
      { row: 3, reason: 'empty_hours', message: 'Estimate is empty' },
      { row: 3, reason: 'invalid_allocation', message: INTERVAL_ROW_MESSAGE },
    ]);
    expect(result.plan.allocations).toEqual([]);
  });

  it('invalid_allocation: an old-format row (range + interval) gets both explanations', () => {
    expect(
      check(csv(row({ estimate: '', end: '2026-11-27', to: '13:00' }))).problems.map(
        (p) => p.message,
      ),
    ).toEqual(['Estimate is empty', INTERVAL_ROW_MESSAGE, RANGE_ROW_MESSAGE]);
  });

  it('invalid_allocation: a work row giving the retired rate (PRD §8)', () => {
    const result = check(csv(row({ hours: '20', per: 'week' }), row({ per: 'week' })));
    expect(result.problems).toEqual(
      [2, 3].map((r) => ({ row: r, reason: 'invalid_allocation', message: RATE_ROW_MESSAGE })),
    );
    expect(result.plan.allocations).toEqual([]);
  });

  it('a leave row takes Start and End dates only: whole working days (D-11)', () => {
    const result = check(csv(leave({ hours: '8' })));
    expect(result.problems).toEqual([]);
    expect(result.plan.allocations).toEqual([
      {
        kind: 'leave',
        row: 2,
        employee: 'Ada Lovelace',
        projectKey: 'annual leave',
        startsOn: '2026-11-02',
        endsOn: '2026-11-06',
      },
    ]);
  });

  it('invalid_allocation: a leave row with a time, an estimate or a title, or without an End', () => {
    expect(
      check(
        csv(
          leave({ at: '09:00' }),
          leave({ estimate: '8' }),
          leave({ title: 'Holiday' }),
          leave({ to: '13:00' }),
          leave({ end: '' }),
        ),
      ).problems,
    ).toEqual([
      { row: 2, reason: 'invalid_allocation', message: LEAVE_TIME_MESSAGE },
      { row: 3, reason: 'invalid_allocation', message: LEAVE_TIME_MESSAGE },
      { row: 4, reason: 'invalid_allocation', message: LEAVE_TIME_MESSAGE },
      { row: 5, reason: 'invalid_allocation', message: LEAVE_TIME_MESSAGE },
      { row: 6, reason: 'invalid_allocation', message: 'End is empty' },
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
      reasons(csv(leave({ project: 'Atlas' })), {
        openProjects: [{ name: 'Atlas', type: 'client', closeDate: null }],
      }),
    ).toEqual([
      [2, 'empty_hours'],
      [2, 'invalid_allocation'],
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
});

describe('checkImport — a clean file (AC-30)', () => {
  const clean = csv(
    row({ employee: 'Ada Lovelace', project: 'Atlas', at: '10:00', estimate: '20' }),
    row({
      employee: 'Ada Lovelace',
      project: 'Orion',
      type: '',
      start: '2026-11-04',
      at: '14:00',
      estimate: '4',
      title: 'Login page',
    }),
    row({ employee: 'Grace Hopper', contract: '', project: 'Atlas', estimate: '7.5' }),
    leave({ employee: 'Alan Turing', start: '2026-12-21', end: '2026-12-24' }),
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
    expect(plan.allocations).toEqual([
      {
        kind: 'work',
        row: 2,
        employee: 'Ada Lovelace',
        projectKey: 'atlas',
        startsOn: '2026-11-02',
        startsAtMinute: 600,
        estimateMinutes: 1200,
        title: null,
      },
      {
        kind: 'work',
        row: 3,
        employee: 'Ada Lovelace',
        projectKey: 'orion',
        startsOn: '2026-11-04',
        startsAtMinute: 840,
        estimateMinutes: 240,
        title: 'Login page',
      },
      {
        kind: 'work',
        row: 4,
        employee: 'Grace Hopper',
        projectKey: 'atlas',
        startsOn: '2026-11-02',
        startsAtMinute: 540,
        estimateMinutes: 450,
        title: null,
      },
      {
        kind: 'leave',
        row: 5,
        employee: 'Alan Turing',
        projectKey: 'annual leave',
        startsOn: '2026-12-21',
        endsOn: '2026-12-24',
      },
    ]);
  });

  it('the first explicit project type wins over earlier empty ones', () => {
    const { problems, plan } = check(
      csv(row({ type: '' }), row({ type: 'internal', start: '2026-12-01' })),
    );
    expect(problems).toEqual([]);
    expect(plan.projects.map((p) => p.type)).toEqual(['internal']);
  });
});

describe('importWindow', () => {
  it('spans the rows from the Monday of the first date to the Sunday of the last', () => {
    expect(
      importWindow(read(csv(row({ start: '2026-11-04' }), leave({ end: '2026-11-25' }))).rows),
    ).toEqual(Option.some({ from: '2026-11-02', to: '2026-11-29' }));
  });
});
