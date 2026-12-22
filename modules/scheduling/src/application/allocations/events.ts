import type { EmployeeId, UserId } from '@arv/kernel';
import { OrgApi, type ResourceTerms } from '@arv/org';
import { ProjectsApi } from '@arv/projects';
import { Effect, Either, Option } from 'effect';
import type { AllocationId, IsoDate } from '../../domain/allocation';
import { addDays, type EmploymentTerms } from '../../domain/capacity';
import {
  type AllocationWrite,
  HistoryEntry,
  type LeaveAllocation,
  type QueueContext,
  termsOf,
  trimAt,
  WorkAllocation,
} from '../../domain/effort-allocation';
import type { WorkCalendar } from '../../domain/work-calendar';
import { newAllocationId } from '../new-id';
import { AllocationHistoryRepository, AllocationRepository, TimeEntryRepository } from '../ports';
import { HOLIDAY_HORIZON_DAYS, leaveDaysOf } from './queue';

// Shared steps of the event hooks (schedule-effort-allocations D-07, D-08, D-17; T09). An event can
// move the work of many people at once (a holiday: everyone), so their queues are locked, read and
// written in a few statements instead of one round of queries per person.

/** One person's allocations as an event sees them. */
export interface EventQueue {
  readonly employeeId: EmployeeId;
  readonly resource: ResourceTerms;
  /** The work queue, by start (D-04). */
  readonly work: ReadonlyArray<WorkAllocation>;
  readonly leave: ReadonlyArray<LeaveAllocation>;
}

/** The queues of the people an event touches, with what their calendars are built from. */
export interface EventQueues {
  readonly today: IsoDate;
  /** Known people only, by id; an unknown id is skipped. */
  readonly people: ReadonlyArray<EventQueue>;
  /** Public holidays as stored now, from the earliest date read to two years past the latest. */
  readonly holidays: ReadonlySet<IsoDate>;
  /** Close date of every project in the queues that has one. */
  readonly closeDates: ReadonlyMap<string, IsoDate>;
}

/**
 * Reads the queues of `employeeIds` (after taking their locks when `lock`, which must then run
 * inside the event's unit of work), their terms, the public holidays and the close dates of their
 * projects: one statement each, whatever the number of people.
 */
export const loadEventQueues = (
  employeeIds: ReadonlyArray<EmployeeId>,
  today: IsoDate,
  lock: boolean,
) =>
  Effect.gen(function* () {
    const ids = [...new Set(employeeIds)].sort();
    if (ids.length === 0) {
      const none: EventQueues = { today, people: [], holidays: new Set(), closeDates: new Map() };
      return none;
    }
    const repository = yield* AllocationRepository;
    if (lock) yield* repository.lockEmployees(ids);
    const all = yield* repository.listForEmployees(ids);

    const dates = [today];
    for (const a of all) {
      dates.push(a.startsOn);
      if (a.kind === 'work') for (const p of a.pieces) dates.push(p.date);
      else dates.push(a.endsOn);
    }
    dates.sort();
    const from = dates[0] as IsoDate;
    const to = addDays(dates[dates.length - 1] as IsoDate, HOLIDAY_HORIZON_DAYS);
    const { resources, holidays } = yield* (yield* OrgApi).employmentTerms(ids, { from, to });

    const projectIds = [...new Set(all.map((a) => a.projectId))];
    const projects =
      projectIds.length === 0 ? [] : yield* (yield* ProjectsApi).listByIds(projectIds);
    const closeDates = new Map<string, IsoDate>();
    for (const p of projects) if (p.closeDate !== null) closeDates.set(p.id, p.closeDate);

    const byPerson = new Map<string, { work: WorkAllocation[]; leave: LeaveAllocation[] }>();
    for (const a of all) {
      const queue = byPerson.get(a.employeeId) ?? { work: [], leave: [] };
      if (a.kind === 'work') queue.work.push(a);
      else queue.leave.push(a);
      byPerson.set(a.employeeId, queue);
    }
    const people = ids.flatMap((employeeId): EventQueue[] => {
      const resource = resources.find((r) => r.employeeId === employeeId);
      if (resource === undefined) return [];
      const queue = byPerson.get(employeeId) ?? { work: [], leave: [] };
      return [{ employeeId, resource, ...queue }];
    });
    const queues: EventQueues = {
      today,
      people,
      holidays: new Set(holidays.map((h) => h.holidayDate)),
      closeDates,
    };
    return queues;
  });

/**
 * A person's work calendar over `terms` and `holidays`, skipping their leave; the window is the
 * start plus the day's capacity plus `reserveMinutes` (working-day-lunch ADR-0001).
 */
export const calendarOf = (
  terms: EmploymentTerms,
  workingDayStartMinute: number,
  reserveMinutes: number,
  holidays: ReadonlySet<IsoDate>,
  leave: ReadonlyArray<LeaveAllocation>,
): WorkCalendar => ({
  terms,
  holidays,
  workingDayStartMinute,
  reserveMinutes,
  leaveDays: leaveDaysOf(leave),
});

/** The aggregate's context for one person of an event, over the calendar after it. */
export const eventContext = (
  queues: Pick<EventQueues, 'today' | 'closeDates'>,
  employeeId: EmployeeId,
  calendar: WorkCalendar,
): QueueContext => ({
  today: queues.today,
  employeeId,
  calendar,
  projectCloseDates: queues.closeDates,
  newId: newAllocationId,
});

/**
 * Cuts `allocation` at `lastDate` like `trimAt` (D-17), except that a date before today trims from
 * today on: the days between it and today stay as they are (D-08: events never touch the past).
 */
export const trimFromToday = (
  allocation: WorkAllocation,
  lastDate: IsoDate,
  today: IsoDate,
): Option.Option<AllocationWrite> => {
  const yesterday = addDays(today, -1);
  const date = lastDate < yesterday ? yesterday : lastDate;
  // `trimAt` refuses only a date before the `today` it is given, and `date` never is.
  return Either.getOrElse(trimAt(allocation, date, { today: date < today ? date : today }), () =>
    Option.none<AllocationWrite>(),
  );
};

/**
 * `writes` (a person's reflow) followed by cutting every work allocation that runs past `lastDate`
 * (an employment end, D-17). Each allocation still gets one write from its stored state: a moved
 * allocation that is cut is recorded `trimmed` (from what was stored), one cut to nothing
 * `removed`; a split part the reflow made and the cut leaves empty is not inserted at all.
 */
export const withTrimAt = (
  stored: ReadonlyArray<WorkAllocation>,
  writes: ReadonlyArray<AllocationWrite>,
  lastDate: IsoDate,
  today: IsoDate,
): AllocationWrite[] => {
  const reflowed = new Map(writes.map((w) => [w.allocationId as string, w]));
  const storedById = new Map(stored.map((a) => [a.id as string, a]));
  const after: WorkAllocation[] = [
    ...stored.flatMap((a) => {
      const w = reflowed.get(a.id);
      if (w === undefined) return [a];
      return w.after?.kind === 'work' ? [w.after] : [];
    }),
    ...writes.flatMap((w) => (w.before === null && w.after?.kind === 'work' ? [w.after] : [])),
  ];
  const out = new Map(reflowed);
  for (const current of after) {
    const cut = trimFromToday(current, lastDate, today);
    if (Option.isNone(cut)) continue;
    const original = storedById.get(current.id) ?? null;
    const own = reflowed.get(current.id);
    const kept = cut.value.after?.kind === 'work' ? cut.value.after : null;
    if (original === null) {
      // A split part the reflow created: inserted cut, or not at all.
      if (kept === null || own === undefined) out.delete(current.id);
      else {
        const part = new WorkAllocation({ ...kept, version: 1 });
        out.set(current.id, {
          ...own,
          after: part,
          history: new HistoryEntry({ ...own.history, after: termsOf(part) }),
        });
      }
      continue;
    }
    const next =
      kept === null ? null : new WorkAllocation({ ...kept, version: original.version + 1 });
    out.set(current.id, {
      allocationId: original.id,
      before: original,
      after: next,
      history: new HistoryEntry({
        changeKind: next === null ? 'removed' : 'trimmed',
        before: termsOf(original),
        after: next === null ? null : termsOf(next),
        splitOf: null,
      }),
      touchesPast: false,
      overflow: {
        pastEmploymentEnd: false,
        pastProjectClose: own?.overflow.pastProjectClose ?? false,
      },
    });
  }
  return [...out.values()];
};

/** «N allocations of M people will move» for a set of writes. */
export const movesOf = (writes: ReadonlyArray<AllocationWrite>) => ({
  allocations: new Set(writes.map((w) => w.allocationId)).size,
  people: new Set(
    writes.flatMap((w) => {
      const a = w.after ?? w.before;
      return a === null ? [] : [a.employeeId];
    }),
  ).size,
});

/**
 * Stores an event's writes for every person at once, with one history entry each attributed to
 * `changedBy`: one guarded statement per changed allocation, segments and history in batches. The
 * queues were read under the people's locks, so a write that misses is a defect.
 */
export const storeEventWrites = (writes: ReadonlyArray<AllocationWrite>, changedBy: UserId) =>
  Effect.gen(function* () {
    if (writes.length === 0) return;
    // Logged time outlives the plan's parts (planner-tracker D-09): a part the event joins into
    // its neighbour hands its entries to the part that stays, as a manual join does
    // (`storeWrites`); an allocation the event removes outright (trimmed to nothing) takes its
    // entries with it, as removing it by hand does. Either way before the delete, which the
    // `time_entries.allocation_id` foreign key would refuse otherwise.
    // A join into a part the same event deletes follows on to where that part's time goes.
    const deleted = new Map<string, AllocationId | null>();
    for (const w of writes) {
      if (w.after === null && w.before !== null) deleted.set(w.allocationId, w.history.joinedInto);
    }
    const destination = (id: AllocationId): AllocationId | null => {
      let at: AllocationId | null = id;
      for (let hops = 0; at !== null && deleted.has(at) && hops <= deleted.size; hops++) {
        at = deleted.get(at) ?? null;
      }
      return at !== null && deleted.has(at) ? null : at;
    };
    const times = yield* TimeEntryRepository;
    const removed: AllocationId[] = [];
    for (const id of deleted.keys() as Iterable<AllocationId>) {
      const to = destination(id);
      if (to === null) removed.push(id);
      else yield* times.reassign(id, to);
    }
    if (removed.length > 0) yield* times.deleteForAllocations(removed);
    yield* (yield* AllocationRepository).applyWrites(writes, changedBy);
    yield* (yield* AllocationHistoryRepository).appendTerms(
      writes.flatMap((w) => {
        const a = w.after ?? w.before;
        if (a === null) return [];
        return [
          {
            allocationId: w.allocationId,
            employeeId: a.employeeId,
            projectId: a.projectId,
            entry: w.history,
            changedBy,
          },
        ];
      }),
    );
  }).pipe(
    Effect.catchTags({ AllocationVersionConflict: Effect.die, AllocationNotFound: Effect.die }),
  );
