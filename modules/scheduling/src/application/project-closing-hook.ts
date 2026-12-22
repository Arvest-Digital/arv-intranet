import { type ProjectId, Today, type UserId } from '@arv/kernel';
import { OrgApi } from '@arv/org';
import {
  type ClosingAllocation,
  type ClosingImpact,
  ProjectClosingHook,
  type ProjectsApi,
} from '@arv/projects';
import { Effect, Either, Layer, Option } from 'effect';
import { addDays, type IsoDate } from '../domain/allocation';
import { type AllocationWrite, trimAt, type WorkAllocation } from '../domain/effort-allocation';
import { loadEventQueues, storeEventWrites } from './allocations/events';
import {
  type AllocationHistoryRepository,
  AllocationRepository,
  type TimeEntryRepository,
} from './ports';

/** An allocation of the closing project and what the close does to it. */
interface Trim {
  readonly allocation: WorkAllocation;
  readonly write: AllocationWrite;
}

/**
 * The project's work running past `closeDate`, each with what `trimAt` makes of it: its estimate
 * cut at the close date (`trimmed`) or removed when nothing is left (`removed`, D-17). By person,
 * then start. The chain behind a cut allocation is not pulled back: other projects' work stays
 * where it is (T09 ruling). `trimAt` refuses a close date before today; projects checks that
 * first, so it is a defect. Read under the people's locks when `lock`.
 */
const trimsFor = (projectId: ProjectId, closeDate: IsoDate, lock: boolean) =>
  Effect.gen(function* () {
    const today = yield* (yield* Today).date;
    const employeeIds = yield* (yield* AllocationRepository).employeesWithWorkFrom(
      addDays(closeDate, 1),
      { projectId },
    );
    const queues = yield* loadEventQueues(employeeIds, today, lock);
    const trims: Trim[] = [];
    for (const person of queues.people) {
      for (const allocation of person.work) {
        if (allocation.projectId !== projectId) continue;
        const cut = trimAt(allocation, closeDate, { today });
        if (Either.isLeft(cut)) return yield* Effect.die(cut.left);
        if (Option.isSome(cut.right)) trims.push({ allocation, write: cut.right.value });
      }
    }
    return trims;
  });

/**
 * Critical flow 2, AC-25: what closing `projectId` on `closeDate` would do — the allocations whose
 * estimate will be cut at the close date and those that will be removed, each with its person and
 * current dates. Read-only.
 */
export const previewProjectClose = (projectId: ProjectId, closeDate: IsoDate) =>
  Effect.gen(function* () {
    const trims = yield* trimsFor(projectId, closeDate, false);
    if (trims.length === 0) return { endingAtCloseDate: [], removed: [] } as ClosingImpact;
    const org = yield* OrgApi;

    const employeeIds = [...new Set(trims.map((t) => t.allocation.employeeId))];
    const { resources } = yield* org.employmentTerms(employeeIds, {
      from: closeDate,
      to: closeDate,
    });
    const teamIds = [...new Set(resources.flatMap((r) => (r.teamId === null ? [] : [r.teamId])))];
    const teams = yield* org.teamsByIds(teamIds);

    const toClosing = ({ allocation }: Trim): ClosingAllocation => {
      const resource = resources.find((r) => r.employeeId === allocation.employeeId);
      const team = teams.find((t) => t.id === resource?.teamId);
      return {
        allocationId: allocation.id,
        employee: {
          id: allocation.employeeId,
          // Employee records are never deleted (no FK across modules), so this is a fallback only.
          fullName: resource?.fullName ?? '',
          team: team === undefined ? null : { id: team.id, name: team.name },
        },
        startsOn: allocation.startsOn,
        endsOn: allocation.pieces[allocation.pieces.length - 1]?.date ?? allocation.startsOn,
      };
    };
    const isRemoval = (t: Trim) => t.write.after === null;
    const impact: ClosingImpact = {
      endingAtCloseDate: trims.filter((t) => !isRemoval(t)).map(toClosing),
      removed: trims.filter(isRemoval).map(toClosing),
    };
    return impact;
  });

/**
 * Critical flow 2, AC-25, AC-16, schedule-effort-allocations D-17, AC-08: under the locks of the
 * people with work of the project past `closeDate`, cuts each such estimate at the close date
 * (`trimmed`) or removes it when nothing is left (`removed`), history attributed to `closedBy`.
 * Opens no transaction of its own: called inside the close's `UnitOfWork` (ADR-0006), it commits
 * or rolls back with the close date.
 */
export const applyProjectClose = (projectId: ProjectId, closeDate: IsoDate, closedBy: UserId) =>
  Effect.gen(function* () {
    const trims = yield* trimsFor(projectId, closeDate, true);
    yield* storeEventWrites(
      trims.map((t) => t.write),
      closedBy,
    );
  });

/**
 * Scheduling's `ProjectClosingHook` for projects (ADR-0007), wired by the host. Captures the
 * repositories, the org and projects facades and `Today` when built, so the port's methods need
 * nothing; their reads and writes join the caller's open `UnitOfWork`.
 */
export const ProjectClosingHookLive = Layer.effect(
  ProjectClosingHook,
  Effect.gen(function* () {
    const context = yield* Effect.context<
      | AllocationRepository
      | AllocationHistoryRepository
      | TimeEntryRepository
      | OrgApi
      | ProjectsApi
      | Today
    >();
    return {
      preview: (projectId, closeDate) =>
        previewProjectClose(projectId, closeDate).pipe(Effect.provide(context)),
      apply: (projectId, closeDate, closedBy) =>
        applyProjectClose(projectId, closeDate, closedBy).pipe(Effect.provide(context)),
    };
  }),
);
