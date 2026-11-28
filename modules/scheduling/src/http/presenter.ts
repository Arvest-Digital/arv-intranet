import {
  type AllocationConflictDetailsEncoded,
  Allocation as AllocationDto,
  AllocationHistoryPage,
  type AllocationImpact,
  AllocationRemoval,
  type AllocationRuleViolations,
  BoardByPerson,
  type AllocationRule as ContractAllocationRule,
  FreeList as FreeListDto,
  GestureOutcomeTable as GestureOutcomeTableDto,
  type GestureRefusal,
  ImportCompletedDetails,
  type ImportCompletedDetailsEncoded,
  ImportPreview as ImportPreviewDto,
  type ImportProblemRowsDetails,
  ImportResult as ImportResultDto,
  ImportStatus as ImportStatusDto,
  type MissingPermissions,
  MyScheduleByPerson,
  SchedulingErrorCodes,
  type ValidationIssues,
  type WindowRuleViolations,
} from '@arv/contracts/scheduling';
import { ConfirmationRequired, Conflict, Invalid, NotFound, Refused } from '@arv/contracts/shared';
import type { ProjectId } from '@arv/kernel';
import { Effect, Option, Schema } from 'effect';
import type { AllocationRemoved } from '../application/allocations';
import type { ImpactDetails } from '../application/allocations/context';
import type {
  AllocationBar,
  Board,
  BoardCell,
  BoardRow,
  LeaveBar,
  PersonRows,
  WeekTicks,
} from '../application/board';
import type { FreeListResource } from '../application/free-list';
import type { GestureOutcomeTable } from '../application/gesture-outcomes';
import type { AllocationView } from '../application/get-allocation';
import type { AllocationHistoryItem } from '../application/history';
import type { MySchedule } from '../application/my-schedule';
import type { Page } from '../application/page';
import type { StoredImportRun } from '../application/ports';
import type { ChangerRef, Refs, WithRefs } from '../application/refs';
import type { Segment } from '../domain/allocation';
import type {
  AllocationNotFound,
  AllocationRule,
  AllocationRulesBroken,
  BoardWindowOutOfRange,
  EmployeeRecordNotFound,
  FreeListQueryInvalid,
  ImportAlreadyCompleted,
  ImportConfirmationRequired,
  ImportFileInvalid,
  ImportPermissionsMissing,
  ImportProblemRows,
  NotSetUpAsResource,
  OverbookingConfirmationRequired,
  ProjectClosed,
  ProjectNotFound,
} from '../domain/errors';
import type { FreeList } from '../domain/free-list';
import type { DayOver } from '../domain/overbooking';
import { TICKS_PER_MINUTE, type Ticks } from '../domain/ticks';

// Domain → contract DTO (`Schema.encodeSync`) and domain error → shared contract error. Messages
// are the contract's (openapi.yaml `components.examples`). Every result arrives already redacted
// by its query (AC-22, AC-29); the presenter only renames and converts.

/** Shown when the login that last changed something has since been removed from the intranet. */
const FORMER_USER = 'Former user';

/** Exact ticks → exact minutes, possibly fractional (ADR-0009); rounding is the web's, for display. */
export const minutes = (ticks: Ticks) => ticks / TICKS_PER_MINUTE;

const userRef = ({ id, name }: ChangerRef) => ({ id, name: name ?? FORMER_USER });

/** A project as the reads carry it. */
type ProjectInfo = AllocationBar['project'];

const workProjectRef = (project: ProjectInfo) => ({
  id: project.id,
  name: project.name,
  type: project.type,
});

const projectRef = (project: ProjectInfo | null) =>
  project === null ? null : workProjectRef(project);

const segmentDto = (s: Segment) => ({
  startsOn: s.startsOn,
  endsOn: s.endsOn,
  startsAtMinute: s.startsAtMinute,
  endsAtMinute: s.endsAtMinute,
});

/** OpenAPI `DayOver`: one overbooked day in exact minutes (schedule-daily-view AC-06, AC-07). */
const dayOverDto = (day: DayOver) => ({
  date: day.date,
  capacityMinutes: minutes(day.capacity),
  allocatedMinutes: minutes(day.allocated),
  overMinutes: minutes(day.over),
});

/** OpenAPI `BoardCell`, naming the week's overbooked days (schedule-daily-view AC-07). */
export const cellDto = (week: BoardCell) => ({
  weekStart: week.weekStart,
  state: week.state,
  allocatedMinutes: minutes(week.allocated),
  capacityMinutes: Option.match(week.capacity, { onNone: () => null, onSome: minutes }),
  leaveDays: week.leaveDays,
  overbookedDays: week.overbookedDays,
  daysOver: week.daysOver.map(dayOverDto),
});

const minutesPerWeekDto = (weeks: ReadonlyArray<WeekTicks>) =>
  weeks.map((w) => ({ weekStart: w.weekStart, minutes: minutes(w.allocated) }));

/** OpenAPI `AllocationBar` (schedule-effort-allocations AC-14, AC-16, AC-08). */
const allocationBarDto = (refs: Refs) => (bar: AllocationBar) => ({
  id: bar.id,
  project: workProjectRef(bar.project),
  title: bar.title,
  startsAt: bar.startsAt,
  endsAt: bar.endsAt,
  estimateMinutes: bar.estimateMinutes,
  pieces: bar.pieces.map((p) => ({
    date: p.date,
    startMinute: p.startMinute,
    endMinute: p.endMinute,
    needsAttention: p.needsAttention,
  })),
  minutesPerWeek: minutesPerWeekDto(bar.allocatedPerWeek),
  needsAttention: bar.needsAttention,
  version: bar.version,
  lastChangedBy: userRef(refs.user(bar.lastChangedBy)),
  lastChangedAt: bar.lastChangedAt,
});

/** OpenAPI `LeaveBar`: `project` null when the leave type is hidden (AC-29). */
const leaveBarDto = (refs: Refs) => (bar: LeaveBar) => ({
  id: bar.id,
  project: projectRef(bar.project),
  startsOn: bar.startsOn,
  endsOn: bar.endsOn,
  minutesPerWeek: minutesPerWeekDto(bar.allocatedPerWeek),
  needsAttention: bar.needsAttention,
  version: bar.version,
  lastChangedBy: userRef(refs.user(bar.lastChangedBy)),
  lastChangedAt: bar.lastChangedAt,
});

/** The project rows and the leave row under a person's summary (D-15). */
export const personRowsDto = (refs: Refs, rows: PersonRows) => ({
  projects: rows.projects.map((row) => ({
    project: workProjectRef(row.project),
    allocations: [
      allocationBarDto(refs)(row.allocations[0]),
      ...row.allocations.slice(1).map(allocationBarDto(refs)),
    ] as const,
  })),
  leave: rows.leave.map(leaveBarDto(refs)),
});

/** Who last changed each bar of `rows`, for the answer's `UserRef`s. */
export const changersOf = (rows: PersonRows) => [
  ...rows.projects.flatMap((row) => row.allocations.map((bar) => bar.lastChangedBy)),
  ...rows.leave.map((bar) => bar.lastChangedBy),
];

export const employeeOfRow = (
  refs: Refs,
  row: Pick<BoardRow, 'employeeId' | 'fullName' | 'teamId'>,
) => ({
  id: row.employeeId,
  fullName: row.fullName,
  team: refs.team(row.teamId),
});

/** OpenAPI `Board`: person rows with project rows and leave (schedule-effort-allocations AC-14). */
export const presentBoard = ({ value: board, refs }: WithRefs<Board>) =>
  Schema.encodeSync(BoardByPerson)({
    from: board.from,
    to: board.to,
    weeks: board.weeks,
    rows: board.rows.map((row) => ({
      employee: employeeOfRow(refs, row),
      employmentEnd: row.employmentEnd,
      incomplete: row.incomplete,
      cells: row.cells.map(cellDto),
      ...personRowsDto(refs, row),
    })),
  });

/** OpenAPI `MySchedule`: the own week cells, project rows and leave (AC-15). */
export const presentMySchedule = ({ value: mine, refs }: WithRefs<MySchedule>) =>
  Schema.encodeSync(MyScheduleByPerson)({
    employee: employeeOfRow(refs, mine),
    from: mine.from,
    to: mine.to,
    weeks: mine.weeks,
    cells: mine.cells.map(cellDto),
    ...personRowsDto(refs, mine),
  });

/** OpenAPI `FreeList`. */
export const presentFreeList = ({ value: list, refs }: WithRefs<FreeList<FreeListResource>>) => {
  const employee = (r: FreeListResource) => ({
    id: r.employeeId,
    fullName: r.fullName,
    team: refs.team(r.teamId),
  });
  return Schema.encodeSync(FreeListDto)({
    from: list.from,
    to: list.to,
    weeks: list.weeks,
    items: list.entries.map((entry) => ({
      employee: employee(entry.resource),
      freeMinutesTotal: minutes(entry.freeTotal),
      freeMinutesPerWeek: entry.freePerWeek.map((w) => ({
        weekStart: w.weekStart,
        minutes: minutes(w.free),
      })),
    })),
    incompleteRecords: list.incompleteRecords.map(employee),
  });
};

/** OpenAPI `Allocation`. */
export const presentAllocation = ({ value: a, refs }: WithRefs<AllocationView>) =>
  Schema.encodeSync(AllocationDto)({
    id: a.id,
    employee: refs.employee(a.employeeId),
    project: projectRef(a.project),
    away: a.away,
    segments: [segmentDto(a.segments[0]), ...a.segments.slice(1).map(segmentDto)],
    needsAttention: a.needsAttention,
    version: a.version,
    lastChangedBy: userRef(refs.user(a.lastChangedBy)),
    lastChangedAt: a.lastChangedAt,
    createdAt: a.createdAt,
  });

/** OpenAPI `AllocationHistoryPage`. */
export const presentAllocationHistoryPage = ({
  value: page,
  refs,
}: WithRefs<Page<AllocationHistoryItem>>) =>
  Schema.encodeSync(AllocationHistoryPage)({
    ...page,
    items: page.items.map((item) => ({
      id: item.id,
      allocationId: item.allocationId,
      employee: refs.employee(item.employeeId),
      project: projectRef(item.project),
      away: item.away,
      changeKind: item.changeKind,
      effectiveFrom: item.effectiveFrom,
      before: item.before === null ? null : item.before.map(segmentDto),
      after: item.after === null ? null : item.after.map(segmentDto),
      changedBy: userRef(refs.user(item.changedBy)),
      createdAt: item.changedAt,
    })),
  });

/** OpenAPI `AllocationRemoval`. */
export const presentAllocationRemoval = (removed: AllocationRemoved) =>
  Schema.encodeSync(AllocationRemoval)({
    allocationId: removed.allocationId,
    outcome: removed.outcome,
    endsOn: removed.endsOn,
  });

/** AC-07b: the current values and who changed them; nothing was saved. */
export const allocationVersionConflict = (current: WithRefs<AllocationView>) => {
  const dto = presentAllocation(current);
  const details: AllocationConflictDetailsEncoded = { current: dto };
  return new Conflict({
    message: `${dto.lastChangedBy.name} changed this allocation meanwhile`,
    code: SchedulingErrorCodes.versionConflict,
    details,
  });
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** OpenAPI `AllocationImpact`, the projects named (AC-10, AC-15, schedule-daily-view AC-06, AC-25). */
const impactDto = (refs: Refs, impact: ImpactDetails): AllocationImpact => {
  const overlapSide = (side: ImpactDetails['timeOverlaps'][number]['allocations'][number]) => ({
    allocationId: side.allocationId,
    project: workProjectRef(refs.project(side.projectId as ProjectId)),
  });
  return {
    overbookedDays: impact.overbookedDays.map((day) => ({
      date: day.date,
      capacityMinutes: minutes(day.capacity as Ticks),
      allocatedMinutes: minutes(day.allocated as Ticks),
      overMinutes: minutes(day.over as Ticks),
    })),
    overbookedWeeks: impact.overbookedWeeks.map((week) => ({
      weekStart: week.weekStart,
      capacityMinutes: minutes(week.capacity as Ticks),
      allocatedMinutes: minutes(week.allocated as Ticks),
      overMinutes: minutes(week.over as Ticks),
      overbookedDays: week.overbookedDays,
      existingMinutes: minutes((week.allocated - week.change) as Ticks),
      changeMinutes: minutes(week.change as Ticks),
    })),
    workOnLeaveDays: impact.workOnLeaveDays.map((conflict) => ({
      allocationId: conflict.allocationId,
      project: workProjectRef(refs.project(conflict.projectId as ProjectId)),
      days: conflict.days,
    })),
    timeOverlaps: impact.timeOverlaps.map((overlap) => ({
      date: overlap.date,
      startMinute: overlap.startMinute,
      endMinute: overlap.endMinute,
      allocations: [overlapSide(overlap.allocations[0]), overlapSide(overlap.allocations[1])],
    })),
  };
};

/**
 * AC-10, AC-15, schedule-daily-view AC-06, AC-25: the overbooked days, the overbooked weeks naming
 * their overbooked days, the work on leave days and the time overlaps, with the projects named;
 * nothing was saved until the request is re-sent with `confirm: true` (ADR-0010).
 */
export const overbookingConfirmationRequired = ({
  value: impact,
  refs,
}: WithRefs<OverbookingConfirmationRequired>) => {
  const details = impactDto(refs, impact);
  const days = impact.overbookedDays.length;
  const weeks = impact.overbookedWeeks.length;
  const onLeave = impact.workOnLeaveDays.length;
  const twiceOn = new Set(impact.timeOverlaps.map((overlap) => overlap.date)).size;
  const overbooked = [
    ...(days > 0 ? [`on ${plural(days, 'day', 'days')}`] : []),
    ...(weeks > 0 ? [`in ${plural(weeks, 'week', 'weeks')}`] : []),
  ];
  const parts = [
    ...(overbooked.length > 0
      ? [`The resource will be overbooked ${overbooked.join(' and ')}`]
      : []),
    ...(onLeave > 0
      ? [`${plural(onLeave, 'work allocation falls', 'work allocations fall')} on the leave days`]
      : []),
    ...(twiceOn > 0
      ? [`The resource will be booked twice on ${plural(twiceOn, 'day', 'days')}`]
      : []),
  ];
  return new ConfirmationRequired({
    message: parts.join('; '),
    code: SchedulingErrorCodes.overbookingConfirmationRequired,
    details,
  });
};

/** Every scheduling failure that maps without looking anything up. */
export type SchedulingError =
  | BoardWindowOutOfRange
  | FreeListQueryInvalid
  | NotSetUpAsResource
  | AllocationNotFound
  | AllocationRulesBroken
  | ProjectClosed
  | EmployeeRecordNotFound
  | ProjectNotFound
  | ImportPermissionsMissing
  | ImportFileInvalid
  | ImportProblemRows
  | ImportAlreadyCompleted
  | ImportConfirmationRequired;

const SCHEDULING_ERROR_TAGS: ReadonlySet<string> = new Set<SchedulingError['_tag']>([
  'BoardWindowOutOfRange',
  'FreeListQueryInvalid',
  'NotSetUpAsResource',
  'AllocationNotFound',
  'AllocationRulesBroken',
  'ProjectClosed',
  'EmployeeRecordNotFound',
  'ProjectNotFound',
  'ImportPermissionsMissing',
  'ImportFileInvalid',
  'ImportProblemRows',
  'ImportAlreadyCompleted',
  'ImportConfirmationRequired',
]);

/** Which code a broken rule answers with, most fundamental first when several break at once. */
const RULE_CODES = [
  {
    code: SchedulingErrorCodes.notALeaveProject,
    rules: ['not_a_leave_project'],
    message: () => 'Leave can only be booked on a leave-type project',
  },
  {
    code: SchedulingErrorCodes.invalidAllocation,
    rules: [
      'end_before_start',
      'interval_end_not_after_start',
      'interval_off_quarter_hour',
      'hours_over_24_per_day',
      'interval_on_leave',
    ],
    message: (rules: ReadonlyArray<AllocationRule>) =>
      rules.includes('end_before_start')
        ? 'The end date is before the start date'
        : rules.includes('interval_end_not_after_start') ||
            rules.includes('interval_off_quarter_hour')
          ? 'The end must be after the start, and times go in 15-minute steps'
          : rules.includes('hours_over_24_per_day')
            ? 'An allocation can take at most 24 hours a working day'
            : 'Leave takes no time of day; book it as leave',
  },
  {
    code: SchedulingErrorCodes.pastNotRewritable,
    rules: ['starts_before_today', 'ends_before_today'],
    message: () => 'Past plans are not rewritten; only today onwards can change',
  },
  {
    code: SchedulingErrorCodes.outsideEmploymentPeriod,
    rules: ['outside_employment_period'],
    message: (_: ReadonlyArray<AllocationRule>, last: string | null) =>
      last === null
        ? "The allocation falls outside the resource's employment period"
        : `The allocation falls outside the resource's employment period; the last date they can be allocated is ${last}`,
  },
  {
    code: SchedulingErrorCodes.pastProjectCloseDate,
    rules: ['past_project_close_date', 'close_date_before_today'],
    message: (_: ReadonlyArray<AllocationRule>, last: string | null) =>
      last === null
        ? "The allocation runs past the project's close date"
        : `The allocation runs past the project's close date; the last date it can be allocated is ${last}`,
  },
] as const satisfies ReadonlyArray<{
  code: string;
  rules: ReadonlyArray<AllocationRule>;
  message: (rules: ReadonlyArray<AllocationRule>, last: string | null) => string;
}>;

/** AC-09, AC-09b, AC-13, AC-15, AC-25: every rule the input breaks, under the most fundamental code. */
const allocationRulesBroken = ({ rules, lastBookableDate }: AllocationRulesBroken) => {
  // The domain's rule names are the contract's (`RuleViolations.rules`).
  const contractRules: ReadonlyArray<ContractAllocationRule> = rules;
  const match =
    RULE_CODES.find((entry) =>
      (entry.rules as ReadonlyArray<ContractAllocationRule>).some((r) => contractRules.includes(r)),
    ) ?? RULE_CODES[1]; // every rule is listed above; `invalid_allocation` is only the type's fallback
  const details: AllocationRuleViolations = {
    rules,
    ...(lastBookableDate === null ? {} : { lastBookableDate }),
  };
  return new Invalid({
    message: match.message(contractRules, lastBookableDate),
    code: match.code,
    details,
  });
};

export const isSchedulingError = (error: { readonly _tag: string }): error is SchedulingError =>
  SCHEDULING_ERROR_TAGS.has(error._tag);

export const toSchedulingContractError = (error: SchedulingError) => {
  switch (error._tag) {
    case 'BoardWindowOutOfRange': {
      const details: WindowRuleViolations = { rules: ['window_out_of_range'] };
      return new Invalid({
        message: 'The board shows at most 12 months back and 52 weeks ahead',
        code: SchedulingErrorCodes.windowOutOfRange,
        details,
      });
    }
    case 'FreeListQueryInvalid': {
      // AC-05: a plain validation failure, but with the one wording the free list shows.
      const details: ValidationIssues = { issues: error.issues };
      return new Invalid({
        message: error.message,
        code: 'platform.validation_failed',
        details,
      });
    }
    case 'NotSetUpAsResource':
      return new NotFound({
        resource: 'Employee record',
        id: error.userId,
        code: SchedulingErrorCodes.notAResource,
        explanation:
          'You are not set up as a resource yet; someone with the manage-employee-records permission can link you',
      });
    case 'AllocationNotFound':
      return new NotFound({
        resource: 'Allocation',
        id: error.allocationId,
        code: SchedulingErrorCodes.allocationNotFound,
      });
    case 'AllocationRulesBroken':
      return allocationRulesBroken(error);
    case 'ProjectClosed':
      return new Conflict({
        message: 'The project is closed and accepts no new, changed or removed allocations',
        code: SchedulingErrorCodes.projectClosed,
      });
    case 'EmployeeRecordNotFound':
      return new NotFound({
        resource: 'Employee record',
        id: error.employeeId,
        code: SchedulingErrorCodes.employeeRecordNotFound,
      });
    case 'ProjectNotFound':
      return new NotFound({
        resource: 'Project',
        id: error.projectId,
        code: SchedulingErrorCodes.projectNotFound,
      });
    case 'ImportPermissionsMissing': {
      const details: MissingPermissions = { missingPermissions: error.missing };
      const names = error.missing.map(permissionName);
      return new Refused({
        code: SchedulingErrorCodes.missingPermission,
        message:
          names.length === 1
            ? `You lack the permission to ${names[0]}`
            : `You lack the permissions: ${names.join(', ')}`,
        details,
      });
    }
    case 'ImportFileInvalid': {
      const details: ValidationIssues = { issues: [{ path: 'file', message: error.message }] };
      return new Invalid({ message: error.message, code: 'platform.validation_failed', details });
    }
    case 'ImportProblemRows': {
      const details: ImportProblemRowsDetails = { rows: error.rows };
      const count = error.rows.length;
      const rows = new Set(error.rows.map((r) => r.row)).size;
      return new Invalid({
        message: `${plural(rows, 'row needs', 'rows need')} fixing; nothing was imported${count > rows ? ` (${count} problems)` : ''}`,
        code: SchedulingErrorCodes.importProblemRows,
        details,
      });
    }
    case 'ImportAlreadyCompleted': {
      const details: ImportCompletedDetailsEncoded = Schema.encodeSync(ImportCompletedDetails)({
        completedAt: error.completedAt,
      });
      return new Conflict({
        message: 'The import is one-time; make later changes on the board',
        code: SchedulingErrorCodes.importAlreadyCompleted,
        details,
      });
    }
    case 'ImportConfirmationRequired': {
      const details = Schema.encodeSync(ImportPreviewDto)({
        employeeRecordsToCreate: error.employeeRecordsToCreate,
        projectsToCreate: error.projectsToCreate,
        allocationsToCreate: error.allocationsToCreate,
        incompleteRecords: error.incompleteRecords,
        overbookedWeeks: error.overbookedWeeks,
      });
      return new ConfirmationRequired({
        message: 'Review the import before confirming',
        code: SchedulingErrorCodes.importConfirmationRequired,
        details,
      });
    }
  }
};

/** `org:manage-employee-records` → `manage employee records`, as the refusal names it (AC-33). */
const permissionName = (key: string) => (key.split(':')[1] ?? key).replaceAll('-', ' ');

/** OpenAPI `ImportResult`: the completed run with the importing user named. */
export const presentImportResult = ({ value: run, refs }: WithRefs<StoredImportRun>) =>
  Schema.encodeSync(ImportResultDto)(importResultOf(run, refs));

const importResultOf = (run: StoredImportRun, refs: Refs) => ({
  id: run.id,
  importedBy: userRef(refs.user(run.importedBy)),
  employeeRecordsCreated: run.employeeRecordsCreated,
  projectsCreated: run.projectsCreated,
  allocationsCreated: run.allocationsCreated,
  createdAt: run.createdAt,
});

/** OpenAPI `ImportStatus` (AC-32). */
export const presentImportStatus = ({
  value: run,
  refs,
}: WithRefs<Option.Option<StoredImportRun>>) =>
  Schema.encodeSync(ImportStatusDto)(
    Option.match(run, {
      onNone: () => ({ completed: false, run: null }),
      onSome: (completed) => ({ completed: true, run: importResultOf(completed, refs) }),
    }),
  );

/** The code a broken rule answers with: the first entry of `RULE_CODES` naming one of the rules. */
const ruleCodeOf = (rules: ReadonlyArray<AllocationRule>) =>
  (
    RULE_CODES.find((entry) =>
      (entry.rules as ReadonlyArray<AllocationRule>).some((r) => rules.includes(r)),
    ) ?? RULE_CODES[1]
  ).code;

/**
 * OpenAPI `GestureRefusal`: the code and rules the drop would answer here (AC-14, AC-16). A
 * reachable position keeps the stored interval and at least one working day, so only the past,
 * employment and close-date rules can break; any other is a defect, which encoding rejects.
 */
const gestureRefusalDto = (reason: AllocationRulesBroken | ProjectClosed): GestureRefusal =>
  reason._tag === 'ProjectClosed'
    ? { code: SchedulingErrorCodes.projectClosed, rules: [], lastBookableDate: null }
    : {
        code: ruleCodeOf(reason.rules) as GestureRefusal['code'],
        rules: reason.rules as GestureRefusal['rules'],
        lastBookableDate: reason.lastBookableDate,
      };

/** OpenAPI `GestureOutcomeTable` (schedule-daily-view AC-13–AC-16, AC-19; ADR-0004). */
export const presentGestureOutcomes = ({ value: table, refs }: WithRefs<GestureOutcomeTable>) =>
  Schema.encodeSync(GestureOutcomeTableDto)({
    allocationId: table.allocationId,
    version: table.version,
    kind: table.kind,
    from: table.from,
    to: table.to,
    positions: table.positions.map((position) => ({
      steps: position.steps,
      startsOn: position.startsOn,
      endsOn: position.endsOn,
      weeks: position.weeks.map(cellDto),
      minutesPerWeek: position.weeks.map((week) => ({
        weekStart: week.weekStart,
        minutes: minutes(week.change),
      })),
      impact: position.impact === null ? null : impactDto(refs, position.impact),
      refusal: position.refusal === null ? null : gestureRefusalDto(position.refusal),
    })),
  });

/**
 * Maps scheduling's domain failures to contract errors and lets every other failure through (the
 * kernel's access errors, which `runEffect` maps once).
 */
export const mapSchedulingErrors = <A, E extends { readonly _tag: string }, R>(
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.mapError(effect, (error) =>
    isSchedulingError(error)
      ? toSchedulingContractError(error)
      : (error as Exclude<E, SchedulingError>),
  );
