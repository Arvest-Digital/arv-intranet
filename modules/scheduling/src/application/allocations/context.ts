import { Actor, CurrentActor, type EmployeeId, type ProjectId, Unauthenticated } from '@arv/kernel';
import { OrgApi, type ResourceTerms } from '@arv/org';
import { type ProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { BookingContext, IsoDate } from '../../domain/allocation';
import {
  addDays,
  type EmploymentTerms,
  type Holidays,
  isoWeekStart,
  type ScheduleTerms,
} from '../../domain/capacity';
import { EmployeeRecordNotFound, ProjectNotFound } from '../../domain/errors';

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

/**
 * The terms capacity is computed from, out of a resource the org facade handed over, with the
 * reserve overbooking is judged with (working-day-lunch ADR-0001 C2).
 */
export const termsOf = (resource: ResourceTerms): ScheduleTerms => ({
  contractMinutes: resource.contractMinutes,
  workingDays: resource.workingDays,
  employmentStart: resource.employmentStart,
  employmentEnd: resource.employmentEnd,
  reserveMinutes: resource.reserveMinutes,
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
