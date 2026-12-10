import type { ProjectId } from '@arv/kernel';
import { Either } from 'effect';
import type { AllocationId, IsoDate } from './allocation';
import {
  type Allocation,
  type AllocationWrite,
  bookLeave,
  createWorkAllocation,
  HistoryEntry,
  LeaveAllocation,
  type LeaveContext,
  type QueueContext,
  recalculateQueue,
  TITLE_MAX_LENGTH,
  termsOf,
  WorkAllocation,
} from './effort-allocation';
import type {
  AllocationRule,
  AllocationRulesBroken,
  AllocationTermsRule,
  AllocationTermsRulesBroken,
  ImportProblemReason,
  ImportProblemRow,
  ProjectClosed,
} from './errors';
import { clock, type ImportAllocation, type ImportResource } from './import-rows';
import type { WorkCalendar } from './work-calendar';

/**
 * Laying the import's rows out through one person's queue (schedule-effort-allocations AC-22,
 * ADR-0001, T11). The preview runs it on the person's terms as the import would create them; the
 * commit runs it again on the queue `loadQueue` read under the person's lock, and stores the writes
 * through the same path as every save (T08). Both use the aggregate's own commands, so a row
 * passes exactly the rules a planner's entry does.
 *
 * - Leave rows first (`bookLeave`), so the work is laid out around every leave day the file books
 *   (D-11). Leave is not part of the queue, so the order of leave rows does not matter.
 * - Then each work row in file order, inserted by `createWorkAllocation`: it splits what its start
 *   falls inside and pushes the chain behind it (D-04–D-06). Ripple applies: a later row can move
 *   an earlier one.
 * - The past may be imported, unconfirmed: the preview is the confirmation (AC-30).
 * - What the queue ends up as is stored, each allocation once: an allocation the import creates
 *   gets one `imported` history entry with its final terms, its moves inside the import unrecorded.
 */

/** What a person's queue offers the import; `PersonQueue` (application) provides it, adapted. */
export interface ImportQueue {
  /** The person's work queue, by start; empty for a record the import creates. */
  readonly work: ReadonlyArray<WorkAllocation>;
  readonly leave: ReadonlyArray<LeaveAllocation>;
  /** The work calendar with `leave` as the leave days. */
  readonly calendarWith: (leave: ReadonlyArray<LeaveAllocation>) => WorkCalendar;
  /** The work commands' context over `calendar`. */
  readonly context: (calendar: WorkCalendar) => QueueContext;
  /** What a leave booking on a project closing on `projectCloseDate` is checked against. */
  readonly leaveContext: (projectCloseDate: IsoDate | null) => LeaveContext;
}

/** A project a row books, as the import resolved it. */
export interface ImportRowProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly isLeave: boolean;
  readonly closeDate: IsoDate | null;
}

/** Where one row ended up (the preview's per-row line, AC-22). */
export interface ImportRowLayout {
  readonly row: number;
  readonly kind: 'work' | 'leave';
  /** The work's start after the queue laid it out (a later row may push it); leave's first day. */
  readonly startsOn: IsoDate;
  /** Null for leave. */
  readonly startsAtMinute: number | null;
  readonly estimateMinutes: number | null;
  readonly title: string | null;
  /**
   * The laid-out end: the date and minute the last piece ends (work), the last day (leave). For
   * work nothing could be laid out for (an incomplete record, AC-06) the end is null.
   */
  readonly endsOn: IsoDate | null;
  readonly endsAtMinute: number | null;
  /** Allocations the row became: more than one when a later row split it (D-06). */
  readonly parts: number;
  /** The layout runs past the employment end or the project's close date, or found no working time (D-17, AC-08). */
  readonly needsAttention: boolean;
}

export interface ImportQueueResult {
  /** The rows that break an allocation rule, worded for the row (AC-31). */
  readonly problems: ReadonlyArray<ImportProblemRow>;
  /** What to store: one write per allocation the import creates or moves, in first-touch order. */
  readonly writes: ReadonlyArray<AllocationWrite>;
  /** One per row that passed, in row order. */
  readonly rows: ReadonlyArray<ImportRowLayout>;
}

// ─── Wording ─────────────────────────────────────────────────────────────────────────────────

const hours = (minutes: number): string => `${Number((minutes / 60).toFixed(4))} h`;

const employmentPeriod = (resource: ImportResource) =>
  `(${resource.employmentStart ?? '…'} to ${resource.employmentEnd ?? '…'})`;

/** The aggregate's work rules (T05), worded for a row the way the form words them. */
const workRuleProblem = (
  rule: AllocationTermsRule,
  row: Extract<ImportAllocation, { kind: 'work' }>,
  resource: ImportResource,
  project: ImportRowProject,
): { reason: ImportProblemReason; message: string } => {
  switch (rule) {
    case 'start_off_quarter_hour':
      return {
        reason: 'invalid_allocation',
        message: `Start time ${clock(row.startsAtMinute)}: starts go in 15-minute steps, before 24:00`,
      };
    case 'estimate_off_quarter_hour':
      return {
        reason: 'invalid_allocation',
        message: `Estimate ${hours(row.estimateMinutes)}: estimates go in 15-minute steps, e.g. 7.25`,
      };
    case 'estimate_not_positive':
      return {
        reason: 'invalid_allocation',
        message: `Estimate ${hours(row.estimateMinutes)}: the estimate must be above 0`,
      };
    case 'outside_employment_period':
      return {
        reason: 'outside_employment_period',
        message: `Start ${row.startsOn} falls outside the employment period of «${resource.fullName}» ${employmentPeriod(resource)}`,
      };
    case 'past_project_close_date':
      return {
        reason: 'invalid_allocation',
        message: `«${project.name}» closes on ${project.closeDate}; the allocation starts after it`,
      };
    case 'title_blank':
    case 'title_too_long':
      return {
        reason: 'invalid_allocation',
        message: `Title is longer than ${TITLE_MAX_LENGTH} characters`,
      };
    case 'work_on_leave_project':
      return {
        reason: 'invalid_allocation',
        message: `«${project.name}» is a leave project: work cannot be booked on it`,
      };
    case 'end_date_on_work':
      return { reason: 'invalid_allocation', message: 'Work takes no end date' };
    // Import rows are ordinary work (overtime BRIEF «Import»): kept for exhaustiveness.
    case 'ends_after_midnight':
      return {
        reason: 'invalid_allocation',
        message: 'Work by the clock must end by 24:00 of its start day',
      };
  }
};

/** The leave rules (D-11), worded for a row as before. */
const leaveRuleProblem = (
  rule: AllocationRule,
  row: Extract<ImportAllocation, { kind: 'leave' }>,
  resource: ImportResource,
  project: ImportRowProject,
): { reason: ImportProblemReason; message: string } => {
  switch (rule) {
    case 'end_before_start':
      return {
        reason: 'end_before_start',
        message: `End ${row.endsOn} is before start ${row.startsOn}`,
      };
    case 'outside_employment_period':
      return {
        reason: 'outside_employment_period',
        message: `${row.startsOn}…${row.endsOn} falls outside the employment period of «${resource.fullName}» ${employmentPeriod(resource)}`,
      };
    case 'past_project_close_date':
      return {
        reason: 'invalid_allocation',
        message: `«${project.name}» closes on ${project.closeDate}; the leave runs past it`,
      };
    default:
      return { reason: 'invalid_allocation', message: `The leave breaks the rule ${rule}` };
  }
};

const closedProblem = (project: ImportRowProject, error: ProjectClosed) => ({
  reason: 'invalid_allocation' as const,
  message: `«${project.name}» closed on ${error.closeDate}`,
});

// ─── The queue ───────────────────────────────────────────────────────────────────────────────

const byStart = (a: WorkAllocation, b: WorkAllocation): number =>
  a.startsOn.localeCompare(b.startsOn) || a.startsAtMinute - b.startsAtMinute;

/** `work` with `writes` applied, by start. */
const applied = (
  work: ReadonlyArray<WorkAllocation>,
  writes: ReadonlyArray<AllocationWrite>,
): WorkAllocation[] => {
  const byId = new Map<string, WorkAllocation>(work.map((a) => [a.id, a]));
  for (const w of writes) {
    if (w.after === null) byId.delete(w.allocationId);
    else if (w.after.kind === 'work') byId.set(w.allocationId, w.after);
  }
  return [...byId.values()].sort(byStart);
};

const withVersion = (a: Allocation, version: number): Allocation =>
  a.kind === 'work'
    ? new WorkAllocation({ ...a, version })
    : new LeaveAllocation({ ...a, version });

/**
 * Many writes on the same allocations folded into one per allocation: from its first `before` to
 * its last `after`. A created one is inserted at version 1 with an `imported` entry; one that was
 * stored already (none, for a record the import creates) is updated once, keeping the last kind.
 */
const folded = (writes: ReadonlyArray<AllocationWrite>): AllocationWrite[] => {
  const order: string[] = [];
  const first = new Map<string, AllocationWrite>();
  const last = new Map<string, AllocationWrite>();
  const past = new Set<string>();
  for (const w of writes) {
    if (!first.has(w.allocationId)) {
      order.push(w.allocationId);
      first.set(w.allocationId, w);
    }
    last.set(w.allocationId, w);
    if (w.touchesPast) past.add(w.allocationId);
  }
  return order.flatMap((id): AllocationWrite[] => {
    const before = (first.get(id) as AllocationWrite).before;
    const end = last.get(id) as AllocationWrite;
    if (before === null && end.after === null) return [];
    const after =
      end.after === null ? null : withVersion(end.after, before === null ? 1 : before.version + 1);
    return [
      {
        allocationId: id as AllocationId,
        before,
        after,
        history: new HistoryEntry({
          changeKind: before === null ? 'imported' : end.history.changeKind,
          before: before === null ? null : termsOf(before),
          after: after === null ? null : termsOf(after),
          splitOf: null,
        }),
        touchesPast: past.has(id),
        overflow: end.overflow,
      },
    ];
  });
};

const minutesOf = (a: WorkAllocation): number =>
  a.pieces.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0);

/**
 * Lays `rows` — one person's, in file order — out through `queue` (see the top). `projectOf`
 * resolves a row's project key; `resource` words the problems. A row that breaks a rule is reported
 * and left out; the others still go through, so every problem shows at once.
 */
export const queueImport = (
  queue: ImportQueue,
  resource: ImportResource,
  rows: ReadonlyArray<ImportAllocation>,
  projectOf: (key: string) => ImportRowProject,
  newId: () => AllocationId,
): ImportQueueResult => {
  const problems: ImportProblemRow[] = [];
  const writes: AllocationWrite[] = [];
  /** Which row each allocation the import made comes from (split parts: their original's). */
  const origin = new Map<string, number>();
  const report = (row: number, found: { reason: ImportProblemReason; message: string }) =>
    problems.push({ row, ...found });

  const leave: LeaveAllocation[] = [];
  for (const row of rows) {
    if (row.kind !== 'leave') continue;
    const project = projectOf(row.projectKey);
    const booked = bookLeave(
      project.id,
      project.isLeave,
      { startsOn: row.startsOn, endsOn: row.endsOn },
      newId(),
      queue.leaveContext(project.closeDate),
    );
    if (Either.isLeft(booked)) {
      const error: AllocationRulesBroken | ProjectClosed = booked.left;
      if (error._tag === 'ProjectClosed') report(row.row, closedProblem(project, error));
      else
        for (const rule of error.rules)
          report(row.row, leaveRuleProblem(rule, row, resource, project));
      continue;
    }
    const after = booked.right.allocation as LeaveAllocation;
    leave.push(after);
    origin.set(after.id, row.row);
    writes.push(...booked.right.writes);
  }

  const calendar = queue.calendarWith([...queue.leave, ...leave]);
  const ctx = queue.context(calendar);
  let work = [...queue.work].sort(byStart);
  if (leave.length > 0 && work.length > 0) {
    // Stored work, laid out without the new leave, moves around it from today (D-07, D-08).
    const reflow = recalculateQueue(work, queue.calendarWith(queue.leave), ctx.today, ctx);
    if (Either.isRight(reflow)) {
      writes.push(...reflow.right.writes);
      work = applied(work, reflow.right.writes);
    }
  }

  for (const row of rows) {
    if (row.kind !== 'work') continue;
    const project = projectOf(row.projectKey);
    const created = createWorkAllocation(
      work,
      {
        projectId: project.id,
        isLeaveProject: project.isLeave,
        startsOn: row.startsOn,
        startsAtMinute: row.startsAtMinute,
        estimateMinutes: row.estimateMinutes,
        title: row.title,
      },
      ctx,
    );
    if (Either.isLeft(created)) {
      const error: AllocationTermsRulesBroken | ProjectClosed = created.left;
      if (error._tag === 'ProjectClosed') report(row.row, closedProblem(project, error));
      else
        for (const rule of error.rules)
          report(row.row, workRuleProblem(rule, row, resource, project));
      continue;
    }
    for (const w of created.right.writes) {
      if (w.history.changeKind === 'created' && w.history.splitOf === null && w.before === null) {
        origin.set(w.allocationId, row.row);
      } else if (w.history.splitOf !== null) {
        const from = origin.get(w.history.splitOf);
        if (from !== undefined) origin.set(w.allocationId, from);
      }
    }
    writes.push(...created.right.writes);
    work = applied(work, created.right.writes);
  }

  const stored = folded(writes);
  const overflowOf = new Map(stored.map((w) => [w.allocationId as string, w.overflow]));
  const layouts: ImportRowLayout[] = [];
  for (const row of rows) {
    if (row.kind === 'leave') {
      const booked = leave.find((l) => origin.get(l.id) === row.row);
      if (booked === undefined) continue;
      layouts.push({
        row: row.row,
        kind: 'leave',
        startsOn: booked.startsOn,
        startsAtMinute: null,
        estimateMinutes: null,
        title: null,
        endsOn: booked.endsOn,
        endsAtMinute: null,
        parts: 1,
        needsAttention: false,
      });
      continue;
    }
    const parts = work.filter((a) => origin.get(a.id) === row.row);
    const head = parts[0];
    if (head === undefined) continue;
    const lastPiece = parts.flatMap((a) => a.pieces).at(-1);
    const placed = parts.reduce((sum, a) => sum + minutesOf(a), 0);
    layouts.push({
      row: row.row,
      kind: 'work',
      startsOn: head.startsOn,
      startsAtMinute: head.startsAtMinute,
      estimateMinutes: row.estimateMinutes,
      title: row.title,
      endsOn: lastPiece?.date ?? null,
      endsAtMinute: lastPiece?.endsAtMinute ?? null,
      parts: parts.length,
      needsAttention:
        placed < row.estimateMinutes ||
        parts.some((a) => {
          const o = overflowOf.get(a.id);
          return o !== undefined && (o.pastEmploymentEnd || o.pastProjectClose);
        }),
    });
  }
  return { problems, writes: stored, rows: layouts };
};
