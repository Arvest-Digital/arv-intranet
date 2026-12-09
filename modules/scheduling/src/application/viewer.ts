import {
  Actor,
  CurrentActor,
  type EmployeeId,
  PermissionDenied,
  type ProjectId,
  Unauthenticated,
  type UserId,
} from '@arv/kernel';
import { OrgApi } from '@arv/org';
import { ProjectsApi } from '@arv/projects';
import { Data, Effect, Option } from 'effect';
import type { IsoDate } from '../domain/allocation';
import type { AllocationWrite } from '../domain/effort-allocation';
import type { AllocationRulesBroken, AllocationTermsRulesBroken } from '../domain/errors';
import {
  canEdit,
  canViewBoard,
  employmentEndView,
  refusalUntil,
  type Viewer,
  viewerOf,
  writesUntil,
  writeUntil,
} from '../domain/visibility';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { PastChangeNeedsConfirmation } from './errors';
import type { StoredEffortAllocation } from './ports';

/** A signed-in viewer of the board, before their own employee record is looked up. */
export interface BoardViewer {
  readonly userId: UserId;
  readonly viewer: Viewer;
}

/**
 * The board, the free list and allocation history need view-whole-board or edit-allocations on
 * this call's actor (AC-03, AC-12b, AC-14); checked before anything is read. Anonymous →
 * `Unauthenticated`; otherwise missing both → `PermissionDenied` naming view-whole-board.
 */
export const requireBoardViewer: Effect.Effect<
  BoardViewer,
  PermissionDenied | Unauthenticated,
  CurrentActor
> = Effect.flatMap(
  CurrentActor,
  Actor.$match({
    Anonymous: () => Effect.fail(new Unauthenticated({})),
    User: (user) => {
      const viewer = viewerOf(user, null);
      return canViewBoard(viewer)
        ? Effect.succeed({ userId: user.id, viewer })
        : Effect.fail(new PermissionDenied({ permission: VIEW_WHOLE_BOARD }));
    },
  }),
);

/** The employee record the login is linked to, if any. */
const ownEmployeeOf = (userId: UserId) =>
  Effect.flatMap(OrgApi, (org) => org.employeeByLogin(userId)).pipe(
    Effect.map(Option.map((resource) => resource.employeeId)),
  );

/**
 * `requireBoardViewer`, or else the owner of one allocation (own-schedule-editing AC-09): a user
 * whose login is linked to the allocation's person (`ownerOf`, run only when the board check
 * fails and the login is linked to an employee). Board viewers are let through before anything is read, as before. Anyone else, and a
 * non-board viewer asking for an allocation `ownerOf` doesn't find → the board check's
 * `PermissionDenied`, so the answer doesn't reveal whether it exists. Redaction stays the viewer's:
 * an owner without board permissions sees what their own schedule shows.
 */
export const requireBoardViewerOrOwner = <E, R>(
  ownerOf: Effect.Effect<Option.Option<EmployeeId>, E, R>,
): Effect.Effect<BoardViewer, PermissionDenied | Unauthenticated | E, CurrentActor | OrgApi | R> =>
  Effect.flatMap(
    CurrentActor,
    Actor.$match({
      Anonymous: () => Effect.fail(new Unauthenticated({})),
      User: (user) => {
        const boardViewer: BoardViewer = { userId: user.id, viewer: viewerOf(user, null) };
        if (canViewBoard(boardViewer.viewer)) return Effect.succeed(boardViewer);
        return Effect.gen(function* () {
          // A login linked to no employee owns nothing: nothing else is read.
          const own = yield* ownEmployeeOf(user.id);
          const owner = Option.isSome(own) ? yield* ownerOf : Option.none();
          if (Option.isSome(owner) && Option.isSome(own) && owner.value === own.value) {
            return boardViewer;
          }
          return yield* new PermissionDenied({ permission: VIEW_WHOLE_BOARD });
        });
      },
    }),
  );

/** The viewer with the resource their login is linked to, if any: they see their own leave type (AC-29). */
export const withOwnEmployee = ({ userId, viewer }: BoardViewer) =>
  ownEmployeeOf(userId).pipe(
    Effect.map((own): Viewer => ({ ...viewer, ownEmployeeId: Option.getOrNull(own) })),
  );

/**
 * Who may write allocations (own-schedule-editing ADR-0001): a planner, holding
 * `scheduling:edit-allocations`, writes anyone's work and leave; an owner writes only their own
 * work allocations, as the employee linked to their login.
 */
export type AllocationWriter = Data.TaggedEnum<{
  Planner: Record<never, never>;
  Owner: {
    readonly employeeId: EmployeeId;
    /**
     * The last date of their own allocations they may see: their employment end when they may not
     * see it (no manage-employee-records), else `null`, no cut-off (`employmentEndView`, AC-22).
     * Previews, gesture outcomes and save results are cut there (own-schedule-editing AC-10).
     */
    readonly allocationsUntil: IsoDate | null;
  };
}>;
export const AllocationWriter = Data.taggedEnum<AllocationWriter>();

/** The answer to an owner who may not write: the same as before owners could write at all. */
const writeDenied = () => new PermissionDenied({ permission: EDIT_ALLOCATIONS });

/**
 * The one write policy of create, change, remove, the layout preview and the gesture outcomes
 * (own-schedule-editing ADR-0001). Checked first, on this call's actor.
 *
 * - Anonymous → `Unauthenticated`.
 * - edit-allocations → `Planner`, nothing read.
 * - Otherwise the employee linked to the login (`OrgApi.employeeByLogin`) → `Owner`; none →
 *   `PermissionDenied` naming edit-allocations, as a write without it always answered.
 *
 * The use case then checks the target with `requireOwnWork` or `requireOwnCreate`.
 */
export const requireAllocationWriter: Effect.Effect<
  AllocationWriter,
  PermissionDenied | Unauthenticated,
  CurrentActor | OrgApi
> = Effect.flatMap(
  CurrentActor,
  Actor.$match({
    Anonymous: () => Effect.fail(new Unauthenticated({})),
    User: (user) =>
      canEdit(viewerOf(user, null))
        ? Effect.succeed(AllocationWriter.Planner())
        : Effect.flatMap(OrgApi, (org) => org.employeeByLogin(user.id)).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(writeDenied()),
                onSome: ({ employeeId, employmentEnd }) =>
                  Effect.succeed(
                    AllocationWriter.Owner({
                      employeeId,
                      allocationsUntil: employmentEndView(viewerOf(user, employeeId), employmentEnd)
                        .allocationsUntil,
                    }),
                  ),
              }),
            ),
          ),
  }),
);

/**
 * The last date of the target's allocations this writer may see in a preview, a gesture table or a
 * save result (own-schedule-editing AC-10): `null` for a planner, who sees employment ends.
 */
export const writerSeesUntil = (writer: AllocationWriter): IsoDate | null =>
  AllocationWriter.$match(writer, {
    Planner: () => null,
    Owner: ({ allocationsUntil }) => allocationsUntil,
  });

/**
 * A change, removal, preview of a change or gesture table of a stored allocation (AC-07, AC-08).
 * A planner passes whatever was found, the use case answers a missing one as before. An owner
 * passes only their own work allocation; a missing, foreign or leave one, or one wholly after an
 * employment end they may not see (as `getAllocation` answers it) → `PermissionDenied`, the same
 * answer for each, before any version, rules or past check.
 */
export const requireOwnWork = (
  writer: AllocationWriter,
  found: Option.Option<StoredEffortAllocation>,
): Effect.Effect<void, PermissionDenied> =>
  AllocationWriter.$match(writer, {
    Planner: () => Effect.void,
    Owner: ({ employeeId, allocationsUntil }) =>
      Option.isSome(found) &&
      found.value.allocation.kind === 'work' &&
      found.value.allocation.employeeId === employeeId &&
      // Wholly after an employment end they may not see: as if it did not exist (AC-10, AC-22).
      (allocationsUntil === null || found.value.allocation.startsOn <= allocationsUntil)
        ? Effect.void
        : Effect.fail(writeDenied()),
  });

/**
 * A create, or its layout preview (AC-03, AC-04): a planner books anyone on any project. An owner
 * books only themselves, only on a project they are a member of (`ProjectsApi.isMember`; membership
 * gates creation only). Otherwise → `PermissionDenied`, before anything else is read.
 */
export const requireOwnCreate = (
  writer: AllocationWriter,
  target: { readonly employeeId: EmployeeId; readonly projectId: ProjectId },
): Effect.Effect<void, PermissionDenied, ProjectsApi> =>
  AllocationWriter.$match(writer, {
    Planner: () => Effect.void,
    Owner: ({ employeeId }) =>
      target.employeeId !== employeeId
        ? Effect.fail(writeDenied())
        : Effect.flatMap(ProjectsApi, (projects) =>
            projects.isMember(target.projectId, employeeId),
          ).pipe(Effect.flatMap((member) => (member ? Effect.void : Effect.fail(writeDenied())))),
  });

/** A failure as a writer whose own allocations stop at `until` may see it (AC-10). */
const failureUntil = <E>(until: IsoDate, error: E): E => {
  const tagged = error as { readonly _tag?: string };
  switch (tagged._tag) {
    case 'AllocationTermsRulesBroken':
    case 'AllocationRulesBroken':
      return refusalUntil(until, error as AllocationTermsRulesBroken | AllocationRulesBroken) as E;
    case 'PastChangeNeedsConfirmation': {
      const [edited, ...rest] = (error as PastChangeNeedsConfirmation).affected;
      // The edited allocation touches days before today, so part of it always shows.
      const first: AllocationWrite = writeUntil(until)(edited) ?? {
        ...edited,
        overflow: { ...edited.overflow, pastEmploymentEnd: false },
      };
      return new PastChangeNeedsConfirmation({
        affected: [first, ...writesUntil(until, rest)],
      }) as E;
    }
    default:
      return error;
  }
};

/**
 * A save's failures as the writer may see them (own-schedule-editing AC-10): for an owner who may
 * not see their employment end, the past confirmation lists nothing after it and marks nothing past
 * it, and a period refusal names no last bookable day. Planners' failures pass unchanged.
 */
export const failuresSeenBy =
  (writer: AllocationWriter) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
    const until = writerSeesUntil(writer);
    return until === null ? effect : Effect.mapError(effect, (e) => failureUntil(until, e));
  };

/**
 * A save result as the writer may see it (own-schedule-editing AC-10): what else moved, cut at an
 * employment end they may not see. The saved allocation itself is redacted by `viewAllocation`.
 */
export const shiftedSeenBy =
  (writer: AllocationWriter) =>
  <T extends { readonly shifted: ReadonlyArray<AllocationWrite> }>(result: T): T => {
    const until = writerSeesUntil(writer);
    return until === null ? result : { ...result, shifted: writesUntil(until, result.shifted) };
  };
