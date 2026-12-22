import { type EmployeeId, Today, type UserId } from '@arv/kernel';
import { OrgApi } from '@arv/org';
import { type ProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Equal, Option } from 'effect';
import { type AllocationId, type IsoDate, Segment } from '../domain/allocation';
import type { AllocationTerms, ChangeKind } from '../domain/effort-allocation';
import { employmentEndView, ProjectLabel, projectLabel } from '../domain/visibility';
import { type Instant, monthsBefore } from './board';
import { type PageRequest, pageInOrder } from './page';
import { AllocationHistoryRepository, type StoredTermsHistoryEntry } from './ports';
import { requireBoardViewerOrOwner, withOwnEmployee } from './viewer';

/** How far back an allocation's history goes (AC-16); older entries are purged monthly. */
export const HISTORY_MONTHS = 12;

/** One change to an allocation, already redacted for the viewer (AC-16, AC-22, AC-29). */
export interface AllocationHistoryItem {
  readonly id: string;
  readonly allocationId: AllocationId;
  readonly employeeId: EmployeeId;
  /** `null` for leave whose type the viewer may not see: only «away» (AC-29). */
  readonly project: ProjectInfo | null;
  readonly away: boolean;
  readonly changeKind: ChangeKind;
  /**
   * Always `null` since schedule-effort-allocations: a change no longer applies «from» a day, the
   * before and after layouts say what changed (kept for the contract until T21).
   */
  readonly effectiveFrom: IsoDate | null;
  /**
   * The allocation before the change as segments: a work allocation's laid-out days, one segment
   * per day, or leave's whole days as one segment; `null` for `created` and `imported`.
   */
  readonly before: ReadonlyArray<Segment> | null;
  /** The same after the change; `null` for `removed`. */
  readonly after: ReadonlyArray<Segment> | null;
  /** A work allocation's start, end, estimate and title before the change (T21); `null` for leave. */
  readonly beforeSpan: HistorySpan | null;
  /** The same after the change; `null` for leave and `removed`. */
  readonly afterSpan: HistorySpan | null;
  /**
   * The allocation a part was split off from (D-06): set only on the `created` entry of a part a
   * split made, so it reads «Split off from …»; `null` otherwise. The part keeps its origin's
   * project and title, so the entry's own (already redacted) values name the origin.
   */
  readonly splitOf: AllocationId | null;
  /** On the `removed` entry of a part a join took (D-20): the part it joined; `null` otherwise. */
  readonly joinedInto: AllocationId | null;
  /** Who made the change: for a trim the user who closed the project, for an import the importer. */
  readonly changedBy: UserId;
  /** When the change was made. */
  readonly changedAt: Date;
}

/** A work allocation as a history entry shows it: start, computed end, estimate, title (T21, AC-16). */
export interface HistorySpan {
  readonly startsAt: Instant;
  readonly endsAt: Instant;
  readonly estimateMinutes: number;
  readonly title: string | null;
  /**
   * Laid out by the clock (overtime D-01); present (true) only then, so history records the mode
   * in before / after (overtime BRIEF «History») and ordinary entries read as before.
   */
  readonly byClock?: true;
}

/**
 * Work terms as a span the viewer may see: past a hidden employment end the end and the estimate
 * stop at it, as on the board (AC-22); nothing when the allocation starts after it. Leave has none.
 */
const spanOf = (terms: AllocationTerms | null, until: IsoDate | null): HistorySpan | null => {
  if (terms === null || terms.kind !== 'work') return null;
  if (until !== null && terms.startsOn > until) return null;
  const pieces = until === null ? terms.pieces : terms.pieces.filter((p) => p.date <= until);
  const startsAt = { date: terms.startsOn, minute: terms.startsAtMinute };
  const last = pieces.at(-1);
  const laidOut = pieces.reduce((sum, p) => sum + p.endsAtMinute - p.startsAtMinute, 0);
  return {
    startsAt,
    endsAt: last === undefined ? startsAt : { date: last.date, minute: last.endsAtMinute },
    estimateMinutes:
      pieces.length < terms.pieces.length
        ? Math.min(terms.estimateMinutes, laidOut)
        : terms.estimateMinutes,
    title: terms.title,
    ...(terms.byClock === true ? { byClock: true as const } : {}),
  };
};

/** Terms as the history contract's segments: one per laid-out work day, or the leave's days. */
const segmentsOf = (terms: AllocationTerms | null): ReadonlyArray<Segment> | null =>
  terms === null
    ? null
    : terms.kind === 'work'
      ? terms.pieces.map(
          (p) =>
            new Segment({
              startsOn: p.date,
              endsOn: p.date,
              startsAtMinute: p.startsAtMinute,
              endsAtMinute: p.endsAtMinute,
            }),
        )
      : [
          new Segment({
            startsOn: terms.startsOn,
            endsOn: terms.endsOn,
            startsAtMinute: null,
            endsAtMinute: null,
          }),
        ];

/** Segments as a viewer may see them: cut at a hidden employment end (AC-22). */
const cutAt = (
  segments: ReadonlyArray<Segment> | null,
  until: IsoDate | null,
): ReadonlyArray<Segment> | null =>
  segments === null || until === null
    ? segments
    : segments
        .filter((s) => s.startsOn <= until)
        .map((s) => (s.endsOn <= until ? s : new Segment({ ...s, endsOn: until })));

const isEmpty = (segments: ReadonlyArray<Segment> | null) =>
  segments === null || segments.length === 0;

const sameSegments = (a: ReadonlyArray<Segment> | null, b: ReadonlyArray<Segment> | null) =>
  a !== null &&
  b !== null &&
  a.length === b.length &&
  a.every((segment, i) => Equal.equals(segment, b[i]));

/**
 * Flow 7: an allocation's change history over the last 12 months, oldest first (AC-07a, AC-12b,
 * AC-16, AC-22, AC-29).
 *
 * - View-whole-board or edit-allocations, checked before anything is read (AC-12b); otherwise only
 *   the owner of the allocation, its person linked to their login (own-schedule-editing AC-09).
 *   Anyone else → `PermissionDenied`, also for an id with no entries.
 * - Every entry recorded in the last 12 months: creation or «imported», changes, splits, shifts
 *   and reflows (schedule-effort-allocations, by the user whose action caused them), trims (by the
 *   user who closed the project) and the removal, with who, when and the values before and after.
 *   Works after the allocation was deleted; an unknown id gives no entries.
 * - Leave shows as «away» without its project unless the viewer may see its type (AC-29).
 * - Past an employment end the viewer may not see, values are cut at the end and changes that only
 *   touch the days after it are left out, so the end does not leak (AC-22).
 */
export const getAllocationHistory = (allocationId: AllocationId) =>
  Effect.gen(function* () {
    const history = yield* AllocationHistoryRepository;
    const clock = yield* Today;
    // Read once: by the owner check when the board check fails, else after it.
    const read = yield* Effect.cached(
      Effect.gen(function* () {
        const today = yield* clock.date;
        const since = new Date(`${monthsBefore(today, HISTORY_MONTHS)}T00:00:00Z`);
        const listed = yield* history.listTermsForAllocation(allocationId, since);
        return {
          today,
          entries: [...listed].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
        };
      }),
    );
    const boardViewer = yield* requireBoardViewerOrOwner(
      read.pipe(
        Effect.map(({ entries }) => {
          // An allocation never changes its person; every entry names the same one.
          const first = entries[0]?.employeeId;
          return first !== undefined && entries.every((e) => e.employeeId === first)
            ? Option.some(first)
            : Option.none();
        }),
      ),
    );
    const { today, entries } = yield* read;
    if (entries.length === 0) return [] as ReadonlyArray<AllocationHistoryItem>;

    const viewer = yield* withOwnEmployee(boardViewer);
    const org = yield* OrgApi;
    const projectsApi = yield* ProjectsApi;
    const employeeIds = [...new Set(entries.map((e) => e.employeeId))];
    const { resources } = yield* org.employmentTerms(employeeIds, { from: today, to: today });
    const projectList = yield* projectsApi.listByIds([...new Set(entries.map((e) => e.projectId))]);
    const projects = new Map(projectList.map((p) => [p.id, p]));
    const ends = new Map(resources.map((r) => [r.employeeId, r.employmentEnd]));

    const redact = (stored: StoredTermsHistoryEntry): ReadonlyArray<AllocationHistoryItem> => {
      const project = projects.get(stored.projectId);
      // No foreign key across modules, but projects are never deleted: a missing one is a defect.
      if (project === undefined) {
        throw new Error(`history references unknown project ${stored.projectId}`);
      }
      const until = employmentEndView(viewer, ends.get(stored.employeeId) ?? null).allocationsUntil;
      const { entry } = stored;
      const fullBefore = segmentsOf(entry.before);
      const fullAfter = segmentsOf(entry.after);
      const before = cutAt(fullBefore, until);
      const after = cutAt(fullAfter, until);
      // A change can touch only days past the end: once cut, before and after are the same while
      // the full layouts differ, and showing it would reveal that something after the end moved.
      // A change that keeps the layout (a new title) shows.
      const afterHiddenEnd =
        until !== null && sameSegments(before, after) && !sameSegments(fullBefore, fullAfter);
      if (afterHiddenEnd || (isEmpty(before) && isEmpty(after))) return [];
      const label = projectLabel(viewer, stored.employeeId, {
        id: project.id,
        name: project.name,
        isLeave: project.type === 'leave',
      });
      return [
        {
          id: stored.id,
          allocationId: stored.allocationId,
          employeeId: stored.employeeId,
          project: ProjectLabel.$is('Away')(label) ? null : project,
          away: project.type === 'leave',
          changeKind: entry.changeKind,
          effectiveFrom: null,
          before,
          after,
          beforeSpan: spanOf(entry.before, until),
          afterSpan: spanOf(entry.after, until),
          splitOf: entry.splitOf,
          joinedInto: entry.joinedInto,
          changedBy: stored.changedBy,
          changedAt: stored.createdAt,
        },
      ];
    };
    const items: ReadonlyArray<AllocationHistoryItem> = entries.flatMap(redact);
    return items;
  });

/**
 * `listAllocationHistory`: one cursor page of `getAllocationHistory`, oldest first, with an
 * entry's id as the cursor. An unknown id gives an empty page.
 */
export const listAllocationHistory = (allocationId: AllocationId, page: PageRequest = {}) =>
  getAllocationHistory(allocationId).pipe(Effect.map((items) => pageInOrder(items, page)));
