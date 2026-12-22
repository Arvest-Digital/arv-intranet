import { EmployeeId, ProjectId } from '@arv/kernel';
import { Either, Option, Schema } from 'effect';
import { AllocationId, IsoDate } from './allocation';
import {
  type AllocationRule,
  AllocationRulesBroken,
  type AllocationTermsRule,
  AllocationTermsRulesBroken,
  AllocationVersionConflict,
  ProjectClosed,
} from './errors';
import { type DayPiece, type Instant, runAround } from './layout';
import {
  type QueuedAllocation,
  type ReflowChange,
  type ReflowOperation,
  type ReflowResult,
  reflow,
} from './reflow';
import type { WorkCalendar } from './work-calendar';

/**
 * The Allocation aggregate on start + estimate + title (schedule-effort-allocations ADR-0001, BRIEF
 * D-01, D-02, D-04–D-11, D-17, D-18; T05). A work allocation stores where it starts, its estimate
 * and an optional title; its per-day layout (`pieces`, one `allocation_segments` row per day, D-03)
 * is derived by `reflow` and stored on save. Leave stays a whole-day date range (D-11).
 *
 * Work commands take the person's whole work queue, check the edited allocation's rules, run
 * `reflow` and return every allocation to write with its history entry. Nothing before today is
 * frozen: a result that touches days before today says so (`touchesPast`) and the application asks
 * for confirmation (D-09, D-10).
 *
 * Decisions taken here (T05 notes):
 * - The 15-minute grid applies to what the user enters: a new start and a new estimate. Starts and
 *   estimates the system made (split parts, ripple, a part-timer's 15:24 day end) keep exact
 *   minutes, and a change that does not touch them does not re-check them.
 * - Period rules (employment period, project open at the start) are checked on the start of a
 *   create and on a changed start. Overflow past either limit is saved and flagged (D-17).
 * - An allocation of a project closed before today is refused for create, change and remove
 *   (`ProjectClosed`, resource-scheduling AC-11); other closed-project allocations are fixed blocks
 *   in the queue (ADR-0001 ruling 2).
 * - The smallest estimate is one grid step (15 minutes): > 0 and on the grid, nothing more.
 *
 * Replaces `allocation.ts` (date range + daily interval, effective-dated, past frozen) once T06 / T08
 * move its consumers; until then both live side by side.
 */

// ─── Values ──────────────────────────────────────────────────────────────────────────────────

/** Starts and estimates the user enters go in quarter hours (BRIEF D-01). */
export const STEP_MINUTES = 15;
/** BRIEF D-18, AC-16. */
export const TITLE_MAX_LENGTH = 200;
const MINUTES_PER_DAY = 1440;

/** One day of a work allocation's stored layout (D-03): whole minutes from midnight. */
export const LayoutPiece = Schema.Struct({
  date: IsoDate,
  startsAtMinute: Schema.Int,
  endsAtMinute: Schema.Int,
});
export type LayoutPiece = typeof LayoutPiece.Type;

/**
 * A work allocation: a start (date + minute of day), an estimate in minutes and an optional title.
 * The end is not stored: it is the end of the last piece. `pieces` may sum to less than the
 * estimate only for a calendar that can never work (incomplete record): that rest needs attention.
 */
export class WorkAllocation extends Schema.Class<WorkAllocation>('WorkAllocation')({
  kind: Schema.tag('work'),
  id: AllocationId,
  employeeId: EmployeeId,
  projectId: ProjectId,
  /** Optimistic-concurrency version (AC-17). */
  version: Schema.Int,
  startsOn: IsoDate,
  startsAtMinute: Schema.Int,
  estimateMinutes: Schema.Int,
  title: Schema.NullOr(Schema.String),
  pieces: Schema.Array(LayoutPiece),
  /**
   * For a part a split made (D-06): the original the first split started from, followed through
   * every later split (D-20). Parts with the same root join back when they become neighbours.
   * Null for an allocation never split off.
   */
  splitRoot: Schema.optionalWith(Schema.NullOr(AllocationId), { default: () => null }),
  /**
   * Laid out by the clock (overtime D-01, D-09): in clock time on any day but leave, past 24:00 on
   * from 00:00 of the next open day. False for ordinary work. Reflow keeps it on every relayout.
   */
  byClock: Schema.optionalWith(Schema.Boolean, { default: () => false }),
  /**
   * Where it was put (planner-tracker D-04): the queue may push it later and brings it back, never
   * earlier. Null for work stored before anchors (its start then counts).
   */
  anchor: Schema.optionalWith(Schema.NullOr(Schema.Struct({ date: IsoDate, minute: Schema.Int })), {
    default: () => null,
  }),
  /**
   * Follows the allocation before it in the queue (planner-tracker D-05). Left out for work stored
   * before anchors: the queue infers it from contact.
   */
  follows: Schema.optional(Schema.Boolean),
}) {}

/** Leave (D-11, AC-20): whole days, both dates inclusive; no time, estimate or title. */
export class LeaveAllocation extends Schema.Class<LeaveAllocation>('LeaveAllocation')({
  kind: Schema.tag('leave'),
  id: AllocationId,
  employeeId: EmployeeId,
  projectId: ProjectId,
  version: Schema.Int,
  startsOn: IsoDate,
  endsOn: IsoDate,
}) {}

export const Allocation = Schema.Union(WorkAllocation, LeaveAllocation);
export type Allocation = WorkAllocation | LeaveAllocation;

/** What history keeps of an allocation: its terms, without id, version or owner. */
export const WorkTerms = Schema.Struct({
  kind: Schema.Literal('work'),
  projectId: ProjectId,
  startsOn: IsoDate,
  startsAtMinute: Schema.Int,
  estimateMinutes: Schema.Int,
  title: Schema.NullOr(Schema.String),
  pieces: Schema.Array(LayoutPiece),
  /** Present (true) only for by-clock work (overtime BRIEF «History»), so ordinary terms read as before. */
  byClock: Schema.optional(Schema.Boolean),
});
export const LeaveTerms = Schema.Struct({
  kind: Schema.Literal('leave'),
  projectId: ProjectId,
  startsOn: IsoDate,
  endsOn: IsoDate,
});
export const AllocationTerms = Schema.Union(WorkTerms, LeaveTerms);
export type AllocationTerms = typeof AllocationTerms.Type;

export const termsOf = (a: Allocation): AllocationTerms =>
  a.kind === 'work'
    ? {
        kind: 'work',
        projectId: a.projectId,
        startsOn: a.startsOn,
        startsAtMinute: a.startsAtMinute,
        estimateMinutes: a.estimateMinutes,
        title: a.title,
        pieces: a.pieces,
        ...(a.byClock ? { byClock: true } : {}),
      }
    : { kind: 'leave', projectId: a.projectId, startsOn: a.startsOn, endsOn: a.endsOn };

/**
 * History kinds (BRIEF §3 defaults): `split` = cut by another allocation's start (D-06); `shifted`
 * = moved by someone else's change; `reflowed` = moved by an event (D-07); `trimmed` = estimate cut
 * at an employment end or close date (D-17); `joined` = took a neighbouring part of the same split
 * (D-20). A part created by a split is `created` with `splitOf`; a part a join took is `removed`
 * with `joinedInto`.
 */
export const ChangeKind = Schema.Literal(
  'created',
  'imported',
  'changed',
  'split',
  'shifted',
  'reflowed',
  'trimmed',
  'joined',
  'removed',
);
export type ChangeKind = typeof ChangeKind.Type;

/** What a command records in one allocation's history; the application adds who and when. */
export class HistoryEntry extends Schema.Class<HistoryEntry>('AllocationTermsHistoryEntry')({
  changeKind: ChangeKind,
  /** Null for a created allocation. */
  before: Schema.NullOr(AllocationTerms),
  /** Null for a removed allocation. */
  after: Schema.NullOr(AllocationTerms),
  /** For a part created by a split: the allocation it was cut from (AC-03). */
  splitOf: Schema.NullOr(AllocationId),
  /** For a part removed by a join (D-20, AC-23): the part it joined. */
  joinedInto: Schema.optionalWith(Schema.NullOr(AllocationId), { default: () => null }),
}) {}

/** Limits a write's layout runs past (D-17, AC-08): saved, marked needs attention. */
export interface Overflow {
  readonly pastEmploymentEnd: boolean;
  readonly pastProjectClose: boolean;
}

const NO_OVERFLOW: Overflow = { pastEmploymentEnd: false, pastProjectClose: false };

/**
 * One allocation to write. `before` null → insert; `after` null → delete; otherwise update where
 * the stored version is `before.version`. `after.version` is already the next version.
 */
export interface AllocationWrite {
  readonly allocationId: AllocationId;
  readonly before: Allocation | null;
  readonly after: Allocation | null;
  readonly history: HistoryEntry;
  /** This write changes days before today (D-09). */
  readonly touchesPast: boolean;
  readonly overflow: Overflow;
}

/**
 * A command's result: the operation's own allocation after it (null when removed or for an event),
 * every write, the operation's own first and the rest in queue order (the contract's «edited one
 * first»), and whether any of them touches days before today (D-09, AC-06: confirm before saving).
 */
export interface QueueUpdate<A extends Allocation = Allocation> {
  readonly allocation: A | null;
  readonly writes: ReadonlyArray<AllocationWrite>;
  readonly touchesPast: boolean;
}

// ─── Context ─────────────────────────────────────────────────────────────────────────────────

/** What work commands are checked and laid out against, read by the application. */
export interface QueueContext {
  readonly today: IsoDate;
  readonly employeeId: EmployeeId;
  /** The person's work calendar; its terms carry the employment period. */
  readonly calendar: WorkCalendar;
  /**
   * Close date of every project in the queue and of the edited one; a project missing here has no
   * close date. A date before today makes the project closed (AC-11) and its allocations fixed.
   */
  readonly projectCloseDates: ReadonlyMap<string, IsoDate>;
  /** Ids for new allocations: the created one and split parts. */
  readonly newId: () => AllocationId;
}

// ─── Rules ───────────────────────────────────────────────────────────────────────────────────

const onStep = (minutes: number): boolean =>
  Number.isInteger(minutes) && minutes % STEP_MINUTES === 0;

const startRules = (minute: number): AllocationTermsRule[] =>
  onStep(minute) && minute >= 0 && minute < MINUTES_PER_DAY ? [] : ['start_off_quarter_hour'];

const estimateRules = (minutes: number): AllocationTermsRule[] =>
  minutes <= 0 ? ['estimate_not_positive'] : onStep(minutes) ? [] : ['estimate_off_quarter_hour'];

const titleRules = (title: string | null): AllocationTermsRule[] =>
  title === null
    ? []
    : title.trim().length === 0
      ? ['title_blank']
      : title.length > TITLE_MAX_LENGTH
        ? ['title_too_long']
        : [];

const minDate = (a: IsoDate | null, b: IsoDate | null): IsoDate | null =>
  a === null ? b : b === null ? a : a < b ? a : b;

/** ADR-0001: the edited allocation starts inside the employment period and while its project is open. */
const startPeriodRules = (
  startsOn: IsoDate,
  projectCloseDate: IsoDate | null,
  calendar: WorkCalendar,
): { rules: AllocationTermsRule[]; lastBookableDate: IsoDate | null } => {
  const { employmentStart, employmentEnd } = calendar.terms;
  const rules: AllocationTermsRule[] = [];
  let lastBookableDate: IsoDate | null = null;
  if (
    (employmentStart !== null && startsOn < employmentStart) ||
    (employmentEnd !== null && startsOn > employmentEnd)
  ) {
    rules.push('outside_employment_period');
    lastBookableDate = minDate(lastBookableDate, employmentEnd);
  }
  if (projectCloseDate !== null && startsOn > projectCloseDate) {
    rules.push('past_project_close_date');
    lastBookableDate = minDate(lastBookableDate, projectCloseDate);
  }
  return { rules, lastBookableDate };
};

const termsBroken = (
  rules: ReadonlyArray<AllocationTermsRule>,
  lastBookableDate: IsoDate | null,
): Either.Either<never, AllocationTermsRulesBroken> =>
  Either.left(
    new AllocationTermsRulesBroken({
      rules: rules as [AllocationTermsRule, ...AllocationTermsRule[]],
      lastBookableDate,
    }),
  );

/** AC-11: a project is open until the end of its close date. */
const checkProjectOpen = (
  projectId: string,
  closeDate: IsoDate | null,
  today: IsoDate,
): Either.Either<void, ProjectClosed> =>
  closeDate !== null && closeDate < today
    ? Either.left(new ProjectClosed({ projectId, closeDate }))
    : Either.right(undefined);

/** AC-17: the command applies only to the version the user saw. */
const checkVersion = (
  allocation: Allocation,
  expectedVersion: number,
): Either.Either<void, AllocationVersionConflict> =>
  allocation.version === expectedVersion
    ? Either.right(undefined)
    : Either.left(
        new AllocationVersionConflict({
          allocationId: allocation.id,
          expectedVersion,
          currentVersion: allocation.version,
        }),
      );

// ─── Queue ↔ reflow ──────────────────────────────────────────────────────────────────────────

const closeDateOf = (ctx: Pick<QueueContext, 'projectCloseDates'>, projectId: string) =>
  ctx.projectCloseDates.get(projectId) ?? null;

const startOf = (a: WorkAllocation): Instant => ({ date: a.startsOn, minute: a.startsAtMinute });

const queued = (a: WorkAllocation, ctx: QueueContext): QueuedAllocation => ({
  id: a.id,
  projectId: a.projectId,
  title: a.title,
  start: startOf(a),
  estimateMinutes: a.estimateMinutes,
  pieces: a.pieces,
  projectCloseDate: closeDateOf(ctx, a.projectId),
  splitRoot: a.splitRoot,
  byClock: a.byClock,
  anchor: a.anchor,
  ...(a.follows === undefined ? {} : { follows: a.follows }),
});

const plainPieces = (pieces: ReadonlyArray<DayPiece>): LayoutPiece[] =>
  pieces.map((p) => ({
    date: p.date,
    startsAtMinute: p.startsAtMinute,
    endsAtMinute: p.endsAtMinute,
  }));

const KIND: Record<Exclude<ReflowChange, 'unchanged'>, ChangeKind> = {
  inserted: 'created',
  edited: 'changed',
  shifted: 'shifted',
  reflowed: 'reflowed',
  split: 'split',
  createdBySplit: 'created',
  joined: 'joined',
};

/**
 * The writes a reflow result asks for, the operation's own allocation (`ownId`) first. `titleOf`
 * lets a change keep a new title on its own allocation; reflow carries titles through otherwise.
 */
const writesOf = (
  result: ReflowResult,
  queue: ReadonlyArray<WorkAllocation>,
  ownId: string | null,
  ctx: QueueContext,
): AllocationWrite[] => {
  const stored = new Map(queue.map((a) => [a.id as string, a]));
  const writes: AllocationWrite[] = [];
  for (const r of result.queue) {
    if (r.change === 'unchanged') continue;
    const before = stored.get(r.id) ?? null;
    // Built from the stored allocations and the reflow's whole-minute layout: validating every
    // write again costs most of a gesture table's time (T10), so construction skips it.
    const after = new WorkAllocation(
      {
        id: r.id as AllocationId,
        employeeId: before?.employeeId ?? ctx.employeeId,
        projectId: r.projectId as ProjectId,
        version: before === null ? 1 : before.version + 1,
        startsOn: r.start.date,
        startsAtMinute: r.start.minute,
        estimateMinutes: r.estimateMinutes,
        title: r.title,
        pieces: plainPieces(r.pieces),
        splitRoot: r.splitRoot as AllocationId | null,
        byClock: r.byClock,
        anchor: r.anchor,
        follows: r.follows,
      },
      true,
    );
    writes.push({
      allocationId: after.id,
      before,
      after,
      history: new HistoryEntry(
        {
          changeKind: KIND[r.change],
          before: before === null ? null : termsOf(before),
          after: termsOf(after),
          splitOf: r.change === 'createdBySplit' ? (r.splitOf as AllocationId | null) : null,
          joinedInto: null,
        },
        true,
      ),
      touchesPast: r.touchesPast,
      overflow: r.overflow,
    });
  }
  // Removed first, in time order: the operation's own is moved to the front below.
  const removals: AllocationWrite[] = [];
  for (const r of result.removed) {
    const before = stored.get(r.id) ?? null;
    if (before === null) continue;
    removals.push({
      allocationId: before.id,
      before,
      after: null,
      history: new HistoryEntry({
        changeKind: 'removed',
        before: termsOf(before),
        after: null,
        splitOf: null,
      }),
      touchesPast: r.touchesPast,
      overflow: NO_OVERFLOW,
    });
  }
  writes.unshift(...removals);
  // Parts a join took (D-20): removed, `joinedInto` the part that stays.
  for (const j of result.joined) {
    const before = stored.get(j.id) ?? null;
    if (before === null) continue;
    writes.push({
      allocationId: before.id,
      before,
      after: null,
      history: new HistoryEntry({
        changeKind: 'removed',
        before: termsOf(before),
        after: null,
        splitOf: null,
        joinedInto: j.into as AllocationId,
      }),
      touchesPast: j.touchesPast,
      overflow: NO_OVERFLOW,
    });
  }
  const own = writes.filter((w) => w.allocationId === ownId);
  return [...own, ...writes.filter((w) => w.allocationId !== ownId)];
};

const runReflow = (
  queue: ReadonlyArray<WorkAllocation>,
  stored: ReadonlyArray<WorkAllocation>,
  operation: ReflowOperation,
  ownId: string | null,
  ctx: QueueContext,
): QueueUpdate<WorkAllocation> => {
  const result = reflow(
    queue.map((a) => queued(a, ctx)),
    operation,
    { calendar: ctx.calendar, today: ctx.today, newId: ctx.newId },
  );
  const writes = writesOf(result, stored, ownId, ctx);
  const own = writes.find((w) => w.allocationId === ownId)?.after;
  return {
    allocation: own?.kind === 'work' ? own : null,
    writes,
    touchesPast: writes.some((w) => w.touchesPast),
  };
};

const findIn = (queue: ReadonlyArray<WorkAllocation>, id: AllocationId): WorkAllocation => {
  const found = queue.find((a) => a.id === id);
  // The application loads the queue the allocation belongs to: a miss is a defect.
  if (found === undefined) throw new RangeError(`allocation ${id} is not in the queue`);
  return found;
};

// ─── Work commands ───────────────────────────────────────────────────────────────────────────

/** What a planner enters for new work (D-01, D-18). */
export interface NewWorkTerms {
  readonly projectId: ProjectId;
  /** A `leave`-type project takes leave only (`bookLeave`). */
  readonly isLeaveProject: boolean;
  readonly startsOn: IsoDate;
  readonly startsAtMinute: number;
  readonly estimateMinutes: number;
  readonly title: string | null;
  /** Laid out by the clock (overtime D-01); left out = ordinary work. */
  readonly byClock?: boolean;
}

/**
 * Creates a work allocation in the person's queue (AC-01, AC-03, AC-04): checks the grid, the
 * title and the period rules, then inserts it, splitting what its start falls inside and pushing
 * the chain behind it. A start before today is allowed and flagged (D-09). Refused as
 * `ProjectClosed` when the project closed before today (AC-11). Every broken rule is listed.
 */
export const createWorkAllocation = (
  queue: ReadonlyArray<WorkAllocation>,
  terms: NewWorkTerms,
  ctx: QueueContext,
): Either.Either<QueueUpdate<WorkAllocation>, AllocationTermsRulesBroken | ProjectClosed> =>
  Either.gen(function* () {
    const closeDate = closeDateOf(ctx, terms.projectId);
    yield* checkProjectOpen(terms.projectId, closeDate, ctx.today);
    const period = startPeriodRules(terms.startsOn, closeDate, ctx.calendar);
    const rules: AllocationTermsRule[] = [
      ...startRules(terms.startsAtMinute),
      ...estimateRules(terms.estimateMinutes),
      ...period.rules,
      ...titleRules(terms.title),
      ...(terms.isLeaveProject ? (['work_on_leave_project'] as const) : []),
    ];
    if (rules.length > 0) return yield* termsBroken(rules, period.lastBookableDate);
    const id = ctx.newId();
    const update = runReflow(
      queue,
      queue,
      {
        kind: 'insert',
        allocation: {
          id,
          projectId: terms.projectId,
          title: terms.title,
          start: { date: terms.startsOn, minute: terms.startsAtMinute },
          estimateMinutes: terms.estimateMinutes,
          projectCloseDate: closeDate,
          byClock: terms.byClock ?? false,
        },
      },
      id,
      ctx,
    );
    return update;
  });

/** A change to a work allocation; fields left out keep their value, `title: null` clears it. */
export interface WorkChange {
  readonly startsOn?: IsoDate;
  readonly startsAtMinute?: number;
  readonly estimateMinutes?: number;
  readonly title?: string | null;
  /** Switches the layout mode (overtime D-01): relaid out from its start with the new mode. */
  readonly byClock?: boolean;
  /**
   * Edits the run of this day alone (planner-tracker D-03, D-11): its piece and the pieces glued to
   * it through midnight become a part of their own, put at the new start (default: the run's
   * start) with the new estimate (default: the run's minutes) and mode; the other days stay where
   * they are. A booking that is one run takes the change whole. The title is left as it is.
   */
  readonly detachDay?: IsoDate;
  /**
   * Follow the allocation before it (`true`), or stay anchored at the current start (`false`):
   * planner-tracker D-05. Only alone; it moves nothing else of the allocation itself.
   */
  readonly follows?: boolean;
}

const touchesDaysBefore = (a: WorkAllocation, today: IsoDate): boolean =>
  a.startsOn < today || a.pieces.some((p) => p.date < today);

/**
 * Changes a work allocation (AC-04, AC-05, AC-06, AC-10, AC-16). A new start moves it (D-12: its
 * estimate, new or kept, laid out from there; split what it lands inside, push what follows); a new
 * estimate alone resizes its end (D-14: grow pushes, shrink pulls the chain); a new title alone
 * writes only this allocation. Changes in the past are allowed and flagged (D-09, D-10); a title
 * change on an allocation that ran before today touches the past too. A change that changes
 * nothing writes nothing.
 */
export const changeWorkAllocation = (
  queue: ReadonlyArray<WorkAllocation>,
  id: AllocationId,
  expectedVersion: number,
  change: WorkChange,
  ctx: QueueContext,
): Either.Either<
  QueueUpdate<WorkAllocation>,
  AllocationTermsRulesBroken | ProjectClosed | AllocationVersionConflict
> =>
  Either.gen(function* () {
    const current = findIn(queue, id);
    yield* checkVersion(current, expectedVersion);
    const closeDate = closeDateOf(ctx, current.projectId);
    yield* checkProjectOpen(current.projectId, closeDate, ctx.today);

    if (change.follows !== undefined) {
      return runReflow(queue, queue, { kind: 'link', id, follows: change.follows }, id, ctx);
    }
    if (change.detachDay !== undefined) {
      const day = change.detachDay;
      const run = runAround(current.pieces, day);
      const first = run[0];
      if (first === undefined) return yield* termsBroken(['detach_day_not_in_booking'], null);
      // A booking that is one run takes the change whole (D-11), below.
      if (run.length < current.pieces.length) {
        const to = {
          date: change.startsOn ?? first.date,
          minute: change.startsAtMinute ?? first.startsAtMinute,
        };
        const runMinutes = run.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0);
        const estimateMinutes = change.estimateMinutes ?? runMinutes;
        const byClock = change.byClock ?? current.byClock;
        if (
          to.date === first.date &&
          to.minute === first.startsAtMinute &&
          estimateMinutes === runMinutes &&
          byClock === current.byClock
        ) {
          return { allocation: current, writes: [], touchesPast: false };
        }
        const period = startPeriodRules(to.date, closeDate, ctx.calendar);
        const rules = [
          ...startRules(to.minute),
          ...(change.estimateMinutes === undefined ? [] : estimateRules(estimateMinutes)),
          ...period.rules,
        ];
        if (rules.length > 0) return yield* termsBroken(rules, period.lastBookableDate);
        return runReflow(
          queue,
          queue,
          { kind: 'detach', id, date: day, start: to, estimateMinutes, byClock },
          id,
          ctx,
        );
      }
    }

    const startsOn = change.startsOn ?? current.startsOn;
    const startsAtMinute = change.startsAtMinute ?? current.startsAtMinute;
    const estimateMinutes = change.estimateMinutes ?? current.estimateMinutes;
    const title = change.title === undefined ? current.title : change.title;
    const byClock = change.byClock ?? current.byClock;
    const startChanged = startsOn !== current.startsOn || startsAtMinute !== current.startsAtMinute;
    const estimateChanged = estimateMinutes !== current.estimateMinutes;
    const titleChanged = title !== current.title;
    const modeChanged = byClock !== current.byClock;

    const period = startChanged
      ? startPeriodRules(startsOn, closeDate, ctx.calendar)
      : { rules: [], lastBookableDate: null };
    const rules: AllocationTermsRule[] = [
      ...(startChanged ? startRules(startsAtMinute) : []),
      ...(estimateChanged ? estimateRules(estimateMinutes) : []),
      ...period.rules,
      ...(titleChanged ? titleRules(title) : []),
    ];
    if (rules.length > 0) return yield* termsBroken(rules, period.lastBookableDate);

    if (!startChanged && !estimateChanged && !titleChanged && !modeChanged) {
      return { allocation: current, writes: [], touchesPast: false };
    }
    const titlePast = titleChanged && touchesDaysBefore(current, ctx.today);

    if (!startChanged && !estimateChanged && !modeChanged) {
      const after = new WorkAllocation({ ...current, title, version: current.version + 1 });
      const write: AllocationWrite = {
        allocationId: id,
        before: current,
        after,
        history: new HistoryEntry({
          changeKind: 'changed',
          before: termsOf(current),
          after: termsOf(after),
          splitOf: null,
        }),
        touchesPast: titlePast,
        overflow: overflowOf(after, ctx),
      };
      return { allocation: after, writes: [write], touchesPast: titlePast };
    }

    // Reflow carries the edited allocation's title, mode and, for a move or a mode change, its
    // new estimate.
    const edited = new WorkAllocation({ ...current, title, estimateMinutes, byClock });
    const input = queue.map((a) => (a.id === id ? edited : a));
    const operation: ReflowOperation = startChanged
      ? { kind: 'move', id, start: { date: startsOn, minute: startsAtMinute } }
      : modeChanged
        ? { kind: 'relayout', id }
        : { kind: 'resizeEnd', id, estimateMinutes };
    const update = runReflow(input, queue, operation, id, ctx);
    if (!titlePast) return update;
    return {
      ...update,
      writes: update.writes.map((w) => (w.allocationId === id ? { ...w, touchesPast: true } : w)),
      touchesPast: true,
    };
  });

/**
 * Removes a work allocation whole, past days included, and pulls the contiguous chain behind it
 * back to where it started (AC-05). Removing one that ran before today is allowed and flagged
 * (D-09). Refused when its project closed before today (AC-11).
 *
 * `also`: other allocations of the queue removed in the same save, the other parts of its split
 * when the whole split goes (D-21, AC-24, `splitPartsOf`). Only `id`'s version is checked: the
 * others are taken as the queue holds them, read under the person's lock. They close up one after
 * the other in time order, each written `removed`.
 */
export const removeWorkAllocation = (
  queue: ReadonlyArray<WorkAllocation>,
  id: AllocationId,
  expectedVersion: number,
  ctx: QueueContext,
  also: ReadonlyArray<AllocationId> = [],
): Either.Either<QueueUpdate<WorkAllocation>, ProjectClosed | AllocationVersionConflict> =>
  Either.gen(function* () {
    const current = findIn(queue, id);
    yield* checkVersion(current, expectedVersion);
    yield* checkProjectOpen(current.projectId, closeDateOf(ctx, current.projectId), ctx.today);
    for (const other of also) {
      const part = findIn(queue, other);
      yield* checkProjectOpen(part.projectId, closeDateOf(ctx, part.projectId), ctx.today);
    }
    const others = also.filter((other) => other !== id);
    return runReflow(queue, queue, { kind: 'remove', id, also: others }, id, ctx);
  });

/**
 * The parts of the split `id` belongs to (D-06, D-20, D-21): every work allocation in `queue` with
 * the same original (`splitRoot`, or the allocation itself for the original), `id`'s own included,
 * in time order. Just `id` for an allocation never split, or whose other parts are gone; empty when
 * the queue does not hold it.
 */
export const splitPartsOf = (
  queue: ReadonlyArray<WorkAllocation>,
  id: AllocationId,
): ReadonlyArray<WorkAllocation> => {
  const target = queue.find((a) => a.id === id);
  if (target === undefined) return [];
  const root = target.splitRoot ?? target.id;
  return queue
    .filter((a) => (a.splitRoot ?? a.id) === root)
    .sort((a, b) =>
      a.startsOn === b.startsOn
        ? a.startsAtMinute - b.startsAtMinute
        : a.startsOn < b.startsOn
          ? -1
          : 1,
    );
};

/**
 * Recalculates the person's queue after a work-calendar event (D-07, D-08, AC-07): `before` is the
 * calendar the stored layouts were made on, `ctx.calendar` the new one; nothing before `floor`
 * (today) moves. Moved allocations are `reflowed`. No rules to break: events are not refused here.
 */
export const recalculateQueue = (
  queue: ReadonlyArray<WorkAllocation>,
  before: WorkCalendar,
  floor: IsoDate,
  ctx: QueueContext,
): Either.Either<QueueUpdate<WorkAllocation>, never> =>
  Either.right(runReflow(queue, queue, { kind: 'recalculate', before, floor }, null, ctx));

const overflowOf = (a: WorkAllocation, ctx: QueueContext): Overflow => {
  const end = ctx.calendar.terms.employmentEnd;
  const close = closeDateOf(ctx, a.projectId);
  return {
    pastEmploymentEnd: end !== null && a.pieces.some((p) => p.date > end),
    pastProjectClose: close !== null && a.pieces.some((p) => p.date > close),
  };
};

/**
 * Cuts a work allocation's estimate at `lastDate`, an employment end or a project close date (D-17,
 * AC-08): pieces after it go and the estimate becomes what is left (`trimmed`); an allocation with
 * nothing left goes (`removed`). `None` when nothing runs past it. A date before today is refused:
 * trimming never rewrites the past (D-08). Whether the chain behind is pulled is T09's call.
 */
export const trimAt = (
  allocation: WorkAllocation,
  lastDate: IsoDate,
  ctx: Pick<QueueContext, 'today'>,
): Either.Either<Option.Option<AllocationWrite>, AllocationRulesBroken> => {
  if (lastDate < ctx.today) {
    const rules: [AllocationRule] = ['close_date_before_today'];
    return Either.left(new AllocationRulesBroken({ rules, lastBookableDate: null }));
  }
  const kept = allocation.pieces.filter((p) => p.date <= lastDate);
  if (kept.length === allocation.pieces.length && allocation.startsOn <= lastDate) {
    return Either.right(Option.none());
  }
  const removed = kept.length === 0;
  const after = removed
    ? null
    : new WorkAllocation({
        ...allocation,
        version: allocation.version + 1,
        estimateMinutes: kept.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0),
        pieces: kept,
      });
  return Either.right(
    Option.some({
      allocationId: allocation.id,
      before: allocation,
      after,
      history: new HistoryEntry({
        changeKind: removed ? 'removed' : 'trimmed',
        before: termsOf(allocation),
        after: after === null ? null : termsOf(after),
        splitOf: null,
      }),
      touchesPast: false,
      overflow: NO_OVERFLOW,
    }),
  );
};

// ─── Leave (D-11, AC-20) ─────────────────────────────────────────────────────────────────────

/** The facts leave is checked against; a null bound or close date means no limit on that side. */
export interface LeaveContext {
  readonly today: IsoDate;
  readonly employeeId: EmployeeId;
  readonly employment: { readonly startsOn: IsoDate | null; readonly endsOn: IsoDate | null };
  readonly projectCloseDate: IsoDate | null;
}

/** The whole days a leave booking covers, both dates inclusive. */
export interface LeavePeriod {
  readonly startsOn: IsoDate;
  readonly endsOn: IsoDate;
}

const leaveRules = (
  period: LeavePeriod,
  ctx: LeaveContext,
): { rules: AllocationRule[]; lastBookableDate: IsoDate | null } => {
  const rules: AllocationRule[] = [];
  let lastBookableDate: IsoDate | null = null;
  if (period.endsOn < period.startsOn) rules.push('end_before_start');
  const { startsOn: first, endsOn: last } = ctx.employment;
  const outside = (d: IsoDate) => (first !== null && d < first) || (last !== null && d > last);
  if (outside(period.startsOn) || outside(period.endsOn)) {
    rules.push('outside_employment_period');
    lastBookableDate = minDate(lastBookableDate, last);
  }
  if (ctx.projectCloseDate !== null && period.endsOn > ctx.projectCloseDate) {
    rules.push('past_project_close_date');
    lastBookableDate = minDate(lastBookableDate, ctx.projectCloseDate);
  }
  return { rules, lastBookableDate };
};

const rulesBroken = (
  rules: ReadonlyArray<AllocationRule>,
  lastBookableDate: IsoDate | null,
): Either.Either<never, AllocationRulesBroken> =>
  Either.left(
    new AllocationRulesBroken({
      rules: rules as [AllocationRule, ...AllocationRule[]],
      lastBookableDate,
    }),
  );

/** The days of `[startsOn, endsOn]` before `today`, null when there are none. */
const pastPart = (p: LeavePeriod, today: IsoDate): string | null =>
  p.startsOn < today ? `${p.startsOn}/${p.endsOn < today ? p.endsOn : 'today'}` : null;

const leaveWrite = (
  before: LeaveAllocation | null,
  after: LeaveAllocation | null,
  changeKind: ChangeKind,
  today: IsoDate,
): QueueUpdate<LeaveAllocation> => {
  const touchesPast =
    (before === null ? null : pastPart(before, today)) !==
    (after === null ? null : pastPart(after, today));
  const write: AllocationWrite = {
    allocationId: (after ?? before)?.id as AllocationId,
    before,
    after,
    history: new HistoryEntry({
      changeKind,
      before: before === null ? null : termsOf(before),
      after: after === null ? null : termsOf(after),
      splitOf: null,
    }),
    touchesPast,
    overflow: NO_OVERFLOW,
  };
  return { allocation: after, writes: [write], touchesPast };
};

/**
 * Books leave (D-11, AC-15, AC-20): whole days on a `leave`-type project. Rules: leave-type
 * project, end not before start, inside the employment period, not past the close date; refused as
 * `ProjectClosed` when the project closed before today. Leave in the past is allowed and flagged
 * (D-09). Reflowing the person's work around it is the application's (T08, `recalculateQueue`).
 */
export const bookLeave = (
  projectId: ProjectId,
  isLeaveProject: boolean,
  period: LeavePeriod,
  id: AllocationId,
  ctx: LeaveContext,
): Either.Either<QueueUpdate<LeaveAllocation>, AllocationRulesBroken | ProjectClosed> =>
  Either.gen(function* () {
    yield* checkProjectOpen(projectId, ctx.projectCloseDate, ctx.today);
    const checked = leaveRules(period, ctx);
    const rules: AllocationRule[] = [
      ...(isLeaveProject ? [] : (['not_a_leave_project'] as const)),
      ...checked.rules,
    ];
    if (rules.length > 0) return yield* rulesBroken(rules, checked.lastBookableDate);
    const after = new LeaveAllocation({
      id,
      employeeId: ctx.employeeId,
      projectId,
      version: 1,
      startsOn: period.startsOn,
      endsOn: period.endsOn,
    });
    return leaveWrite(null, after, 'created', ctx.today);
  });

/** Changes a leave booking's dates (D-11); a date left out keeps its value. Same rules as booking. */
export const changeLeave = (
  leave: LeaveAllocation,
  expectedVersion: number,
  change: Partial<LeavePeriod>,
  ctx: LeaveContext,
): Either.Either<
  QueueUpdate<LeaveAllocation>,
  AllocationRulesBroken | ProjectClosed | AllocationVersionConflict
> =>
  Either.gen(function* () {
    yield* checkVersion(leave, expectedVersion);
    yield* checkProjectOpen(leave.projectId, ctx.projectCloseDate, ctx.today);
    const period = {
      startsOn: change.startsOn ?? leave.startsOn,
      endsOn: change.endsOn ?? leave.endsOn,
    };
    const checked = leaveRules(period, ctx);
    if (checked.rules.length > 0)
      return yield* rulesBroken(checked.rules, checked.lastBookableDate);
    const after = new LeaveAllocation({ ...leave, ...period, version: leave.version + 1 });
    return leaveWrite(leave, after, 'changed', ctx.today);
  });

/**
 * Removes a leave booking whole (D-11), past days included and flagged (D-09). Allowed past the
 * employment end (resource-scheduling AC-21b); refused when the project closed before today.
 */
export const removeLeave = (
  leave: LeaveAllocation,
  expectedVersion: number,
  ctx: Pick<LeaveContext, 'today' | 'projectCloseDate'>,
): Either.Either<QueueUpdate<LeaveAllocation>, ProjectClosed | AllocationVersionConflict> =>
  Either.gen(function* () {
    yield* checkVersion(leave, expectedVersion);
    yield* checkProjectOpen(leave.projectId, ctx.projectCloseDate, ctx.today);
    return leaveWrite(leave, null, 'removed', ctx.today);
  });
