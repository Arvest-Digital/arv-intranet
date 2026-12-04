import {
  Actor,
  CurrentActor,
  EmployeeId,
  type Permission,
  ProjectId,
  Today,
  Unauthenticated,
} from '@arv/kernel';
import {
  EmployeeName,
  type ImportedEmployeeRecord,
  type IsoWeekday,
  MANAGE_EMPLOYEE_RECORDS,
  OrgApi,
  TeamName,
  validateEmployeeTerms,
} from '@arv/org';
import { type ImportedProject, MANAGE_PROJECTS, ProjectName, ProjectsApi } from '@arv/projects';
import { Effect, Either, Option, Schema } from 'effect';
import type { IsoDate } from '../domain/allocation';
import { addDays, type EmploymentTerms, type Holidays } from '../domain/capacity';
import {
  ImportPermissionsMissing,
  type ImportPreviewRow,
  type ImportProblemRow,
  ImportProblemRows,
} from '../domain/errors';
import { type ImportQueue, type ImportRowProject, queueImport } from '../domain/import-queue';
import {
  checkImport,
  type ImportAllocation,
  type ImportPlan,
  type ImportResource,
  type ImportWeekOver,
  importWindow,
  projectKey,
  readImportFile,
  sortProblems,
} from '../domain/import-rows';
import { EDIT_ALLOCATIONS } from '../permissions';
import { HOLIDAY_HORIZON_DAYS, leaveDaysOf } from './allocations/queue';
import { newAllocationId } from './new-id';

/** The import creates records in three modules, so it needs all three permissions (AC-33). */
export const IMPORT_PERMISSIONS: ReadonlyArray<Permission> = [
  EDIT_ALLOCATIONS,
  MANAGE_EMPLOYEE_RECORDS,
  MANAGE_PROJECTS,
];

/**
 * AC-33: succeeds only when the current actor holds every import permission; otherwise fails
 * `ImportPermissionsMissing` naming each one missing. Nothing is read before this check.
 */
export const requireImportPermissions = Effect.flatMap(
  CurrentActor,
  Actor.$match({
    Anonymous: () => Effect.fail(new Unauthenticated({})),
    User: ({ permissions }) => {
      const [first, ...rest] = IMPORT_PERMISSIONS.filter((p) => !permissions.has(p));
      return first === undefined
        ? Effect.void
        : Effect.fail(new ImportPermissionsMissing({ missing: [first, ...rest] }));
    },
  }),
);

/** The preview shown before the one confirmation (contract `ImportPreview`, AC-30). */
export interface ImportPreview {
  readonly employeeRecordsToCreate: number;
  readonly projectsToCreate: number;
  readonly allocationsToCreate: number;
  /** Records still incomplete after the import: no contract hours or no start (AC-06). */
  readonly incompleteRecords: number;
  /** Always empty since schedule-effort-allocations: the queue never overbooks (D-16, AC-18). */
  readonly overbookedWeeks: ReadonlyArray<ImportWeekOver>;
  /** Each row as the person's queue laid it out: its start and computed end (AC-22). */
  readonly rows: ReadonlyArray<ImportPreviewRow>;
}

/**
 * A clean spreadsheet, ready to commit (T35): the preview plus the commands' inputs, already
 * checked. `records[i]` is `plan.resources[i]`; allocations name their resource by full name and
 * their project by name key, which the commit resolves against the commands' results.
 */
export interface PlannedImport {
  readonly preview: ImportPreview;
  readonly plan: ImportPlan;
  /** For `OrgApi.importRecords`, aligned with `plan.resources`. */
  readonly records: ReadonlyArray<ImportedEmployeeRecord>;
  /** For `ProjectsApi.importProjects`: every project named, reused or created. */
  readonly projects: ReadonlyArray<ImportedProject>;
  readonly allocations: ReadonlyArray<ImportAllocation>;
}

const decode = <A, I>(schema: Schema.Schema<A, I>, value: unknown) =>
  Schema.decodeUnknownEither(schema)(value);

/**
 * AC-20 and the name limits on each record the import creates, reported on the first row naming the
 * employee. The rules are `org`'s (`validateEmployeeTerms`), so they match manual entry exactly.
 */
const recordProblems = (
  resource: ImportResource,
): {
  problems: ImportProblemRow[];
  record: ImportedEmployeeRecord | null;
  /** The working-day start the record gets (org's default: the import format has none). */
  workingDayStart: number | null;
} => {
  const problems: ImportProblemRow[] = [];
  const at = (reason: ImportProblemRow['reason'], message: string) =>
    problems.push({ row: resource.firstRow, reason, message });

  const fullName = decode(EmployeeName, resource.fullName);
  if (Either.isLeft(fullName))
    at('invalid_employee_record', 'Employee name is longer than 200 characters');
  const teamName =
    resource.teamName === null ? Either.right(null) : decode(TeamName, resource.teamName);
  if (Either.isLeft(teamName))
    at('invalid_employee_record', `Team name of «${resource.fullName}» is too long`);

  const terms = validateEmployeeTerms({
    contractMinutes: resource.contractMinutes,
    workingDays: (resource.workingDays as ReadonlyArray<IsoWeekday> | null) ?? undefined,
    employmentStart: resource.employmentStart,
    employmentEnd: resource.employmentEnd,
  });
  if (Either.isLeft(terms)) {
    for (const violation of terms.left.violations) {
      switch (violation._tag) {
        case 'ContractHoursOutOfRange':
          at(
            'invalid_employee_record',
            `Contract hours of «${resource.fullName}» must be above 0 and at most 60 a week, in whole minutes`,
          );
          break;
        case 'NoWorkingDay':
          at('invalid_employee_record', `«${resource.fullName}» has no working day`);
          break;
        case 'EmploymentEndsBeforeStart':
          at(
            'end_before_start',
            `Employment end ${violation.employmentEnd} of «${resource.fullName}» is before its start ${violation.employmentStart}`,
          );
          break;
        case 'WorkingDayStartOffQuarterHour':
          // The import format has no working-day start yet, so every row gets the 09:00 default.
          at(
            'invalid_employee_record',
            `Working-day start of «${resource.fullName}» is off a 15-minute step`,
          );
          break;
        case 'WorkingDayEndsAfterMidnight':
          at(
            'invalid_employee_record',
            `Working hours of «${resource.fullName}» would end after 24:00`,
          );
          break;
      }
    }
  }

  if (Either.isLeft(fullName) || Either.isLeft(teamName) || Either.isLeft(terms)) {
    return { problems, record: null, workingDayStart: null };
  }
  return {
    problems,
    workingDayStart: terms.right.workingDayStart,
    record: {
      fullName: fullName.right,
      teamName: teamName.right,
      contractMinutes: terms.right.contractMinutes,
      workingDays: terms.right.workingDays,
      employmentStart: terms.right.employmentStart,
      employmentEnd: terms.right.employmentEnd,
    },
  };
};

/**
 * Placeholder ids for the preview: the records and projects do not exist yet, and the aggregate
 * only carries ids through. Never stored.
 */
const placeholderId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** See the OPEN note where `previewQueue` is called. */
const PREVIEW_RESERVE_MINUTES = 0;

/**
 * The queue of a record the import would create (preview): empty, laid out over its terms as
 * `org` would store them and the public holidays read, like `loadQueue` does for a stored one.
 */
const previewQueue = (
  employeeId: EmployeeId,
  terms: EmploymentTerms,
  workingDayStartMinute: number,
  reserveMinutes: number,
  holidays: Holidays,
  today: IsoDate,
  projectCloseDates: ReadonlyMap<string, IsoDate>,
): ImportQueue => ({
  work: [],
  leave: [],
  calendarWith: (leave) => ({
    terms,
    holidays,
    leaveDays: leaveDaysOf(leave),
    workingDayStartMinute,
    reserveMinutes,
  }),
  context: (calendar) => ({
    today,
    employeeId,
    calendar,
    projectCloseDates,
    newId: newAllocationId,
  }),
  leaveContext: (projectCloseDate) => ({
    today,
    employeeId,
    employment: { startsOn: terms.employmentStart, endsOn: terms.employmentEnd },
    projectCloseDate,
  }),
});

/**
 * Flow 13 up to the preview (AC-30, AC-31, AC-33; schedule-effort-allocations AC-22): reads the
 * spreadsheet `text` (CSV, see `domain/import-rows.ts` for the format), checks every row against
 * the manual-entry rules, existing employee records and open projects, and lays each person's rows
 * out through their queue in file order (`queueImport`: the aggregate's own commands, ripple and
 * split included). Stores nothing and opens no unit of work.
 *
 * - Missing any import permission → `ImportPermissionsMissing` naming all missing, nothing read.
 * - Unreadable file, missing column, no rows, too many → `ImportFileInvalid`.
 * - Any problem row → `ImportProblemRows` with every problem, in row order (AC-31): range and
 *   interval rows are refused with an explanation (AC-22).
 * - Otherwise the counts, incomplete records and every row's laid-out start and end, with the
 *   checked commands' inputs for the commit (T35).
 *
 * Whether an import already completed (AC-32) is the caller's check (T35).
 */
export const planImport = (text: string) =>
  Effect.gen(function* () {
    yield* requireImportPermissions;
    const read = yield* readImportFile(text);
    const today = (yield* (yield* Today).date) as IsoDate;
    const org = yield* OrgApi;
    const projectsApi = yield* ProjectsApi;

    const window = Option.getOrElse(importWindow(read.rows), () => ({ from: today, to: today }));
    // Holidays as far as `loadQueue` reads them: a queue lays work out past its last start.
    const existing = yield* org.allResources({
      from: window.from < today ? window.from : today,
      to: addDays(window.to > today ? window.to : today, HOLIDAY_HORIZON_DAYS),
    });
    const openProjects = yield* projectsApi.listOpenOn(today);

    const check = checkImport(read, {
      today,
      employeeNames: existing.resources.map((r) => r.fullName),
      openProjects: openProjects.map((p) => ({
        name: p.name,
        type: p.type,
        closeDate: p.closeDate,
      })),
    });

    const problems = [...check.problems];
    const records: ImportedEmployeeRecord[] = [];
    const workingDayStarts = new Map<string, number>();
    for (const resource of check.plan.resources) {
      const checked = recordProblems(resource);
      problems.push(...checked.problems);
      if (checked.record !== null) records.push(checked.record);
      if (checked.workingDayStart !== null)
        workingDayStarts.set(resource.fullName, checked.workingDayStart);
    }
    const projects: ImportedProject[] = [];
    for (const project of check.plan.projects) {
      const name = decode(ProjectName, project.name);
      if (Either.isLeft(name)) {
        problems.push({
          row: project.firstRow,
          reason: 'invalid_allocation',
          message: 'Project name is longer than 200 characters',
        });
      } else {
        projects.push({ name: name.right, type: project.type });
      }
    }

    // Each person's rows through their queue, on placeholder ids.
    const rowProjects = new Map<string, ImportRowProject>(
      check.plan.projects.map((p, i) => [
        projectKey(p.name),
        {
          id: ProjectId.make(placeholderId(i + 1)),
          name: p.name,
          isLeave: p.type === 'leave',
          closeDate: p.closeDate,
        },
      ]),
    );
    const closeDates = new Map<string, IsoDate>();
    for (const p of rowProjects.values())
      if (p.closeDate !== null) closeDates.set(p.id, p.closeDate);
    const holidays: Holidays = new Set(existing.holidays.map((h) => h.holidayDate));
    const rows: ImportPreviewRow[] = [];
    let allocationsToCreate = 0;
    check.plan.resources.forEach((resource, i) => {
      const workingDayStart = workingDayStarts.get(resource.fullName);
      const own = check.plan.allocations.filter((a) => a.employee === resource.fullName);
      if (workingDayStart === undefined || own.length === 0) return;
      const terms: EmploymentTerms = {
        contractMinutes: resource.contractMinutes,
        workingDays: resource.workingDays ?? [1, 2, 3, 4, 5],
        employmentStart: resource.employmentStart,
        employmentEnd: resource.employmentEnd,
      };
      const queued = queueImport(
        previewQueue(
          EmployeeId.make(placeholderId(10_000_000 + i)),
          terms,
          workingDayStart,
          // OPEN (working-day-lunch T03): the record does not exist yet, so no `ResourceTerms`
          // carries org's reserve, and the docs name no other source. Until that is decided the
          // preview lays out over the window without the reserve, as before; the commit lays out
          // over org's terms (`loadQueue`), reserve included.
          PREVIEW_RESERVE_MINUTES,
          holidays,
          today,
          closeDates,
        ),
        resource,
        own,
        (key) => rowProjects.get(key) as ImportRowProject,
        newAllocationId,
      );
      problems.push(...queued.problems);
      allocationsToCreate += queued.writes.filter((w) => w.before === null).length;
      const keyOf = new Map(own.map((a) => [a.row, a.projectKey]));
      for (const layout of queued.rows) {
        rows.push({
          ...layout,
          fullName: resource.fullName,
          project: rowProjects.get(keyOf.get(layout.row) ?? '')?.name ?? '',
        });
      }
    });

    const [first, ...rest] = sortProblems(problems);
    if (first !== undefined) return yield* new ImportProblemRows({ rows: [first, ...rest] });

    const preview: ImportPreview = {
      employeeRecordsToCreate: check.plan.resources.length,
      projectsToCreate: check.plan.projects.filter((p) => p.created).length,
      allocationsToCreate,
      incompleteRecords: records.filter(
        (r) => r.contractMinutes === null || r.employmentStart === null,
      ).length,
      overbookedWeeks: [],
      rows: rows.sort((a, b) => a.row - b.row),
    };
    const planned: PlannedImport = {
      preview,
      plan: check.plan,
      records,
      projects,
      allocations: check.plan.allocations,
    };
    return planned;
  });

/** The preview of `text` (AC-30); see `planImport` for the failures. */
export const previewImport = (text: string) =>
  Effect.map(planImport(text), (planned) => planned.preview);
