import type { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { Context, type Effect, type Option } from 'effect';
import type {
  Allocation,
  AllocationId,
  HistoryEntry,
  IsoDate,
  Segment,
} from '../domain/allocation';
import type {
  AllocationWrite,
  Allocation as EffortAllocation,
  LayoutPiece,
  HistoryEntry as TermsHistoryEntry,
} from '../domain/effort-allocation';
import type {
  AllocationNotFound,
  AllocationVersionConflict,
  TimeEntryNotFound,
  TimeEntryVersionConflict,
} from '../domain/errors';
import type { Instant } from '../domain/layout';
import type { LoggedSummary, TimeEntry, TimeEntryId } from '../domain/time-entry';

// Outbound ports (`Context.Tag`s) the use cases need. Adapters live in `infrastructure/`. Ports
// have no database error channel: adapters turn DB failures into defects (`Effect.orDie`). Every
// adapter joins an open `UnitOfWork`, so a command writes the allocation, its segments and its
// history entry in one transaction (ADR-0006).

/** An allocation as stored: the aggregate plus «last changed by» with the time (AC-07), and when it was created. */
export interface StoredAllocation {
  readonly allocation: Allocation;
  readonly lastChangedBy: UserId;
  readonly lastChangedAt: Date;
  readonly createdAt: Date;
}

/**
 * An allocation on start + estimate as stored (schedule-effort-allocations ADR-0001): the aggregate
 * with its stored layout, plus «last changed by» with the time, and when it was created.
 */
export interface StoredEffortAllocation {
  readonly allocation: EffortAllocation;
  readonly lastChangedBy: UserId;
  readonly lastChangedAt: Date;
  readonly createdAt: Date;
}

/** What a new allocation is stored from: its first segments, already checked by the domain. */
export interface NewAllocation {
  readonly employeeId: EmployeeId;
  readonly projectId: ProjectId;
  readonly segments: readonly [Segment, ...Segment[]];
}

/** A window of business dates, both included. */
export interface DateWindow {
  readonly from: IsoDate;
  readonly to: IsoDate;
}

/** Narrows a window read to some resources and / or one project (board filters, AC-02). */
export interface WindowFilter {
  /** Only these resources; an empty list matches nothing. Left out: every resource. */
  readonly employeeIds?: ReadonlyArray<EmployeeId>;
  readonly projectId?: ProjectId;
}

/**
 * An allocation seen through a window: only its segments that overlap the window, in order
 * (never empty). Satisfies the domain's `ScheduledAllocation`.
 */
export interface AllocationInWindow {
  readonly id: AllocationId;
  readonly employeeId: EmployeeId;
  readonly projectId: ProjectId;
  readonly version: number;
  readonly lastChangedBy: UserId;
  readonly lastChangedAt: Date;
  readonly segments: ReadonlyArray<Segment>;
  /**
   * Start + estimate work (schedule-effort-allocations ADR-0001, T12): its terms and its whole
   * stored layout, beyond the window too, so a bar shows its whole span. Absent for leave and for a
   * work row of the date range model (written by the old methods until T08–T11).
   */
  readonly work?: WorkInWindow;
}

/** The terms and whole stored layout of a start + estimate work allocation (`AllocationInWindow.work`). */
export interface WorkInWindow {
  readonly startsOn: IsoDate;
  readonly startsAtMinute: number;
  readonly estimateMinutes: number;
  readonly title: string | null;
  /** Laid out by the clock (overtime D-01). */
  readonly byClock: boolean;
  /** Where it was put (planner-tracker D-04); null for work stored before anchors. */
  readonly anchor: { readonly date: IsoDate; readonly minute: number } | null;
  /** Follows the allocation before it (planner-tracker D-05); null for work stored before anchors. */
  readonly follows: boolean | null;
  /** Every laid-out day, in date order; never empty. */
  readonly layout: ReadonlyArray<LayoutPiece>;
}

/**
 * The Allocation aggregate. Writes stamp «last changed by» and are guarded by the version the user
 * opened (AC-07b): a stale version fails `AllocationVersionConflict` with the stored one, a missing
 * allocation `AllocationNotFound`.
 *
 * Two sets of methods share the tables while the use cases move (schedule-effort-allocations T06 →
 * T08–T12):
 * - `lockEmployee`, `findAllocation`, `listForEmployee`, `applyWrites`: the start + estimate
 *   aggregate (`effort-allocation.ts`), used by the saves since T08. Work stores start, estimate
 *   and title on the allocation and one segment per laid-out day; leave one whole-day segment and
 *   no start, estimate or title.
 * - the rest: the date range + daily interval aggregate (`allocation.ts`), its segments stored as
 *   given and start, estimate and title left null. Still read and written by the project-closing
 *   hook (T09), the import (T11) and the window reads (T12). The gesture table reads the first set
 *   since T10.
 */
export class AllocationRepository extends Context.Tag('scheduling/AllocationRepository')<
  AllocationRepository,
  {
    /**
     * Serializes saves for one person (BRIEF §3 «Concurrency», AC-17): waits until no other unit
     * of work holds the person's lock, then holds it until the caller's unit of work ends. Call it
     * inside `UnitOfWork.transactional`, before reading the person's queue.
     */
    readonly lockEmployee: (employeeId: EmployeeId) => Effect.Effect<void>;
    /**
     * `lockEmployee` for several people at once (events, schedule-effort-allocations T09): one
     * statement, the locks taken in id order so two events never deadlock. Same rules: inside the
     * unit of work, before reading the queues.
     */
    readonly lockEmployees: (employeeIds: ReadonlyArray<EmployeeId>) => Effect.Effect<void>;
    /**
     * The people with start + estimate work laid out on `from` or later (optionally only work of
     * `projectId`), by id: whom an event from `from` on can move or trim.
     */
    readonly employeesWithWorkFrom: (
      from: IsoDate,
      filter?: { readonly projectId?: ProjectId },
    ) => Effect.Effect<ReadonlyArray<EmployeeId>>;
    /** `listForEmployee` for several people in one read: their allocations, ordered by start. */
    readonly listForEmployees: (
      employeeIds: ReadonlyArray<EmployeeId>,
    ) => Effect.Effect<ReadonlyArray<EffortAllocation>>;
    /** The allocation on start + estimate with its stored layout. */
    readonly findAllocation: (
      id: AllocationId,
    ) => Effect.Effect<Option.Option<StoredEffortAllocation>>;
    /**
     * Every allocation of the person, work and leave, ordered by start (work by date and minute,
     * leave by its first day): the work queue the commands take and the leave its calendar skips.
     */
    readonly listForEmployee: (
      employeeId: EmployeeId,
    ) => Effect.Effect<ReadonlyArray<EffortAllocation>>;
    /**
     * Stores what a command returned (`QueueUpdate.writes`): `before` null inserts `after` with its
     * id; `after` null deletes; otherwise updates to `after` while the stored version is still
     * `before.version`. A work allocation's layout replaces its segments, written in bulk. The
     * first write that misses fails and leaves the caller's unit of work to roll back the rest.
     */
    readonly applyWrites: (
      writes: ReadonlyArray<AllocationWrite>,
      changedBy: UserId,
    ) => Effect.Effect<void, AllocationVersionConflict | AllocationNotFound>;
    /** The allocation with all its segments, in order. */
    readonly findById: (id: AllocationId) => Effect.Effect<Option.Option<StoredAllocation>>;
    /**
     * Allocations with at least one segment overlapping `window` (`ends_on >= from AND starts_on
     * <= to`), each with only those segments; by resource, then project, then id. Start + estimate
     * work also carries its terms and whole layout (`work`).
     */
    readonly listInWindow: (
      window: DateWindow,
      filter?: WindowFilter,
    ) => Effect.Effect<ReadonlyArray<AllocationInWindow>>;
    /**
     * Inserts many allocations at version 1 with their segments, in a few batched statements (the
     * one-time import, flow 13). Returns their ids in input order. No overbooking check: the
     * caller's use case has shown it already (AC-30).
     */
    readonly insertMany: (
      inputs: ReadonlyArray<NewAllocation>,
      changedBy: UserId,
    ) => Effect.Effect<ReadonlyArray<AllocationId>>;
    /**
     * Stores `segments` as the allocation's segments while it is still at `expectedVersion`, and
     * bumps the version. Segments already stored unchanged (the past, AC-09b) keep their rows;
     * the others are replaced.
     */
    readonly update: (
      id: AllocationId,
      expectedVersion: number,
      segments: readonly [Segment, ...Segment[]],
      changedBy: UserId,
    ) => Effect.Effect<StoredAllocation, AllocationVersionConflict | AllocationNotFound>;
    /**
     * Deletes the allocation and its segments while it is still at `expectedVersion` (AC-07a).
     * Its history stays: `allocation_history` has no foreign key to it.
     */
    readonly delete: (
      id: AllocationId,
      expectedVersion: number,
    ) => Effect.Effect<void, AllocationVersionConflict | AllocationNotFound>;
  }
>() {}

/** A history entry to record: what the domain returned plus who the change is about and by. */
export interface NewHistoryEntry {
  readonly allocationId: AllocationId;
  readonly employeeId: EmployeeId;
  readonly projectId: ProjectId;
  readonly entry: HistoryEntry;
  readonly changedBy: UserId;
}

/** A recorded history entry; `createdAt` is when the change happened (AC-16). */
export interface StoredHistoryEntry extends NewHistoryEntry {
  readonly id: string;
  readonly createdAt: Date;
}

/** A history entry of the start + estimate aggregate to record (`AllocationWrite.history`). */
export interface NewTermsHistoryEntry {
  readonly allocationId: AllocationId;
  readonly employeeId: EmployeeId;
  readonly projectId: ProjectId;
  readonly entry: TermsHistoryEntry;
  readonly changedBy: UserId;
}

/** A recorded start + estimate history entry. */
export interface StoredTermsHistoryEntry extends NewTermsHistoryEntry {
  readonly id: string;
  readonly createdAt: Date;
}

/** The allocation change history, kept 12 months then purged (AC-16, AC-07a). Append-only. */
export class AllocationHistoryRepository extends Context.Tag(
  'scheduling/AllocationHistoryRepository',
)<
  AllocationHistoryRepository,
  {
    /** Appends start + estimate entries (`AllocationTerms` snapshots) in a few batched statements. */
    readonly appendTerms: (entries: ReadonlyArray<NewTermsHistoryEntry>) => Effect.Effect<void>;
    /**
     * The allocation's entries recorded at or after `since`, oldest first, as start + estimate
     * entries; an old leave snapshot reads as leave terms (ADR-0002).
     */
    readonly listTermsForAllocation: (
      allocationId: AllocationId,
      since: Date,
    ) => Effect.Effect<ReadonlyArray<StoredTermsHistoryEntry>>;
    readonly append: (entry: NewHistoryEntry) => Effect.Effect<void>;
    /** Appends many entries in a few batched statements (the one-time import, flow 13). */
    readonly appendMany: (entries: ReadonlyArray<NewHistoryEntry>) => Effect.Effect<void>;
    /** Deletes the entries recorded before `cutOff`; returns how many. Idempotent. */
    readonly deleteBefore: (cutOff: Date) => Effect.Effect<number>;
    /** When the oldest remaining entry was recorded; `null` when there is none (retention report). */
    readonly oldestCreatedAt: () => Effect.Effect<Date | null>;
  }
>() {}

/** The report of a completed spreadsheet import (US-11, AC-30). */
export interface ImportRunInput {
  readonly importedBy: UserId;
  readonly employeeRecordsCreated: number;
  readonly projectsCreated: number;
  readonly allocationsCreated: number;
}

/** A completed import run as stored (contract `ImportResult`, by user id). */
export interface StoredImportRun extends ImportRunInput {
  readonly id: string;
  readonly createdAt: Date;
}

/**
 * Completed import runs: at most one ever (AC-32). The use case reads `findCompleted` first; the
 * unique index is the backstop for two concurrent imports, whose loser's transaction rolls back.
 */
export class ImportRunRepository extends Context.Tag('scheduling/ImportRunRepository')<
  ImportRunRepository,
  {
    /** The completed run, if the import has happened. */
    readonly findCompleted: () => Effect.Effect<Option.Option<StoredImportRun>>;
    /** Records the completed run; a second one is a defect (the one-time unique index). */
    readonly insert: (input: ImportRunInput) => Effect.Effect<StoredImportRun>;
  }
>() {}

/** A time entry as stored, with who changed it last and when (planner-tracker D-09). */
export interface StoredTimeEntry {
  readonly entry: TimeEntry;
  readonly lastChangedBy: UserId;
  readonly lastChangedAt: Date;
}

/**
 * Logged time, the fact (planner-tracker D-09). Writes run inside the caller's unit of work, under
 * the person's lock (`AllocationRepository.lockEmployee`): the person's entries never share time
 * and hold one running timer at most, which the domain checks on what `listForEmployee` read.
 */
export class TimeEntryRepository extends Context.Tag('scheduling/TimeEntryRepository')<
  TimeEntryRepository,
  {
    /** The person's entries, by start. */
    readonly listForEmployee: (employeeId: EmployeeId) => Effect.Effect<ReadonlyArray<TimeEntry>>;
    /** One allocation's entries, by start, with who changed each last. */
    readonly listForAllocation: (
      allocationId: AllocationId,
    ) => Effect.Effect<ReadonlyArray<StoredTimeEntry>>;
    readonly find: (id: TimeEntryId) => Effect.Effect<Option.Option<TimeEntry>>;
    /** Logged time per allocation, for those with any: closed minutes and a running timer. */
    readonly summaries: (
      allocationIds: ReadonlyArray<AllocationId>,
    ) => Effect.Effect<ReadonlyMap<string, LoggedSummary>>;
    /** Stores a new entry at version 1; `end` null starts a timer. */
    readonly insert: (
      input: {
        readonly allocationId: AllocationId;
        readonly employeeId: EmployeeId;
        readonly start: Instant;
        readonly end: Instant | null;
      },
      changedBy: UserId,
    ) => Effect.Effect<TimeEntry>;
    /** Sets the span while the entry is still at `expectedVersion`, and bumps the version. */
    readonly update: (
      id: TimeEntryId,
      expectedVersion: number,
      span: { readonly start: Instant; readonly end: Instant | null },
      changedBy: UserId,
    ) => Effect.Effect<TimeEntry, TimeEntryVersionConflict | TimeEntryNotFound>;
    /** Deletes the entry while it is still at `expectedVersion`. */
    readonly delete: (
      id: TimeEntryId,
      expectedVersion: number,
    ) => Effect.Effect<void, TimeEntryVersionConflict | TimeEntryNotFound>;
    /** Moves every entry of `from` to `to`: a join keeps the fact on the part that stays (D-02). */
    readonly reassign: (from: AllocationId, to: AllocationId) => Effect.Effect<void>;
    /** Deletes every entry of `allocationIds`, a running timer too: their work is removed. */
    readonly deleteForAllocations: (
      allocationIds: ReadonlyArray<AllocationId>,
    ) => Effect.Effect<void>;
  }
>() {}
