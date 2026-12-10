import { type EmployeeId, PermissionDenied, Today, type UserId } from '@arv/kernel';
import { OrgApi } from '@arv/org';
import { type ProjectInfo, ProjectsApi } from '@arv/projects';
import { Effect, Option } from 'effect';
import type { AllocationId, IsoDate } from '../domain/allocation';
import type { LayoutPiece } from '../domain/effort-allocation';
import { AllocationNotFound } from '../domain/errors';
import { canViewBoard, employmentEndView, ProjectLabel, projectLabel } from '../domain/visibility';
import { VIEW_WHOLE_BOARD } from '../permissions';
import { AllocationRepository, type StoredEffortAllocation } from './ports';
import { type BoardViewer, requireBoardViewerOrOwner, withOwnEmployee } from './viewer';

interface ViewCommon {
  readonly id: AllocationId;
  readonly employeeId: EmployeeId;
  /**
   * Work: runs past the employment end or the project close date (AC-08); leave: past the
   * employment end (AC-21). `null` when the viewer may not see the mark (AC-22).
   */
  readonly needsAttention: boolean | null;
  /** The version the edit form or a drop sends back (AC-17). */
  readonly version: number;
  readonly lastChangedBy: UserId;
  readonly lastChangedAt: Date;
  readonly createdAt: Date;
}

/** A work allocation by start + estimate (schedule-effort-allocations D-01, D-18). */
export interface WorkAllocationView extends ViewCommon {
  readonly kind: 'work';
  readonly project: ProjectInfo;
  readonly title: string | null;
  readonly startsOn: IsoDate;
  readonly startsAtMinute: number;
  readonly estimateMinutes: number;
  /** Laid out by the clock (overtime D-01). */
  readonly byClock: boolean;
  /** The stored layout, cut at an employment end the viewer may not see (AC-22). */
  readonly pieces: ReadonlyArray<LayoutPiece>;
}

/** Leave by whole days (D-11). */
export interface LeaveAllocationView extends ViewCommon {
  readonly kind: 'leave';
  /** `null` when the viewer may not see the leave type: only «away» (AC-29). */
  readonly project: ProjectInfo | null;
  readonly startsOn: IsoDate;
  /** Cut at an employment end the viewer may not see (AC-22). */
  readonly endsOn: IsoDate;
}

/** One allocation as the edit form opens it, already redacted for the viewer (AC-07, AC-22, AC-29). */
export type AllocationView = WorkAllocationView | LeaveAllocationView;

/**
 * US-05: one allocation with the version the edit form must send back and who changed it last
 * (AC-07, AC-12b, AC-22, AC-29; schedule-effort-allocations AC-17, AC-21).
 *
 * - View-whole-board or edit-allocations, checked before anything is read; otherwise only the
 *   owner of the allocation, its person linked to their login (own-schedule-editing AC-09). Anyone
 *   else → `PermissionDenied`, also for an unknown id, so the answer doesn't reveal it exists.
 * - Unknown or removed → `AllocationNotFound` for a board viewer. So is one that starts after an
 *   employment end the viewer may not see: answering otherwise would reveal that the end exists
 *   (AC-22). An owner without board permissions gets `PermissionDenied` there too, the same answer
 *   as for a missing or foreign id.
 * - Leave shows as «away» without its project unless the viewer may see its type (AC-29).
 */
export const getAllocation = (id: AllocationId) =>
  Effect.gen(function* () {
    const allocations = yield* AllocationRepository;
    // Read once: by the owner check when the board check fails, else after it.
    const find = yield* Effect.cached(allocations.findAllocation(id));
    const boardViewer = yield* requireBoardViewerOrOwner(
      find.pipe(Effect.map(Option.map((stored) => stored.allocation.employeeId))),
    );
    const found = yield* find;
    if (Option.isNone(found))
      return yield* Effect.fail(new AllocationNotFound({ allocationId: id }));
    return yield* allocationView(boardViewer, found.value).pipe(
      Effect.catchTag('AllocationNotFound', (notFound) =>
        Effect.fail<AllocationNotFound | PermissionDenied>(
          canViewBoard(boardViewer.viewer)
            ? notFound
            : new PermissionDenied({ permission: VIEW_WHOLE_BOARD }),
        ),
      ),
    );
  });

/**
 * A stored allocation as the signed-in user may see it, e.g. the answer to their own save or the
 * current values of a version conflict (AC-17). Same access check and redaction as `getAllocation`:
 * a planner passes as a board viewer, an owner as the owner of their own allocation.
 */
export const viewAllocation = (stored: StoredEffortAllocation) =>
  Effect.flatMap(
    requireBoardViewerOrOwner(Effect.succeed(Option.some(stored.allocation.employeeId))),
    (boardViewer) => allocationView(boardViewer, stored),
  );

const allocationView = (boardViewer: BoardViewer, stored: StoredEffortAllocation) =>
  Effect.gen(function* () {
    const { allocation, lastChangedBy, lastChangedAt, createdAt } = stored;
    const id = allocation.id;

    const viewer = yield* withOwnEmployee(boardViewer);
    const today = yield* (yield* Today).date;
    const org = yield* OrgApi;
    const projectsApi = yield* ProjectsApi;
    const { resources } = yield* org.employmentTerms([allocation.employeeId], {
      from: today,
      to: today,
    });
    const [resource] = resources;
    // No foreign key across modules, but employee records are never deleted: a missing one is a defect.
    if (resource === undefined) {
      return yield* Effect.die(
        new Error(`allocation ${id} references unknown employee ${allocation.employeeId}`),
      );
    }
    const project = Option.getOrUndefined(yield* projectsApi.get(allocation.projectId));
    if (project === undefined) {
      return yield* Effect.die(
        new Error(`allocation ${id} references unknown project ${allocation.projectId}`),
      );
    }

    const end = employmentEndView(viewer, resource.employmentEnd);
    const until = end.allocationsUntil;
    if (until !== null && allocation.startsOn > until)
      return yield* Effect.fail(new AllocationNotFound({ allocationId: id }));
    const common = {
      id,
      employeeId: allocation.employeeId,
      version: allocation.version,
      lastChangedBy,
      lastChangedAt,
      createdAt,
    };
    const employmentEnd = resource.employmentEnd;

    if (allocation.kind === 'work') {
      const pastEnd =
        employmentEnd !== null && allocation.pieces.some((p) => p.date > employmentEnd);
      const close = project.closeDate;
      const pastClose = close !== null && allocation.pieces.some((p) => p.date > close);
      const view: AllocationView = {
        ...common,
        kind: 'work',
        project,
        title: allocation.title,
        startsOn: allocation.startsOn,
        startsAtMinute: allocation.startsAtMinute,
        estimateMinutes: allocation.estimateMinutes,
        byClock: allocation.byClock,
        pieces:
          until === null ? allocation.pieces : allocation.pieces.filter((p) => p.date <= until),
        needsAttention: end.needingAttention ? pastEnd || pastClose : null,
      };
      return view;
    }

    const label = projectLabel(viewer, resource.employeeId, {
      id: project.id,
      name: project.name,
      isLeave: project.type === 'leave',
    });
    const view: AllocationView = {
      ...common,
      kind: 'leave',
      project: ProjectLabel.$is('Away')(label) ? null : project,
      startsOn: allocation.startsOn,
      endsOn: until !== null && allocation.endsOn > until ? until : allocation.endsOn,
      needsAttention: end.needingAttention
        ? employmentEnd !== null && allocation.endsOn > employmentEnd
        : null,
    };
    return view;
  });
