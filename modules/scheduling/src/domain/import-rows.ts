import { Either, Option } from 'effect';
import type { IsoDate } from './allocation';
import { addDays, isoWeekStart } from './capacity';
import { parseCsv } from './csv';
import { ImportFileInvalid, type ImportProblemReason, type ImportProblemRow } from './errors';
import { looksLikeSameName, spelling } from './similar-name';

/**
 * Reading and checking the planning spreadsheet (flow 13, AC-30, AC-31; schedule-effort-allocations
 * AC-22).
 *
 * ASSUMED FORMAT — the PM's sample is still owed (PRD §8, sync report D-6). Until it arrives the
 * import reads a CSV export with a header row and **one row per allocation**; the employee's and
 * the project's details repeat on each of their rows. Header names are matched ignoring case and
 * extra spaces, columns may come in any order, and unknown columns are ignored. When the real
 * format is known, only `COLUMNS` and the cell readers below should need to change.
 *
 * | Column           | Required | Cell                                                            |
 * |------------------|----------|-----------------------------------------------------------------|
 * | Employee         | yes      | full name                                                       |
 * | Team             |          | team name                                                       |
 * | Contract hours   |          | hours per week, e.g. `40` or `37.5`; empty = incomplete (AC-06) |
 * | Working days     |          | e.g. `Mon-Fri`, `Mon, Tue, Thu`, `1-5`; empty = Monday–Friday   |
 * | Employment start |          | `YYYY-MM-DD`; empty = incomplete record (AC-06)                 |
 * | Employment end   |          | `YYYY-MM-DD`                                                    |
 * | Project          | yes      | project name                                                    |
 * | Project type     |          | client, internal, bench, training or leave; empty = client      |
 * | Start            | yes      | `YYYY-MM-DD`: the start date                                    |
 * | Start time       | ¹        | `HH:MM` in 15-minute steps, e.g. `10:00`                        |
 * | Estimate         | ¹        | hours, in 15-minute steps, e.g. `20` or `7.5`                   |
 * | Title            |          | up to 200 characters                                            |
 * | End              | ²        | `YYYY-MM-DD`: the last day of leave                             |
 * | End time, Hours, Per | ³    | retired: must stay empty                                        |
 *
 * ¹ Required on work rows (BRIEF «Import», AC-22): the allocation starts at that date and time and
 *   its estimate is laid out over the person's working time, in file order through their queue
 *   (`import-queue.ts`, ADR-0001). Leave rows (a project of type leave) must leave them empty.
 * ² Required on leave rows, which take whole working days (D-11). A work row with an End is a date
 *   range and is refused with an explanation: its end is computed.
 * ³ A work row with an End time (the retired daily interval, schedule-daily-view ADR-0002) or with
 *   an `Hours` or `Per` value (the retired rate) is refused with an explanation. Leave rows never
 *   read `Hours` or `Per`, as before.
 *
 * Within one employee's rows (same spelling) the first non-empty value of each employee column
 * wins; a different non-empty value on a later row is a problem. The same holds for a project's type.
 */

// ─── Columns ─────────────────────────────────────────────────────────────────────────────────

const COLUMNS = {
  employee: { header: 'Employee', aliases: ['employee', 'full name', 'name'], required: true },
  team: { header: 'Team', aliases: ['team'], required: false },
  contractHours: { header: 'Contract hours', aliases: ['contract hours'], required: false },
  workingDays: { header: 'Working days', aliases: ['working days'], required: false },
  employmentStart: { header: 'Employment start', aliases: ['employment start'], required: false },
  employmentEnd: { header: 'Employment end', aliases: ['employment end'], required: false },
  project: { header: 'Project', aliases: ['project'], required: true },
  projectType: { header: 'Project type', aliases: ['project type', 'type'], required: false },
  startsOn: { header: 'Start', aliases: ['start', 'start date', 'from'], required: true },
  startTime: { header: 'Start time', aliases: ['start time', 'time from'], required: false },
  estimate: {
    header: 'Estimate',
    aliases: ['estimate', 'estimate hours', 'estimate (hours)', 'estimate (h)'],
    required: false,
  },
  title: { header: 'Title', aliases: ['title'], required: false },
  endsOn: { header: 'End', aliases: ['end', 'end date', 'to'], required: false },
  endTime: { header: 'End time', aliases: ['end time', 'time to'], required: false },
  hours: { header: 'Hours', aliases: ['hours'], required: false },
  per: { header: 'Per', aliases: ['per', 'period'], required: false },
} as const;

type Column = keyof typeof COLUMNS;

/** A preview of up to 2,000 rows must stay under 10 s (QS-8); far larger files are refused. */
export const MAX_IMPORT_ROWS = 5000;

/** Dates outside this range are typos, and would make the weekly figures needlessly long. */
const EARLIEST_DATE = '2000-01-01';
const LATEST_DATE = '2099-12-31';

/** The project types of the `projects` module (repeated: the domain cannot import it). */
export const IMPORT_PROJECT_TYPES = ['client', 'internal', 'bench', 'training', 'leave'] as const;
export type ImportProjectType = (typeof IMPORT_PROJECT_TYPES)[number];

const MINUTES_PER_DAY = 1440;

const normaliseHeader = (header: string): string =>
  header.trim().toLowerCase().replace(/\s+/g, ' ');

// ─── Cell readers ────────────────────────────────────────────────────────────────────────────

type Cell<A> = Either.Either<A, string>;

/** A real calendar date `YYYY-MM-DD` in the sensible range; the message names the column. */
const readDate = (cell: string, header: string): Cell<IsoDate> => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cell);
  if (match !== null) {
    const [, y, m, d] = match.map(Number) as [number, number, number, number];
    const date = new Date(Date.UTC(y, m - 1, d));
    const real =
      date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
    if (real && cell >= EARLIEST_DATE && cell <= LATEST_DATE) return Either.right(cell);
  }
  return Either.left(`${header} «${cell}» is not a date between 2000 and 2099 (YYYY-MM-DD)`);
};

/** Hours (`7.5` or `7,5`) as whole minutes when they are; fractions of a minute stay fractional. */
const readHoursAsMinutes = (cell: string, header: string): Cell<number> => {
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(cell)) {
    return Either.left(`${header} «${cell}» is not a number of hours`);
  }
  const minutes = Number(cell.replace(',', '.')) * 60;
  // `7.1 * 60` is 425.99999999999994: snap float noise, keep a real fraction of a minute.
  const snapped = Math.round(minutes * 1e6) / 1e6;
  return Either.right(snapped);
};

const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

const weekdayOf = (token: string): number | null => {
  if (/^[1-7]$/.test(token)) return Number(token);
  const index = WEEKDAYS.indexOf(token.slice(0, 3).toLowerCase() as (typeof WEEKDAYS)[number]);
  return token.length >= 2 && index >= 0 ? index + 1 : null;
};

/** `Mon-Fri`, `Mon, Wed`, `1-5`: ISO weekdays 1–7, sorted, without repeats. */
const readWorkingDays = (cell: string, header: string): Cell<ReadonlyArray<number>> => {
  const days = new Set<number>();
  for (const part of cell.split(/[,;/\s]+/).filter((p) => p !== '')) {
    const [from, to, ...rest] = part.split(/[-–]/);
    const first = from === undefined ? null : weekdayOf(from);
    const last = to === undefined ? first : weekdayOf(to);
    if (first === null || last === null || rest.length > 0 || last < first) {
      return Either.left(`${header} «${cell}» are not weekdays such as «Mon-Fri»`);
    }
    for (let day = first; day <= last; day++) days.add(day);
  }
  return Either.right([...days].sort((a, b) => a - b));
};

const readProjectType = (cell: string, header: string): Cell<ImportProjectType> => {
  const type = cell.toLowerCase();
  return (IMPORT_PROJECT_TYPES as ReadonlyArray<string>).includes(type)
    ? Either.right(type as ImportProjectType)
    : Either.left(`${header} «${cell}» is not one of ${IMPORT_PROJECT_TYPES.join(', ')}`);
};

/**
 * A time of day `H:MM` or `HH:MM` (seconds `:00` allowed, as spreadsheets export them) as minutes
 * from midnight, 00:00–24:00. The 15-minute step and a start before 24:00 are the aggregate's start
 * rules, checked when the row is laid out (`import-queue.ts`).
 */
const readTime = (cell: string, header: string): Cell<number> => {
  const match = /^(\d{1,2}):(\d{2})(?::00)?$/.exec(cell);
  if (match !== null) {
    const minutes = Number(match[1]) * 60 + Number(match[2]);
    if (Number(match[2]) < 60 && minutes <= MINUTES_PER_DAY) return Either.right(minutes);
  }
  return Either.left(`${header} «${cell}» is not a time of day between 00:00 and 24:00 (HH:MM)`);
};

/** Minutes from midnight as `HH:MM`. */
export const clock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// ─── Reading the file ────────────────────────────────────────────────────────────────────────

/** An employee's columns on one row; `undefined` = empty cell, absent on unreadable cells too. */
export interface EmployeeCells {
  readonly team?: string;
  readonly contractMinutes?: number;
  readonly workingDays?: ReadonlyArray<number>;
  readonly employmentStart?: IsoDate;
  readonly employmentEnd?: IsoDate;
}

/**
 * One spreadsheet row, read. Every cell is kept as text until read; a cell that cannot be read is
 * reported as a problem and left `null` here, so the later checks skip it.
 */
export interface ImportRow {
  readonly row: number;
  /** The full name as spelled (surrounding spaces dropped). */
  readonly employee: string;
  readonly employeeCells: EmployeeCells;
  /** The project name as spelled (surrounding spaces dropped). */
  readonly project: string;
  readonly projectType: ImportProjectType | null;
  readonly startsOn: IsoDate | null;
  /** The last day of a leave row; on a work row its presence is enough to refuse it. */
  readonly endsOn: IsoDate | null;
  /** Minutes from midnight; `null` when the cell is empty or unreadable. */
  readonly startsAtMinute: number | null;
  /** The estimate in minutes, possibly fractional; `null` when empty or unreadable. */
  readonly estimateMinutes: number | null;
  /** `null` when the cell is empty. */
  readonly title: string | null;
  /** The cells were empty (AC-31 `empty_hours` on a work row), as opposed to unreadable. */
  readonly startTimeEmpty: boolean;
  readonly estimateEmpty: boolean;
  /** The End cell is filled: a date range, refused on work rows (AC-22). */
  readonly givesEndDate: boolean;
  /** The End time cell is filled: the retired daily interval, refused (AC-22). */
  readonly givesEndTime: boolean;
  /** The row gives the retired rate (an `Hours` or `Per` value): refused on work rows (PRD §8). */
  readonly givesRate: boolean;
}

export interface ReadImport {
  readonly rows: ReadonlyArray<ImportRow>;
  /** Cells that could not be read, and rows missing an employee or project name. */
  readonly problems: ReadonlyArray<ImportProblemRow>;
}

const problem = (row: number, reason: ImportProblemReason, message: string): ImportProblemRow => ({
  row,
  reason,
  message,
});

/**
 * Reads the CSV text into rows (see the format at the top). Fails `ImportFileInvalid` when there
 * is nothing row-level to report: a quote left open, a required column missing, no rows, or more
 * than `MAX_IMPORT_ROWS`. Fully empty rows are skipped but keep their row numbers.
 */
export const readImportFile = (text: string): Either.Either<ReadImport, ImportFileInvalid> =>
  Either.gen(function* () {
    const records = yield* Either.mapLeft(
      parseCsv(text),
      ({ row }) =>
        new ImportFileInvalid({ message: `Row ${row} opens a quoted cell that is never closed` }),
    );
    const [header, ...body] = records;
    if (header === undefined) {
      return yield* Either.left(new ImportFileInvalid({ message: 'The file is empty' }));
    }

    const index = new Map<Column, number>();
    header.cells.forEach((cell, position) => {
      const name = normaliseHeader(cell);
      for (const [column, spec] of Object.entries(COLUMNS) as Array<
        [Column, (typeof COLUMNS)[Column]]
      >) {
        if (!index.has(column) && (spec.aliases as ReadonlyArray<string>).includes(name)) {
          index.set(column, position);
          return;
        }
      }
    });
    const missing = (Object.entries(COLUMNS) as Array<[Column, (typeof COLUMNS)[Column]]>)
      .filter(([column, spec]) => spec.required && !index.has(column))
      .map(([, spec]) => `«${spec.header}»`);
    if (missing.length > 0) {
      return yield* Either.left(
        new ImportFileInvalid({
          message: `The header row lacks the columns ${missing.join(', ')}`,
        }),
      );
    }

    const filled = body.filter((record) => record.cells.some((cell) => cell.trim() !== ''));
    if (filled.length === 0) {
      return yield* Either.left(
        new ImportFileInvalid({ message: 'The file has no rows to import' }),
      );
    }
    if (filled.length > MAX_IMPORT_ROWS) {
      return yield* Either.left(
        new ImportFileInvalid({
          message: `The file has ${filled.length} rows; at most ${MAX_IMPORT_ROWS} can be imported`,
        }),
      );
    }

    const rows: ImportRow[] = [];
    const problems: ImportProblemRow[] = [];
    for (const { row, cells } of filled) {
      const cell = (column: Column): string => {
        const position = index.get(column);
        return position === undefined ? '' : (cells[position] ?? '').trim();
      };
      /** Reads a non-empty cell; an unreadable one becomes a problem with `reason`. */
      const read = <A>(
        column: Column,
        reader: (cell: string, header: string) => Cell<A>,
        reason: ImportProblemReason,
      ): A | undefined => {
        const raw = cell(column);
        if (raw === '') return undefined;
        const result = reader(raw, COLUMNS[column].header);
        if (Either.isLeft(result)) {
          problems.push(problem(row, reason, result.left));
          return undefined;
        }
        return result.right;
      };

      const employee = spelling(cell('employee'));
      const project = spelling(cell('project'));
      if (employee === '')
        problems.push(problem(row, 'invalid_employee_record', 'Employee is empty'));
      if (project === '') problems.push(problem(row, 'invalid_allocation', 'Project is empty'));

      const employeeCells: {
        -readonly [K in keyof EmployeeCells]: EmployeeCells[K];
      } = {};
      const team = spelling(cell('team'));
      if (team !== '') employeeCells.team = team;
      const contractMinutes = read('contractHours', readHoursAsMinutes, 'invalid_employee_record');
      if (contractMinutes !== undefined) employeeCells.contractMinutes = contractMinutes;
      const workingDays = read('workingDays', readWorkingDays, 'invalid_employee_record');
      if (workingDays !== undefined) employeeCells.workingDays = workingDays;
      const employmentStart = read('employmentStart', readDate, 'invalid_employee_record');
      if (employmentStart !== undefined) employeeCells.employmentStart = employmentStart;
      const employmentEnd = read('employmentEnd', readDate, 'invalid_employee_record');
      if (employmentEnd !== undefined) employeeCells.employmentEnd = employmentEnd;

      const projectType = read('projectType', readProjectType, 'invalid_allocation') ?? null;
      const startsOn = read('startsOn', readDate, 'invalid_allocation') ?? null;
      const endsOn = read('endsOn', readDate, 'invalid_allocation') ?? null;
      if (cell('startsOn') === '')
        problems.push(problem(row, 'invalid_allocation', 'Start is empty'));
      const startsAtMinute = read('startTime', readTime, 'invalid_allocation') ?? null;
      const estimateMinutes = read('estimate', readHoursAsMinutes, 'invalid_allocation') ?? null;
      const title = cell('title');

      if (employee === '' || project === '') continue;
      rows.push({
        row,
        employee,
        employeeCells,
        project,
        projectType,
        startsOn,
        endsOn,
        startsAtMinute,
        estimateMinutes,
        title: title === '' ? null : title,
        startTimeEmpty: cell('startTime') === '',
        estimateEmpty: cell('estimate') === '',
        givesEndDate: cell('endsOn') !== '',
        givesEndTime: cell('endTime') !== '',
        givesRate: cell('hours') !== '' || cell('per') !== '',
      });
    }
    return { rows, problems };
  });

// ─── Checking the rows ───────────────────────────────────────────────────────────────────────

/** An existing project the import may reuse: one open today, matched by name key (AC-24). */
export interface OpenProject {
  readonly name: string;
  readonly type: ImportProjectType;
  readonly closeDate: IsoDate | null;
}

/** What the rows are checked against, read by the application from `org`, `projects` and `Today`. */
export interface ImportReference {
  readonly today: IsoDate;
  /** Full names of every existing employee record. */
  readonly employeeNames: ReadonlyArray<string>;
  /** Projects open today. */
  readonly openProjects: ReadonlyArray<OpenProject>;
}

/** An employee record the import creates; terms not yet checked against AC-20 (org's rules). */
export interface ImportResource {
  readonly fullName: string;
  /** The first row naming this spelling: where its record-level problems are reported. */
  readonly firstRow: number;
  readonly teamName: string | null;
  readonly contractMinutes: number | null;
  /** `null` = left out, Monday–Friday (AC-06). */
  readonly workingDays: ReadonlyArray<number> | null;
  readonly employmentStart: IsoDate | null;
  readonly employmentEnd: IsoDate | null;
}

/** A project the import names: created, or an open one reused as it is (AC-24). */
export interface ImportProject {
  readonly name: string;
  readonly type: ImportProjectType;
  readonly created: boolean;
  /** The first row naming it: where a problem with the project itself is reported. */
  readonly firstRow: number;
  readonly closeDate: IsoDate | null;
}

/**
 * A work allocation the import creates, from one row (AC-22): a start and an estimate, laid out
 * later through the person's queue (`import-queue.ts`). Not yet checked against the aggregate's
 * rules (15-minute steps, employment period, close date, title).
 */
export interface ImportWorkRow {
  readonly kind: 'work';
  readonly row: number;
  /** The `ImportResource.fullName` it books. */
  readonly employee: string;
  /** The key of the `ImportProject` it books against (see `projectKey`). */
  readonly projectKey: string;
  readonly startsOn: IsoDate;
  readonly startsAtMinute: number;
  /** Possibly fractional until the aggregate refuses it. */
  readonly estimateMinutes: number;
  readonly title: string | null;
}

/** Leave the import books, from one row: whole working days (D-11), not yet checked. */
export interface ImportLeaveRow {
  readonly kind: 'leave';
  readonly row: number;
  readonly employee: string;
  readonly projectKey: string;
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
}

/** One row's allocation, in the shape its cells gave. */
export type ImportAllocation = ImportWorkRow | ImportLeaveRow;

/** A resource-week the import would overbook (contract `ImportResourceWeekOver`). */
export interface ImportWeekOver {
  readonly fullName: string;
  readonly weekStart: IsoDate;
  /** Exact, possibly fractional (ADR-0009). */
  readonly overMinutes: number;
}

/** What the import would create, once every row is clean. */
export interface ImportPlan {
  /** In order of first mention. */
  readonly resources: ReadonlyArray<ImportResource>;
  /** One per project name key, in order of first mention. */
  readonly projects: ReadonlyArray<ImportProject>;
  /** One per row whose cells are complete, in row order. */
  readonly allocations: ReadonlyArray<ImportAllocation>;
}

export interface ImportCheck {
  /**
   * Every problem the cells show, in row order. The rows' rules against the person's queue come
   * after (`queueImport`); the import may go ahead only when both find nothing.
   */
  readonly problems: ReadonlyArray<ImportProblemRow>;
  readonly plan: ImportPlan;
}

/** What project names are matched on: `lower(trim(name))`, as in `projects` (AC-24). */
export const projectKey = (name: string): string => name.trim().toLowerCase();

const EMPLOYEE_FIELDS: ReadonlyArray<{
  readonly field: keyof EmployeeCells;
  readonly label: string;
}> = [
  { field: 'team', label: 'Team' },
  { field: 'contractMinutes', label: 'Contract hours' },
  { field: 'workingDays', label: 'Working days' },
  { field: 'employmentStart', label: 'Employment start' },
  { field: 'employmentEnd', label: 'Employment end' },
];

const sameValue = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((value, i) => value === b[i])
    : a === b;

/** One record per employee spelling; a later row contradicting an earlier one is a problem. */
const collectResources = (rows: ReadonlyArray<ImportRow>, problems: ImportProblemRow[]) => {
  const resources = new Map<
    string,
    { firstRow: number; cells: EmployeeCells; from: Map<string, number> }
  >();
  for (const row of rows) {
    const known = resources.get(row.employee);
    if (known === undefined) {
      const from = new Map<string, number>();
      for (const { field } of EMPLOYEE_FIELDS) {
        if (row.employeeCells[field] !== undefined) from.set(field, row.row);
      }
      resources.set(row.employee, { firstRow: row.row, cells: { ...row.employeeCells }, from });
      continue;
    }
    for (const { field, label } of EMPLOYEE_FIELDS) {
      const value = row.employeeCells[field];
      if (value === undefined) continue;
      const current = known.cells[field];
      if (current === undefined) {
        known.cells = { ...known.cells, [field]: value };
        known.from.set(field, row.row);
      } else if (!sameValue(current, value)) {
        problems.push(
          problem(
            row.row,
            'invalid_employee_record',
            `${label} of «${row.employee}» differs from row ${known.from.get(field)}`,
          ),
        );
      }
    }
  }
  return [...resources].map(
    ([fullName, { firstRow, cells }]): ImportResource => ({
      fullName,
      firstRow,
      teamName: cells.team ?? null,
      contractMinutes: cells.contractMinutes ?? null,
      workingDays: cells.workingDays ?? null,
      employmentStart: cells.employmentStart ?? null,
      employmentEnd: cells.employmentEnd ?? null,
    }),
  );
};

/**
 * One project per name key: an open project with that key is reused as it is (AC-24), otherwise one
 * is created with the first type given (client when none). A type contradicting the earlier one, or
 * the reused project's, is a problem: leave and work must never be mixed up (AC-15).
 */
const collectProjects = (
  rows: ReadonlyArray<ImportRow>,
  openProjects: ReadonlyArray<OpenProject>,
  problems: ImportProblemRow[],
) => {
  const open = new Map(openProjects.map((p) => [projectKey(p.name), p]));
  const projects = new Map<string, ImportProject & { typeRow: number | null }>();
  for (const row of rows) {
    const key = projectKey(row.project);
    const known = projects.get(key);
    if (known === undefined) {
      const existing = open.get(key);
      projects.set(
        key,
        existing !== undefined
          ? {
              name: existing.name,
              type: existing.type,
              created: false,
              firstRow: row.row,
              closeDate: existing.closeDate,
              typeRow: null,
            }
          : {
              name: row.project,
              type: row.projectType ?? 'client',
              created: true,
              firstRow: row.row,
              closeDate: null,
              typeRow: row.projectType === null ? null : row.row,
            },
      );
      if (existing !== undefined && row.projectType !== null && row.projectType !== existing.type) {
        problems.push(
          problem(
            row.row,
            'invalid_allocation',
            `«${existing.name}» already exists with project type ${existing.type}, not ${row.projectType}`,
          ),
        );
      }
      continue;
    }
    if (row.projectType === null || row.projectType === known.type) {
      if (known.created && known.typeRow === null && row.projectType !== null)
        known.typeRow = row.row;
      continue;
    }
    if (known.created && known.typeRow === null) {
      // Earlier rows left the type empty (client by default); the first explicit type wins.
      projects.set(key, { ...known, type: row.projectType, typeRow: row.row });
      continue;
    }
    problems.push(
      problem(
        row.row,
        'invalid_allocation',
        known.created
          ? `Project type of «${row.project}» differs from row ${known.typeRow}`
          : `«${known.name}» already exists with project type ${known.type}, not ${row.projectType}`,
      ),
    );
  }
  return projects;
};

/** PRD §8: the retired rate is refused with what to give instead. */
export const RATE_ROW_MESSAGE =
  'Hours per day or week can no longer be imported: give the allocation a Start time and an Estimate in hours instead, e.g. 09:00 and 20';

/** AC-22: a daily interval is refused with what to give instead. */
export const INTERVAL_ROW_MESSAGE =
  'A daily End time can no longer be imported: give a Start time and an Estimate in hours; the end is laid out over the working hours';

/** AC-22: a date range on work is refused with what to give instead. */
export const RANGE_ROW_MESSAGE =
  'A date range can no longer be imported for work: give the Start date, a Start time and an Estimate in hours, and leave End empty; the end is laid out over the working hours';

/** Leave books whole working days (D-11, AC-15): a time, estimate or title on a leave row is refused. */
export const LEAVE_TIME_MESSAGE =
  'Leave takes whole working days: give Start and End dates and leave Start time, End time, Estimate and Title empty';

/** `empty_hours`: what a work row lacks to be laid out. */
const missingMessage = (row: ImportRow): string | null =>
  row.startTimeEmpty && row.estimateEmpty
    ? 'Start time and Estimate are empty'
    : row.startTimeEmpty
      ? 'Start time is empty'
      : row.estimateEmpty
        ? 'Estimate is empty'
        : null;

/**
 * A work row's cells (AC-22, PRD §8): the rate, a daily end time and a date range refused with an
 * explanation, the start time and estimate given and read. The aggregate's rules come later.
 */
const workRow = (
  row: ImportRow,
  key: string,
): { problems: ImportProblemRow[]; allocation: ImportWorkRow | null } => {
  const problems: ImportProblemRow[] = [];
  if (row.givesRate) problems.push(problem(row.row, 'invalid_allocation', RATE_ROW_MESSAGE));
  if (row.givesEndTime) problems.push(problem(row.row, 'invalid_allocation', INTERVAL_ROW_MESSAGE));
  if (row.givesEndDate) problems.push(problem(row.row, 'invalid_allocation', RANGE_ROW_MESSAGE));
  const missing = missingMessage(row);
  if (missing !== null) problems.push(problem(row.row, 'empty_hours', missing));
  if (
    problems.length > 0 ||
    row.startsOn === null ||
    row.startsAtMinute === null ||
    row.estimateMinutes === null
  ) {
    return { problems, allocation: null };
  }
  return {
    problems,
    allocation: {
      kind: 'work',
      row: row.row,
      employee: row.employee,
      projectKey: key,
      startsOn: row.startsOn,
      startsAtMinute: row.startsAtMinute,
      estimateMinutes: row.estimateMinutes,
      title: row.title,
    },
  };
};

/** A leave row's cells (D-11): both dates, and no time, estimate or title. */
const leaveRow = (
  row: ImportRow,
  key: string,
): { problems: ImportProblemRow[]; allocation: ImportLeaveRow | null } => {
  const problems: ImportProblemRow[] = [];
  if (!row.startTimeEmpty || !row.estimateEmpty || row.givesEndTime || row.title !== null) {
    problems.push(problem(row.row, 'invalid_allocation', LEAVE_TIME_MESSAGE));
  }
  if (!row.givesEndDate) problems.push(problem(row.row, 'invalid_allocation', 'End is empty'));
  if (problems.length > 0 || row.startsOn === null || row.endsOn === null) {
    return { problems, allocation: null };
  }
  return {
    problems,
    allocation: {
      kind: 'leave',
      row: row.row,
      employee: row.employee,
      projectKey: key,
      startsOn: row.startsOn,
      endsOn: row.endsOn,
    },
  };
};

/**
 * AC-31: names that look like different spellings of one person or project, among the rows and
 * against existing records and open projects. Each spelling is reported once per look-alike, on the
 * first row it appears. A spelling equal to an existing employee record's name is reported too:
 * the import only creates records, so it would make a second one.
 */
const similarNameProblems = (
  rows: ReadonlyArray<ImportRow>,
  reference: ImportReference,
): ImportProblemRow[] => {
  const problems: ImportProblemRow[] = [];
  const firstRows = (pick: (row: ImportRow) => string) => {
    const first = new Map<string, number>();
    for (const row of rows) if (!first.has(pick(row))) first.set(pick(row), row.row);
    return [...first];
  };

  const people = firstRows((row) => row.employee);
  for (const [i, [name, row]] of people.entries()) {
    for (const [earlier, earlierRow] of people.slice(0, i)) {
      if (looksLikeSameName(name, earlier)) {
        problems.push(
          problem(
            row,
            'similar_name',
            `«${name}» and «${earlier}» (row ${earlierRow}) look like the same person`,
          ),
        );
      }
    }
    for (const existing of reference.employeeNames) {
      if (spelling(existing) === name) {
        problems.push(
          problem(
            row,
            'similar_name',
            `«${name}» already has an employee record; the import only creates new ones`,
          ),
        );
      } else if (looksLikeSameName(name, existing)) {
        problems.push(
          problem(row, 'similar_name', `«${name}» looks like the existing employee «${existing}»`),
        );
      }
    }
  }

  const projects = firstRows((row) => row.project);
  for (const [i, [name, row]] of projects.entries()) {
    for (const [earlier, earlierRow] of projects.slice(0, i)) {
      if (looksLikeSameName(name, earlier)) {
        problems.push(
          problem(
            row,
            'similar_name',
            `«${name}» and «${earlier}» (row ${earlierRow}) look like the same project`,
          ),
        );
      }
    }
    for (const existing of reference.openProjects) {
      if (looksLikeSameName(name, existing.name)) {
        problems.push(
          problem(
            row,
            'similar_name',
            `«${name}» looks like the existing project «${existing.name}»`,
          ),
        );
      }
    }
  }
  return problems;
};

const REASON_ORDER: ReadonlyArray<ImportProblemReason> = [
  'empty_hours',
  'end_before_start',
  'outside_employment_period',
  'invalid_allocation',
  'invalid_employee_record',
  'similar_name',
];

/** Row order, then a stable reason order, so the list reads top to bottom. */
export const sortProblems = (problems: ReadonlyArray<ImportProblemRow>): ImportProblemRow[] =>
  [...problems].sort(
    (a, b) => a.row - b.row || REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason),
  );

/**
 * Checks the read rows' cells (AC-31, AC-22) and works out what the import would create (AC-30).
 * AC-20 — the employee-record rules — is `org`'s and checked by the application on
 * `plan.resources`; the allocations' rules and layout are `queueImport`'s.
 */
export const checkImport = (read: ReadImport, reference: ImportReference): ImportCheck => {
  const problems: ImportProblemRow[] = [...read.problems];
  const resources = collectResources(read.rows, problems);
  const projects = collectProjects(read.rows, reference.openProjects, problems);

  const allocations: ImportAllocation[] = [];
  for (const row of read.rows) {
    const key = projectKey(row.project);
    const project = projects.get(key) as ImportProject;
    const checked = project.type === 'leave' ? leaveRow(row, key) : workRow(row, key);
    problems.push(...checked.problems);
    if (checked.allocation !== null) allocations.push(checked.allocation);
  }
  problems.push(...similarNameProblems(read.rows, reference));

  const plan: ImportPlan = {
    resources,
    projects: [...projects.values()].map(({ typeRow: _, ...project }) => project),
    allocations,
  };
  return { problems: sortProblems(problems), plan };
};

/** The first and last day the rows' dates touch, widened to whole ISO weeks; `None` without dates. */
export const importWindow = (
  rows: ReadonlyArray<ImportRow>,
): Option.Option<{ readonly from: IsoDate; readonly to: IsoDate }> => {
  const dates = rows
    .flatMap((row) => [row.startsOn, row.endsOn])
    .filter((d): d is IsoDate => d !== null);
  if (dates.length === 0) return Option.none();
  dates.sort();
  return Option.some({
    from: isoWeekStart(dates[0] as IsoDate),
    to: addDays(isoWeekStart(dates[dates.length - 1] as IsoDate), 6),
  });
};
