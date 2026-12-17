import {
  AllocationDetail as AllocationDetailDto,
  AllocationHistoryPage,
  type AllocationMoveEncoded,
  type AllocationMoveKind,
  AllocationRemovalResult as AllocationRemovalResultDto,
  type AllocationRemovalResultEncoded,
  type AllocationRuleViolations,
  AllocationSaveResult as AllocationSaveResultDto,
  type AllocationSaveResultEncoded,
  AllocationSplitParts as AllocationSplitPartsDto,
  type AllocationSplitPartsEncoded,
  type AllocationTermsConflictDetailsEncoded,
  type AllocationTermsRemovalQuery,
  type AllocationTermsRuleViolations,
  BoardByPerson,
  type AllocationRule as ContractAllocationRule,
  FreeList as FreeListDto,
  type GestureStepRefusal,
  GestureStepTable as GestureStepTableDto,
  ImportCompletedDetails,
  type ImportCompletedDetailsEncoded,
  ImportPreview as ImportPreviewDto,
  type ImportProblemRowsDetails,
  ImportResult as ImportResultDto,
  ImportStatus as ImportStatusDto,
  LayoutPreview as LayoutPreviewDto,
  type MissingPermissions,
  MyScheduleByPerson,
  type PastChangeNeedsConfirmationEncoded,
  SchedulingErrorCodes,
  type TimeEntryRuleViolations,
  TimeLog as TimeLogDto,
  type ValidationIssues,
  type WindowRuleViolations,
} from '@arv/contracts/scheduling';
import { ConfirmationRequired, Conflict, Invalid, NotFound, Refused } from '@arv/contracts/shared';
import type { ProjectId } from '@arv/kernel';
import { Effect, Option, Schema } from 'effect';
import type { AllocationRemoved, RemovalScope } from '../application/allocations';
import type {
  AllocationBar,
  Board,
  BoardCell,
  BoardRow,
  LeaveBar,
  PersonRows,
  WeekTicks,
} from '../application/board';
import type { PastChangeNeedsConfirmation } from '../application/errors';
import type { FreeListResource } from '../application/free-list';
import type { GestureOutcomeTable } from '../application/gesture-outcomes';
import type { AllocationView } from '../application/get-allocation';
import type { AllocationHistoryItem } from '../application/history';
import type { LayoutPreview } from '../application/layout-preview';
import type { MySchedule, OwnEditing } from '../application/my-schedule';
import type { Page } from '../application/page';
import type { StoredImportRun } from '../application/ports';
import type { ChangerRef, Refs, WithRefs } from '../application/refs';
import type { SplitParts } from '../application/split-parts';
import type { TimeLog } from '../application/time-entries';
import type { Segment } from '../domain/allocation';
import { AllocationId } from '../domain/allocation';
import type { AllocationWrite, Allocation as EffortAllocation } from '../domain/effort-allocation';
import type {
  AllocationHasLoggedTime,
  AllocationNotFound,
  AllocationRule,
  AllocationRulesBroken,
  AllocationTermsRule,
  AllocationTermsRulesBroken,
  BoardWindowOutOfRange,
  EmployeeRecordNotFound,
  FreeListQueryInvalid,
  ImportAlreadyCompleted,
  ImportConfirmationRequired,
  ImportFileInvalid,
  ImportPermissionsMissing,
  ImportProblemRows,
  NotSetUpAsResource,
  ProjectClosed,
  ProjectNotFound,
  TimeEntryNotFound,
  TimeEntryRulesBroken,
  TimeEntryVersionConflict,
  TimeOnLeave,
} from '../domain/errors';
import type { FreeList } from '../domain/free-list';
import type { GestureRefusal } from '../domain/gesture-outcomes';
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
  byClock: bar.byClock,
  ...(bar.follows ? { follows: true as const } : {}),
  ...((bar.pushedMinutes ?? 0) > 0 ? { pushedMinutes: bar.pushedMinutes } : {}),
  // Planner-tracker D-09: logged time, when any.
  ...(bar.logged !== undefined && bar.logged.loggedMinutes > 0
    ? { loggedMinutes: bar.logged.loggedMinutes }
    : {}),
  ...(bar.logged?.runningSince ? { timerStartedAt: bar.logged.runningSince } : {}),
  ...(bar.loggedPieces !== undefined && bar.loggedPieces.length > 0
    ? {
        loggedPieces: bar.loggedPieces.map((p) => ({
          date: p.date,
          startMinute: p.startMinute,
          endMinute: p.endMinute,
        })),
      }
    : {}),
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

/**
 * OpenAPI `MySchedule`, `MyDayView`, `MyTimeline` editing fields (own-schedule-editing AC-03):
 * whether the viewer may edit and the projects the create form offers (`ProjectOption`).
 */
export const ownEditingDto = ({ canEdit, projectOptions }: OwnEditing) => ({
  canEdit,
  projectOptions: projectOptions.map(({ id, name, type, closeDate }) => ({
    id,
    name,
    type,
    closeDate,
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
    ...ownEditingDto(mine),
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

const instant = (date: string, minute: number) => ({ date, minute });

/** OpenAPI `AllocationDetail` (schedule-effort-allocations ADR-0001): work by start + estimate, leave by days. */
const allocationDetailDto = (refs: Refs, a: AllocationView) => {
  const common = {
    id: a.id,
    employee: refs.employee(a.employeeId),
    needsAttention: a.needsAttention,
    version: a.version,
    lastChangedBy: userRef(refs.user(a.lastChangedBy)),
    lastChangedAt: a.lastChangedAt,
    createdAt: a.createdAt,
  };
  if (a.kind === 'leave') {
    return {
      ...common,
      away: true as const,
      project: projectRef(a.project),
      startsOn: a.startsOn,
      endsOn: a.endsOn,
    };
  }
  const last = a.pieces.at(-1);
  return {
    ...common,
    away: false as const,
    project: workProjectRef(a.project),
    title: a.title,
    startsAt: instant(a.startsOn, a.startsAtMinute),
    endsAt:
      last === undefined
        ? instant(a.startsOn, a.startsAtMinute)
        : instant(last.date, last.endsAtMinute),
    estimateMinutes: a.estimateMinutes,
    byClock: a.byClock,
    pieces: a.pieces.map((p) => ({
      date: p.date,
      startMinute: p.startsAtMinute,
      endMinute: p.endsAtMinute,
    })),
  };
};

/** OpenAPI `AllocationDetail`. */
export const presentAllocation = ({ value, refs }: WithRefs<AllocationView>) =>
  Schema.encodeSync(AllocationDetailDto)(allocationDetailDto(refs, value));

/** Where an allocation lies, from its start to its computed end (OpenAPI `AllocationSpan`). */
const spanOf = (a: EffortAllocation) => {
  if (a.kind === 'leave') {
    return { startsAt: instant(a.startsOn, 0), endsAt: instant(a.endsOn, 1440) };
  }
  const last = a.pieces.at(-1);
  return {
    startsAt: instant(a.startsOn, a.startsAtMinute),
    endsAt:
      last === undefined
        ? instant(a.startsOn, a.startsAtMinute)
        : instant(last.date, last.endsAtMinute),
  };
};

/** History kinds as a save's move kinds: a reflow is a shift, a trim a change, an import a create. */
const MOVE_KIND: Record<AllocationWrite['history']['changeKind'], AllocationMoveKind> = {
  created: 'created',
  imported: 'created',
  changed: 'changed',
  split: 'split',
  shifted: 'shifted',
  reflowed: 'shifted',
  trimmed: 'changed',
  joined: 'joined',
  removed: 'removed',
};

const subjectOf = (w: AllocationWrite): EffortAllocation => {
  const subject = w.after ?? w.before;
  if (subject === null) throw new Error(`write of ${w.allocationId} has neither side`);
  return subject;
};

/**
 * OpenAPI `AllocationMove` (D-04–D-06, D-09, D-17): one allocation a save writes. Saves move only
 * the person's work, so no leave type shows. A planner sees it in full; for an owner who may not see
 * their employment end the application has already cut the writes at it (own-schedule-editing
 * AC-10, `writesUntil`).
 */
const moveDto =
  (refs: Refs) =>
  (w: AllocationWrite): AllocationMoveEncoded => {
    const subject = subjectOf(w);
    return {
      allocationId: w.allocationId,
      kind: MOVE_KIND[w.history.changeKind],
      project: workProjectRef(refs.project(subject.projectId)),
      title: subject.kind === 'work' ? subject.title : null,
      ...(subject.kind === 'work' && subject.byClock ? { byClock: true } : {}),
      before: w.before === null ? null : spanOf(w.before),
      after: w.after === null ? null : spanOf(w.after),
      touchesPast: w.touchesPast,
      overflow: w.overflow,
    };
  };

/** The projects a list of writes names, for `withRefs`. */
export const projectsOfWrites = (writes: ReadonlyArray<AllocationWrite>): ProjectId[] =>
  writes.map((w) => subjectOf(w).projectId);

/** A save's answer before encoding: the saved allocation as the writer sees it, and what else moved. */
export interface SaveAnswer {
  readonly allocation: AllocationView;
  readonly shifted: ReadonlyArray<AllocationWrite>;
}

/** OpenAPI `AllocationSaveResult` (AC-03–AC-05). */
export const presentSaveResult = ({ value, refs }: WithRefs<SaveAnswer>) => {
  const encoded: AllocationSaveResultEncoded = {
    allocation: presentAllocation({ value: value.allocation, refs }),
    shifted: value.shifted.map(moveDto(refs)),
  };
  // Checked against the contract like every other answer.
  return Schema.encodeSync(AllocationSaveResultDto)(
    Schema.decodeSync(AllocationSaveResultDto)(encoded),
  );
};

/** OpenAPI `AllocationRemovalResult` (AC-05). */
export const presentRemovalResult = ({ value, refs }: WithRefs<AllocationRemoved>) => {
  const encoded: AllocationRemovalResultEncoded = {
    allocationId: value.allocationId,
    shifted: value.shifted.map(moveDto(refs)),
  };
  return Schema.encodeSync(AllocationRemovalResultDto)(
    Schema.decodeSync(AllocationRemovalResultDto)(encoded),
  );
};

/**
 * `removeAllocation` query → what the removal takes (D-21, AC-24): `scope=split` with the parts the
 * dialog listed and their versions (ruling 2026-12-09); otherwise the one allocation.
 */
export const removalScopeFrom = (query: AllocationTermsRemovalQuery): RemovalScope =>
  query.scope === 'split' && query.parts !== undefined
    ? {
        kind: 'split',
        parts: query.parts.map((part) => ({
          id: AllocationId.make(part.allocationId),
          version: part.version,
        })),
      }
    : { kind: 'allocation' };

/** OpenAPI `AllocationSplitParts` (schedule-effort-allocations D-21, AC-24). */
export const presentSplitParts = (value: SplitParts) => {
  const encoded: AllocationSplitPartsEncoded = {
    allocationId: value.allocationId,
    parts: value.parts.map((part) => ({
      allocationId: part.id,
      version: part.version,
      ...spanOf(part),
      estimateMinutes: part.estimateMinutes,
    })),
  };
  return Schema.encodeSync(AllocationSplitPartsDto)(
    Schema.decodeSync(AllocationSplitPartsDto)(encoded),
  );
};

/**
 * D-09, D-10, AC-06: every allocation the save would write, past ones included, the edited one
 * first; nothing was saved until the request is re-sent with `confirmPast: true`.
 */
export const pastChangeNeedsConfirmation = ({
  value,
  refs,
}: WithRefs<PastChangeNeedsConfirmation>) => {
  const move = moveDto(refs);
  const details: PastChangeNeedsConfirmationEncoded = {
    affected: [move(value.affected[0]), ...value.affected.slice(1).map(move)],
  };
  const count = value.affected.length;
  return new ConfirmationRequired({
    message:
      count === 1
        ? 'This change touches days before today; confirm to save it'
        : `This change touches days before today and moves ${count} allocations; confirm to save it`,
    code: SchedulingErrorCodes.pastChangeNeedsConfirmation,
    details,
  });
};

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
      beforeSpan: item.beforeSpan,
      afterSpan: item.afterSpan,
      splitOf: item.splitOf,
      joinedInto: item.joinedInto,
      changedBy: userRef(refs.user(item.changedBy)),
      createdAt: item.changedAt,
    })),
  });

/** AC-07b, schedule-effort-allocations AC-17: the current values and who changed them; nothing was saved. */
export const allocationVersionConflict = (current: WithRefs<AllocationView>) => {
  const dto = presentAllocation(current);
  const details: AllocationTermsConflictDetailsEncoded = { current: dto };
  return new Conflict({
    message: `${dto.lastChangedBy.name} changed this allocation meanwhile`,
    code: SchedulingErrorCodes.versionConflict,
    details,
  });
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Every scheduling failure that maps without looking anything up. */
export type SchedulingError =
  | BoardWindowOutOfRange
  | FreeListQueryInvalid
  | NotSetUpAsResource
  | AllocationNotFound
  | AllocationRulesBroken
  | AllocationTermsRulesBroken
  | ProjectClosed
  | EmployeeRecordNotFound
  | ProjectNotFound
  | ImportPermissionsMissing
  | ImportFileInvalid
  | ImportProblemRows
  | ImportAlreadyCompleted
  | ImportConfirmationRequired
  | TimeEntryRulesBroken
  | TimeEntryNotFound
  | TimeEntryVersionConflict
  | TimeOnLeave
  | AllocationHasLoggedTime;

const SCHEDULING_ERROR_TAGS: ReadonlySet<string> = new Set<SchedulingError['_tag']>([
  'BoardWindowOutOfRange',
  'FreeListQueryInvalid',
  'NotSetUpAsResource',
  'AllocationNotFound',
  'AllocationRulesBroken',
  'AllocationTermsRulesBroken',
  'ProjectClosed',
  'EmployeeRecordNotFound',
  'ProjectNotFound',
  'ImportPermissionsMissing',
  'ImportFileInvalid',
  'ImportProblemRows',
  'ImportAlreadyCompleted',
  'ImportConfirmationRequired',
  'TimeEntryRulesBroken',
  'TimeEntryNotFound',
  'TimeEntryVersionConflict',
  'TimeOnLeave',
  'AllocationHasLoggedTime',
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

/** The code and message of a start + estimate save's broken rules, most fundamental first. */
const termsRuleAnswer = (
  rules: ReadonlyArray<AllocationTermsRule>,
  lastBookableDate: string | null,
): { readonly code: string; readonly message: string } => {
  const has = (rule: AllocationTermsRule) => rules.includes(rule);
  const last =
    lastBookableDate === null ? '' : `; the last date it can start is ${lastBookableDate}`;
  if (has('work_on_leave_project'))
    return {
      code: SchedulingErrorCodes.invalidAllocation,
      message: 'Work cannot be booked on a leave-type project; book it as leave',
    };
  if (has('detach_day_not_in_booking'))
    return {
      code: SchedulingErrorCodes.invalidAllocation,
      message: 'Only a day of a booking that runs over several days can be detached',
    };
  if (has('end_date_on_work'))
    return {
      code: SchedulingErrorCodes.invalidAllocation,
      message: "A work allocation's end follows from its start and estimate; change the estimate",
    };
  if (
    has('start_off_quarter_hour') ||
    has('estimate_off_quarter_hour') ||
    has('estimate_not_positive')
  )
    return {
      code: SchedulingErrorCodes.invalidAllocation,
      message: 'Starts and estimates go in 15-minute steps, and the estimate must be above 0',
    };
  if (has('title_blank') || has('title_too_long'))
    return {
      code: SchedulingErrorCodes.invalidAllocation,
      message: 'A title has 1 to 200 characters',
    };
  if (has('outside_employment_period'))
    return {
      code: SchedulingErrorCodes.outsideEmploymentPeriod,
      message: `The allocation starts outside the resource's employment period${last}`,
    };
  return {
    code: SchedulingErrorCodes.pastProjectCloseDate,
    message: `The allocation starts after the project's close date${last}`,
  };
};

/** Schedule-effort-allocations ADR-0001: every rule a start + estimate work save breaks. */
const allocationTermsRulesBroken = ({ rules, lastBookableDate }: AllocationTermsRulesBroken) => {
  const details: AllocationTermsRuleViolations = {
    rules,
    ...(lastBookableDate === null ? {} : { lastBookableDate }),
  };
  return new Invalid({ ...termsRuleAnswer(rules, lastBookableDate), details });
};

/** One sentence for the first broken time rule (planner-tracker D-09). */
const timeEntryMessage = (rule: TimeEntryRulesBroken['rules'][number]): string => {
  switch (rule) {
    case 'end_not_after_start':
      return 'The end must be after the start';
    case 'in_the_future':
      return 'Time cannot be logged in the future';
    case 'overlaps_logged_time':
      return 'This time is already logged on other work';
    case 'not_whole_minutes':
      return 'Time is logged in whole minutes';
  }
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
    case 'AllocationTermsRulesBroken':
      return allocationTermsRulesBroken(error);
    case 'TimeEntryRulesBroken': {
      const details: TimeEntryRuleViolations = { rules: error.rules };
      return new Invalid({
        message: timeEntryMessage(error.rules[0]),
        code: SchedulingErrorCodes.invalidTimeEntry,
        details,
      });
    }
    case 'TimeEntryNotFound':
      return new NotFound({
        resource: 'Time entry',
        id: error.timeEntryId,
        code: SchedulingErrorCodes.timeEntryNotFound,
      });
    case 'TimeEntryVersionConflict':
      return new Conflict({
        message: 'The logged time was changed meanwhile; open it again',
        code: SchedulingErrorCodes.versionConflict,
      });
    case 'TimeOnLeave':
      return new Invalid({
        message: 'Leave holds no work, so no time is logged on it',
        code: SchedulingErrorCodes.timeOnLeave,
      });
    case 'AllocationHasLoggedTime':
      return new Conflict({
        message: 'The allocation has logged time, so it stays; remove its logged time first',
        code: SchedulingErrorCodes.hasLoggedTime,
      });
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
        rows: error.rows,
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

/**
 * OpenAPI `GestureStepRefusal`: what the drop would answer at this step. Only a closed project and
 * the period rules of the edited start (or the leave's days) refuse a listed position.
 */
const gestureRefusalDto = (reason: GestureRefusal): GestureStepRefusal => {
  if (reason._tag === 'ProjectClosed') {
    return { code: SchedulingErrorCodes.projectClosed, rules: [], lastBookableDate: null };
  }
  const rules = reason.rules as ReadonlyArray<GestureStepRefusal['rules'][number]>;
  return {
    code: rules.includes('outside_employment_period')
      ? SchedulingErrorCodes.outsideEmploymentPeriod
      : SchedulingErrorCodes.pastProjectCloseDate,
    rules,
    lastBookableDate: reason.lastBookableDate,
  };
};

/**
 * OpenAPI `GestureStepTable` (ADR-0003; AC-06, AC-08–AC-10). `shifted` is what the save would
 * answer, except that a part a split would create has no id yet (`allocationId` null).
 */
export const presentGestureOutcomes = ({ value: table, refs }: WithRefs<GestureOutcomeTable>) => {
  const move = moveDto(refs);
  return Schema.encodeSync(GestureStepTableDto)({
    allocationId: table.allocationId,
    version: table.version,
    kind: table.kind,
    scale: table.scale,
    from: table.from,
    to: table.to,
    positions: table.positions.map((position) => ({
      steps: position.steps,
      startsAt: position.start,
      endsAt: position.end,
      estimateMinutes: position.estimateMinutes,
      shifted: position.shifted.map((w) => ({
        ...move(w),
        allocationId: w.before === null ? null : w.allocationId,
      })),
      touchesPast: position.touchesPast,
      overflow: position.overflow,
      refusal: position.refusal === null ? null : gestureRefusalDto(position.refusal),
      ...(position.byClock ? { byClock: true as const } : {}),
    })),
  });
};

/**
 * OpenAPI `LayoutPreview` (AC-01): what saving the form would do. `allocationId` is null for a
 * neighbour the save would create (a split part), as in the gesture table.
 */
export const presentLayoutPreview = ({ value: preview, refs }: WithRefs<LayoutPreview>) => {
  const move = moveDto(refs);
  return Schema.encodeSync(LayoutPreviewDto)({
    startsAt: preview.start,
    endsAt: preview.end,
    estimateMinutes: preview.estimateMinutes ?? 0,
    shifted: preview.shifted.map((w) => ({
      ...move(w),
      allocationId: w.before === null ? null : w.allocationId,
    })),
    touchesPast: preview.touchesPast,
    overflow: preview.overflow,
    ...(preview.byClock ? { byClock: true as const } : {}),
  });
};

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

/** OpenAPI `TimeLog` (planner-tracker D-09): an allocation's logged time. */
export const presentTimeLog = (log: TimeLog) =>
  Schema.encodeSync(TimeLogDto)({
    allocationId: log.allocationId,
    loggedMinutes: log.loggedMinutes,
    runningSince: log.runningSince,
    entries: log.entries.map(({ entry }) => ({
      id: entry.id,
      startsAt: entry.start,
      endsAt: entry.end,
      version: entry.version,
    })),
  });
