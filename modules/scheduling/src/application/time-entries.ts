import { type EmployeeId, Today } from '@arv/kernel';
import { Effect, Option } from 'effect';
import type { AllocationId } from '../domain/allocation';
import {
  AllocationNotFound,
  ProjectClosed,
  TimeEntryNotFound,
  TimeEntryRulesBroken,
  TimeOnLeave,
} from '../domain/errors';
import type { Instant } from '../domain/layout';
import {
  before,
  runningOf,
  spanRules,
  startTimer as startTimerAt,
  stopAt,
  summaryOf,
  type TimeEntry,
  type TimeEntryId,
  type TimeEntryRule,
} from '../domain/time-entry';
import { changedBy, loadProject } from './allocations/context';
import { inUnitOfWork } from './allocations/queue';
import { getAllocation } from './get-allocation';
import { AllocationRepository, type StoredTimeEntry, TimeEntryRepository } from './ports';
import { requireAllocationWriter, requireOwnWork } from './viewer';

// Logged time, the fact (planner-tracker D-09, stage 5): kept apart from the plan. The person and
// planners log it (the same writers as the plan); everyone who may open the allocation sees it.
// Every write runs in one unit of work under the person's lock, so the domain's checks (no shared
// time, one running timer) hold on what was read.

/** An allocation's logged time: its entries, the minutes of the closed ones and the running timer. */
export interface TimeLog {
  readonly allocationId: AllocationId;
  readonly loggedMinutes: number;
  readonly runningSince: Instant | null;
  readonly entries: ReadonlyArray<StoredTimeEntry>;
}

const logOf = (allocationId: AllocationId) =>
  Effect.gen(function* () {
    const entries = yield* (yield* TimeEntryRepository).listForAllocation(allocationId);
    const summary = summaryOf(entries.map((e) => e.entry));
    const log: TimeLog = { allocationId, ...summary, entries };
    return log;
  });

/**
 * The allocation's logged time, for whoever may open the allocation: `getAllocation`'s own check
 * and redaction (one wholly after an employment end the viewer may not see is not found, AC-22).
 */
export const listTimeEntries = (allocationId: AllocationId) =>
  Effect.gen(function* () {
    yield* getAllocation(allocationId);
    return yield* logOf(allocationId);
  });

/**
 * The write prelude: the writer may change this work (a planner, or the person on their own
 * work), it exists, is work, and its project is open; then, in one unit of work under the person's
 * lock, `write` gets the person's entries and now.
 */
const withPersonEntries = <A, E, R>(
  allocationId: AllocationId,
  write: (context: {
    readonly employeeId: EmployeeId;
    readonly entries: ReadonlyArray<TimeEntry>;
    readonly now: Instant;
    readonly actor: Parameters<TimeEntryRepository['Type']['insert']>[1];
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const writer = yield* requireAllocationWriter;
    const actor = yield* changedBy;
    const allocations = yield* AllocationRepository;
    const found = yield* allocations.findAllocation(allocationId);
    yield* requireOwnWork(writer, found);
    if (Option.isNone(found)) return yield* new AllocationNotFound({ allocationId });
    const allocation = found.value.allocation;
    if (allocation.kind !== 'work') return yield* new TimeOnLeave({ allocationId });
    const today = yield* (yield* Today).date;
    const project = yield* loadProject(allocation.projectId);
    if (project.closeDate !== null && project.closeDate < today) {
      return yield* new ProjectClosed({ projectId: project.id, closeDate: project.closeDate });
    }
    return yield* inUnitOfWork(
      Effect.gen(function* () {
        yield* allocations.lockEmployee(allocation.employeeId);
        const entries = yield* (yield* TimeEntryRepository).listForEmployee(allocation.employeeId);
        const now = yield* (yield* Today).now;
        yield* write({ employeeId: allocation.employeeId, entries, now, actor });
        return yield* logOf(allocationId);
      }),
    );
  });

const refuse = (rules: ReadonlyArray<TimeEntryRule>) =>
  rules.length === 0
    ? Effect.void
    : Effect.fail(
        new TimeEntryRulesBroken({ rules: rules as [TimeEntryRule, ...TimeEntryRule[]] }),
      );

/** Logs a span of clock time on the allocation (D-09). */
export const logTime = (
  allocationId: AllocationId,
  span: { readonly start: Instant; readonly end: Instant },
) =>
  withPersonEntries(allocationId, ({ employeeId, entries, now, actor }) =>
    Effect.gen(function* () {
      yield* refuse(spanRules(span.start, span.end, now, entries));
      yield* (yield* TimeEntryRepository).insert(
        { allocationId, employeeId, start: span.start, end: span.end },
        actor,
      );
    }),
  );

/**
 * «+30m / +1h» once time is logged (D-09: the quick actions log fact): `minutes` ending now. The
 * person's running timer, if any, is stopped at the span's start first, so the two never share time.
 */
export const logTimeUntilNow = (allocationId: AllocationId, minutes: number) =>
  withPersonEntries(allocationId, ({ employeeId, entries, now, actor }) =>
    Effect.gen(function* () {
      const repository = yield* TimeEntryRepository;
      const start = before(now, minutes);
      const running = runningOf(entries);
      const others = entries.filter((e) => e !== running);
      if (running !== null) yield* applyStop(stopAt(running, start), actor);
      const stopped = running === null ? [] : [{ ...running, end: start } satisfies TimeEntry];
      yield* refuse(spanRules(start, now, now, [...others, ...stopped]));
      yield* repository.insert({ allocationId, employeeId, start, end: now }, actor);
    }),
  );

const applyStop = (
  stop: ReturnType<typeof stopAt>,
  actor: Parameters<TimeEntryRepository['Type']['insert']>[1],
) =>
  Effect.flatMap(TimeEntryRepository, (repository) =>
    (stop.kind === 'close'
      ? repository.update(
          stop.entry.id,
          stop.entry.version,
          { start: stop.entry.start, end: stop.end },
          actor,
        )
      : repository.delete(stop.entry.id, stop.entry.version)
    ).pipe(
      // Read under the person's lock in this unit of work: a miss is a defect.
      Effect.catchTags({ TimeEntryVersionConflict: Effect.die, TimeEntryNotFound: Effect.die }),
      Effect.asVoid,
    ),
  );

/** Starts a timer on the allocation at now; the person's running timer stops there first (D-09). */
export const startTimer = (allocationId: AllocationId) =>
  withPersonEntries(allocationId, ({ employeeId, entries, now, actor }) =>
    Effect.gen(function* () {
      const { stop, start } = startTimerAt(entries, now);
      if (stop !== null) yield* applyStop(stop, actor);
      yield* (yield* TimeEntryRepository).insert(
        { allocationId, employeeId, start, end: null },
        actor,
      );
    }),
  );

/**
 * Stops the person's timer at now (D-09; «Done now» once time is logged). Nothing runs on this
 * allocation → `TimeEntryNotFound`.
 */
export const stopTimer = (allocationId: AllocationId) =>
  withPersonEntries(allocationId, ({ entries, now, actor }) =>
    Effect.gen(function* () {
      const running = runningOf(entries);
      if (running === null || running.allocationId !== allocationId) {
        return yield* new TimeEntryNotFound({ timeEntryId: 'running' });
      }
      yield* applyStop(stopAt(running, now), actor);
    }),
  );

/** The entry and its allocation, for a change or removal by entry id. */
const entryOf = (id: TimeEntryId) =>
  Effect.flatMap(TimeEntryRepository, (repository) => repository.find(id)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new TimeEntryNotFound({ timeEntryId: id })),
        onSome: Effect.succeed,
      }),
    ),
  );

/** Changes a logged span; a running timer keeps running from its new start (`end` null). */
export const changeTimeEntry = (
  id: TimeEntryId,
  change: { readonly version: number; readonly start: Instant; readonly end: Instant | null },
) =>
  Effect.gen(function* () {
    const entry = yield* entryOf(id);
    return yield* withPersonEntries(entry.allocationId as AllocationId, ({ entries, now, actor }) =>
      Effect.gen(function* () {
        const others = entries.filter((e) => e.id !== id);
        yield* refuse(spanRules(change.start, change.end ?? now, now, others));
        yield* (yield* TimeEntryRepository).update(
          id,
          change.version,
          { start: change.start, end: change.end },
          actor,
        );
      }),
    );
  });

/** Removes a logged span or a running timer. */
export const removeTimeEntry = (id: TimeEntryId, version: number) =>
  Effect.gen(function* () {
    const entry = yield* entryOf(id);
    return yield* withPersonEntries(entry.allocationId as AllocationId, () =>
      Effect.flatMap(TimeEntryRepository, (repository) => repository.delete(id, version)),
    );
  });
