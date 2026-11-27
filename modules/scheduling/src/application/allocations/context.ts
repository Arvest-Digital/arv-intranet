import { Actor, CurrentActor, type EmployeeId, type ProjectId, Unauthenticated } from '@arv/kernel';
import { OrgApi, type ResourceTerms } from '@arv/org';
import { type ProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { AllocationId, BookingContext, IsoDate } from '../../domain/allocation';
import { addDays, type EmploymentTerms, type Holidays, isoWeekStart } from '../../domain/capacity';
import {
  EmployeeRecordNotFound,
  type OverbookedDay,
  type OverbookedWeekOfSave,
  OverbookingConfirmationRequired,
  ProjectNotFound,
  type TimeOverlapOfSave,
  type WorkOnLeaveDays,
} from '../../domain/errors';
import type { AllocationImpact } from '../../domain/overbooking';
import type { ResourceSchedule } from '../../domain/weekly-figures';
import { type AllocationInWindow, AllocationRepository } from '../ports';

/** The signed-in user a write is stamped with («last changed by», AC-07). */
export const changedBy = Effect.flatMap(
  CurrentActor,
  Actor.$match({
    Anonymous: () => Effect.fail(new Unauthenticated({})),
    User: ({ id }) => Effect.succeed(id),
  }),
);

/** The project, read through the projects facade; unknown → `ProjectNotFound`. */
export const loadProject = (projectId: ProjectId) =>
  Effect.flatMap(ProjectsApi, (projects) => projects.get(projectId)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new ProjectNotFound({ projectId })),
        onSome: (project) => Effect.succeed<ProjectInfo>(project),
      }),
    ),
  );

/** Every whole ISO week (Monday to Sunday) that `dates` touch. */
export const weeksAround = (dates: ReadonlyArray<IsoDate>) => {
  const sorted = [...dates].sort();
  const first = sorted[0] as IsoDate;
  const last = sorted[sorted.length - 1] as IsoDate;
  return { from: isoWeekStart(first), to: addDays(isoWeekStart(last), 6) };
};

/** The terms capacity is computed from, out of a resource the org facade handed over. */
export const termsOf = (resource: ResourceTerms): EmploymentTerms => ({
  contractMinutes: resource.contractMinutes,
  workingDays: resource.workingDays,
  employmentStart: resource.employmentStart,
  employmentEnd: resource.employmentEnd,
});

/** A resource as an allocation command checks it: its terms and the holidays of the window. */
export interface ResourceFacts {
  readonly resource: ResourceTerms;
  readonly terms: EmploymentTerms;
  readonly holidays: Holidays;
}

/**
 * The resource's employment terms and the public holidays in `window`, through the org facade;
 * an unknown resource → `EmployeeRecordNotFound`.
 */
export const loadResource = (employeeId: EmployeeId, window: { from: IsoDate; to: IsoDate }) =>
  Effect.gen(function* () {
    const org = yield* OrgApi;
    const { resources, holidays } = yield* org.employmentTerms([employeeId], window);
    const resource = resources.find((r) => r.employeeId === employeeId);
    if (resource === undefined) return yield* new EmployeeRecordNotFound({ employeeId });
    const facts: ResourceFacts = {
      resource,
      terms: termsOf(resource),
      holidays: new Set(holidays.map((h) => h.holidayDate)),
    };
    return facts;
  });

/** What the domain checks a booking against (AC-09, AC-09b, AC-13, AC-25). */
export const bookingContext = (
  today: IsoDate,
  facts: ResourceFacts,
  project: ProjectInfo,
): BookingContext => ({
  today,
  employment: { startsOn: facts.terms.employmentStart, endsOn: facts.terms.employmentEnd },
  projectCloseDate: project.closeDate,
});

/** An allocation as the overbooking check sees it; `id` is null for one not created yet. */
export interface PlannedAllocation {
  readonly id: AllocationId | null;
  readonly projectId: ProjectId;
  readonly segments: AllocationInWindow['segments'];
}

/**
 * The resource's schedule over `window`: its terms and its allocations there, without `exceptId`
 * (the allocation being changed).
 */
export const loadSchedule = (
  employeeId: EmployeeId,
  window: { from: IsoDate; to: IsoDate },
  facts: ResourceFacts,
  exceptId: AllocationId | null,
) =>
  Effect.gen(function* () {
    const allocations = yield* AllocationRepository;
    const inWindow = yield* allocations.listInWindow(window, { employeeIds: [employeeId] });
    const schedule: ResourceSchedule<PlannedAllocation> = {
      terms: facts.terms,
      allocations: inWindow.filter((a) => a.id !== exceptId),
    };
    return schedule;
  });

/** An impact's lists as the confirmation error and the gesture outcome table name them, in exact ticks. */
export interface ImpactDetails {
  readonly overbookedDays: ReadonlyArray<OverbookedDay>;
  readonly overbookedWeeks: ReadonlyArray<OverbookedWeekOfSave>;
  readonly workOnLeaveDays: ReadonlyArray<WorkOnLeaveDays>;
  readonly timeOverlaps: ReadonlyArray<TimeOverlapOfSave>;
}

/** The impact with each allocation named by id and project (AC-10, AC-15, schedule-daily-view AC-06, AC-25). */
export const impactDetails = (
  impact: AllocationImpact<Pick<PlannedAllocation, 'id' | 'projectId' | 'segments'>>,
): ImpactDetails => ({
  overbookedDays: impact.overbookedDays.map(
    (day): OverbookedDay => ({
      date: day.date,
      capacity: day.capacity,
      allocated: day.allocated,
      over: day.over,
    }),
  ),
  overbookedWeeks: impact.overbookedWeeks.map(
    (week): OverbookedWeekOfSave => ({
      weekStart: week.weekStart,
      capacity: week.capacity,
      allocated: week.allocated,
      over: week.over,
      overbookedDays: week.overbookedDays,
      change: week.change,
    }),
  ),
  workOnLeaveDays: impact.workOnLeaveDays.map(
    ({ allocation, days }): WorkOnLeaveDays => ({
      allocationId: allocation.id,
      projectId: allocation.projectId,
      days: days as [IsoDate, ...IsoDate[]],
    }),
  ),
  timeOverlaps: impact.timeOverlaps.map(
    (overlap): TimeOverlapOfSave => ({
      date: overlap.date,
      startMinute: overlap.startMinute,
      endMinute: overlap.endMinute,
      allocations: [
        { allocationId: overlap.allocations[0].id, projectId: overlap.allocations[0].projectId },
        { allocationId: overlap.allocations[1].id, projectId: overlap.allocations[1].projectId },
      ],
    }),
  ),
});

/** Nothing made worse: saves without a confirmation (AC-08). */
export const isEmptyImpact = (impact: AllocationImpact<PlannedAllocation>): boolean =>
  impact.overbookedDays.length === 0 &&
  impact.overbookedWeeks.length === 0 &&
  impact.workOnLeaveDays.length === 0 &&
  impact.timeOverlaps.length === 0;

/**
 * AC-10, AC-15, schedule-daily-view AC-06, AC-25: fails `OverbookingConfirmationRequired` when the
 * impact is not empty, unless the user confirmed — also when only a day is made worse while its
 * week stays within capacity, or only a time overlap is created or lengthened. The confirmed request has recomputed it on fresh data (ADR-0010).
 */
export const requireConfirmation = (
  impact: AllocationImpact<PlannedAllocation>,
  confirm: boolean | undefined,
): Effect.Effect<void, OverbookingConfirmationRequired> =>
  confirm === true || isEmptyImpact(impact)
    ? Effect.void
    : Effect.fail(new OverbookingConfirmationRequired(impactDetails(impact)));
