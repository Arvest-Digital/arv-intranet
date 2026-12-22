import { type EmployeeId, UnitOfWork, type UserId } from '@arv/kernel';
import { OrgApi, type ResourceTerms } from '@arv/org';
import { type ProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { AllocationId, IsoDate } from '../../domain/allocation';
import { addDays } from '../../domain/capacity';
import {
  type Allocation,
  type AllocationWrite,
  type LeaveAllocation,
  type LeaveContext,
  type QueueContext,
  type QueueUpdate,
  recalculateQueue,
  type WorkAllocation,
} from '../../domain/effort-allocation';
import { EmployeeRecordNotFound } from '../../domain/errors';
import type { ImportQueue } from '../../domain/import-queue';
import type { WorkCalendar } from '../../domain/work-calendar';
import { PastChangeNeedsConfirmation } from '../errors';
import { newAllocationId } from '../new-id';
import {
  AllocationHistoryRepository,
  AllocationRepository,
  type StoredEffortAllocation,
  TimeEntryRepository,
} from '../ports';
import { termsOf } from './context';

/**
 * How far past the latest date a save touches the public holidays are read. A ripple or reflow
 * lays work out from where the queue ends; two years covers any realistic queue, and a holiday
 * further out only matters once a later save lays work out there and reads it then.
 */
export const HOLIDAY_HORIZON_DAYS = 2 * 366;

/**
 * One person's allocations as a save sees them, read under the person's lock (BRIEF §3
 * «Concurrency», AC-17), with what the aggregate checks and lays them out against.
 */
export interface PersonQueue {
  readonly employeeId: EmployeeId;
  readonly today: IsoDate;
  readonly resource: ResourceTerms;
  /** Every allocation of the person, work and leave, by start. */
  readonly all: ReadonlyArray<Allocation>;
  /** The work queue, by start (D-04). */
  readonly work: ReadonlyArray<WorkAllocation>;
  readonly leave: ReadonlyArray<LeaveAllocation>;
  /** The queue's projects and the ones the caller named. */
  readonly projects: ReadonlyMap<string, ProjectInfo>;
  /** The work calendar with the leave as stored. */
  readonly calendar: WorkCalendar;
  /** The work calendar with `leave` instead of the stored leave (leave saves, D-11). */
  readonly calendarWith: (leave: ReadonlyArray<LeaveAllocation>) => WorkCalendar;
  /** The aggregate's context over `calendar` (default: the stored leave). */
  readonly context: (calendar?: WorkCalendar) => QueueContext;
  /** What a leave command checks on `project`. */
  readonly leaveContext: (project: ProjectInfo) => LeaveContext;
}

/** Every day `leave` covers. */
export const leaveDaysOf = (leave: ReadonlyArray<LeaveAllocation>): ReadonlySet<IsoDate> => {
  const days = new Set<IsoDate>();
  for (const l of leave) {
    for (let d = l.startsOn; d <= l.endsOn; d = addDays(d, 1)) days.add(d);
  }
  return days;
};

/**
 * Takes the person's lock, then reads their queue as `readQueue` does. Must run inside the save's
 * `UnitOfWork`, so the lock holds until it commits or rolls back.
 */
export const loadQueue = (
  employeeId: EmployeeId,
  today: IsoDate,
  dates: ReadonlyArray<IsoDate>,
  projects: ReadonlyArray<ProjectInfo> = [],
) =>
  Effect.flatMap(AllocationRepository, (repository) => repository.lockEmployee(employeeId)).pipe(
    Effect.zipRight(readQueue(employeeId, today, dates, projects)),
  );

/**
 * Reads the person's queue, their terms and the public holidays from the earliest date the queue
 * or the save touches (`dates`) to two years past the latest, and the close dates of the queue's
 * projects and of `projects`. Unknown person → `EmployeeRecordNotFound`. Takes no lock: a read
 * that only predicts saves (the gesture outcome table, T10) uses it directly.
 */
export const readQueue = (
  employeeId: EmployeeId,
  today: IsoDate,
  dates: ReadonlyArray<IsoDate>,
  projects: ReadonlyArray<ProjectInfo> = [],
) =>
  Effect.gen(function* () {
    const repository = yield* AllocationRepository;
    const all = yield* repository.listForEmployee(employeeId);
    const work = all.filter((a): a is WorkAllocation => a.kind === 'work');
    const leave = all.filter((a): a is LeaveAllocation => a.kind === 'leave');

    const touched = [
      today,
      ...dates,
      ...work.flatMap((a) => [a.startsOn, ...a.pieces.map((p) => p.date)]),
      ...leave.flatMap((l) => [l.startsOn, l.endsOn]),
    ].sort();
    const from = touched[0] as IsoDate;
    const to = addDays(touched[touched.length - 1] as IsoDate, HOLIDAY_HORIZON_DAYS);

    const org = yield* OrgApi;
    const { resources, holidays } = yield* org.employmentTerms([employeeId], { from, to });
    const resource = resources.find((r) => r.employeeId === employeeId);
    if (resource === undefined) return yield* new EmployeeRecordNotFound({ employeeId });

    const known = new Map<string, ProjectInfo>(projects.map((p) => [p.id, p]));
    const missing = [...new Set(all.map((a) => a.projectId))].filter((id) => !known.has(id));
    if (missing.length > 0) {
      for (const p of yield* (yield* ProjectsApi).listByIds(missing)) known.set(p.id, p);
    }
    const closeDates = new Map<string, IsoDate>();
    for (const p of known.values()) if (p.closeDate !== null) closeDates.set(p.id, p.closeDate);

    const base = {
      terms: termsOf(resource),
      holidays: new Set(holidays.map((h) => h.holidayDate)),
      workingDayStartMinute: resource.workingDayStart,
      reserveMinutes: resource.reserveMinutes,
    };
    const calendarWith = (l: ReadonlyArray<LeaveAllocation>): WorkCalendar => ({
      ...base,
      leaveDays: leaveDaysOf(l),
    });
    const calendar = calendarWith(leave);
    const queue: PersonQueue = {
      employeeId,
      today,
      resource,
      all,
      work,
      leave,
      projects: known,
      calendar,
      calendarWith,
      context: (c = calendar) => ({
        today,
        employeeId,
        calendar: c,
        projectCloseDates: closeDates,
        newId: newAllocationId,
      }),
      leaveContext: (project) => ({
        today,
        employeeId,
        employment: { startsOn: base.terms.employmentStart, endsOn: base.terms.employmentEnd },
        projectCloseDate: project.closeDate,
      }),
    };
    return queue;
  });

/** The person's queue as the import lays its rows out through it (T11, `queueImport`). */
export const importQueueOf = (queue: PersonQueue): ImportQueue => ({
  work: queue.work,
  leave: queue.leave,
  calendarWith: queue.calendarWith,
  context: (calendar) => queue.context(calendar),
  leaveContext: (projectCloseDate) => ({
    today: queue.today,
    employeeId: queue.employeeId,
    employment: {
      startsOn: queue.resource.employmentStart,
      endsOn: queue.resource.employmentEnd,
    },
    projectCloseDate,
  }),
});

/**
 * A leave save's writes plus the reflow of the person's work around the new leave (D-07, D-11,
 * AC-20): the work queue laid out again from today on (D-08), moved allocations `reflowed`.
 */
export const withLeaveReflow = (
  queue: PersonQueue,
  update: QueueUpdate<LeaveAllocation>,
): QueueUpdate<LeaveAllocation> => {
  const write = update.writes[0];
  const leave = queue.leave.filter((l) => l.id !== write?.allocationId);
  const after = write?.after?.kind === 'leave' ? [...leave, write.after] : leave;
  const reflow = recalculateQueue(
    queue.work,
    queue.calendar,
    queue.today,
    queue.context(queue.calendarWith(after)),
  );
  // `recalculateQueue` cannot fail.
  const moved = reflow._tag === 'Right' ? reflow.right.writes : [];
  return { ...update, writes: [...update.writes, ...moved] };
};

/** The allocation a write is about: an insert or update has `after`, a delete `before`. */
const allocationOf = (w: AllocationWrite): Allocation => {
  const allocation = w.after ?? w.before;
  if (allocation === null) throw new Error(`write of ${w.allocationId} has neither side`);
  return allocation;
};

/** What a save stored: the operation's own allocation as stored now, and every other write. */
export interface AllocationSaved {
  readonly stored: StoredEffortAllocation;
  /** The other allocations the save moved or split, in queue order (AC-03–AC-05). */
  readonly shifted: ReadonlyArray<AllocationWrite>;
}

/**
 * The past confirmation (D-09, D-10, AC-06): a work save whose result touches days before today
 * fails `PastChangeNeedsConfirmation` listing every write, the edited one first, unless the user
 * confirmed. Nothing has been written yet.
 */
export const requirePastConfirmation = (
  update: Pick<QueueUpdate, 'writes' | 'touchesPast'>,
  confirmPast: boolean | undefined,
): Effect.Effect<void, PastChangeNeedsConfirmation> => {
  const [first, ...rest] = update.writes;
  return update.touchesPast && confirmPast !== true && first !== undefined
    ? Effect.fail(new PastChangeNeedsConfirmation({ affected: [first, ...rest] }))
    : Effect.void;
};

/**
 * Stores a command's writes and their history entries. Each changed allocation's version is bumped
 * by the aggregate and guarded by `applyWrites`; one history entry per write, by the saving user.
 */
export const storeWrites = (
  queue: Pick<PersonQueue, 'employeeId'>,
  writes: ReadonlyArray<AllocationWrite>,
  changedBy: UserId,
) =>
  Effect.gen(function* () {
    if (writes.length === 0) return;
    // A join removes the later part: its logged time moves to the part that stays first
    // (planner-tracker D-09), as the fact outlives the plan's parts.
    const times = yield* TimeEntryRepository;
    for (const w of writes) {
      if (w.after === null && w.history.joinedInto !== null) {
        yield* times.reassign(w.allocationId, w.history.joinedInto);
      }
    }
    yield* (yield* AllocationRepository).applyWrites(writes, changedBy);
    yield* (yield* AllocationHistoryRepository).appendTerms(
      writes.map((w) => ({
        allocationId: w.allocationId,
        employeeId: queue.employeeId,
        projectId: allocationOf(w).projectId,
        entry: w.history,
        changedBy,
      })),
    );
  });

/**
 * `storeWrites` for a save that creates the allocation it is about (create, book leave): no
 * version was sent, and the person's queue was read under their lock, so a guarded write that
 * misses is a defect. The import (T11) and the project-closing hook (T09) store through it
 * too, under the same per-person locks.
 */
export const storeNewWrites = (
  queue: Pick<PersonQueue, 'employeeId'>,
  writes: ReadonlyArray<AllocationWrite>,
  changedBy: UserId,
) =>
  storeWrites(queue, writes, changedBy).pipe(
    Effect.catchTags({ AllocationVersionConflict: Effect.die, AllocationNotFound: Effect.die }),
  );

/**
 * The allocation a save of `id` leaves its work in: `id` itself, or the part it joined when the
 * save made it the later of two neighbouring parts of one split (D-20, AC-23).
 */
export const keptIdOf = (writes: ReadonlyArray<AllocationWrite>, id: AllocationId): AllocationId =>
  writes.find((w) => w.allocationId === id)?.history.joinedInto ?? id;

/** The allocation as stored after the save; a miss inside the save's own unit of work is a defect. */
export const reread = (id: AllocationId) =>
  Effect.flatMap(AllocationRepository, (repository) => repository.findAllocation(id)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.dieMessage(`allocation ${id} vanished inside its own save`),
        onSome: Effect.succeed,
      }),
    ),
  );

/** Runs `effect` in one unit of work: the lock, the reads and every write commit together. */
export const inUnitOfWork = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(UnitOfWork, (unitOfWork) => unitOfWork.transactional(effect));
