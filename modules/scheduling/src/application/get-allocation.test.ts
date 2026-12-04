import {
  Actor,
  type EmployeeId,
  PermissionDenied,
  type ProjectId,
  Unauthenticated,
  UserId,
} from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { AllocationId } from '../domain/allocation';
import { HistoryEntry, type LayoutPiece } from '../domain/effort-allocation';
import { AllocationNotFound } from '../domain/errors';
import { EDIT_ALLOCATIONS, SEE_LEAVE_REASONS, VIEW_WHOLE_BOARD } from '../permissions';
import { getAllocation } from './get-allocation';
import { listAllocationHistory } from './history';
import { resolveRefs } from './refs';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026.
const day = (date: string): LayoutPiece => ({ date, startsAtMinute: 540, endsAtMinute: 1020 });

let fakes: SchedulingFakes;
const changer = UserId.make('00000000-0000-7000-8000-00000000c0de');

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor) =>
  Effect.runPromise(
    Effect.either(
      effect.pipe(Effect.provide(Layer.merge(fakes.layer, fakes.as(actor)))) as Effect.Effect<
        A,
        E,
        never
      >,
    ),
  );

const right = <A, E>(result: Either.Either<A, E>): A => {
  if (Either.isLeft(result)) throw new Error(`expected success, got ${String(result.left)}`);
  return result.right;
};
const left = <A, E>(result: Either.Either<A, E>): E => {
  if (Either.isRight(result)) throw new Error('expected a failure');
  return result.left;
};

/** Mon 30 Nov – Wed 2 Dec 2026, 8 h a day: 24 h from Monday 09:00. */
const seedWork = (employeeId: EmployeeId, projectId: ProjectId, version = 1) =>
  fakes.seedWorkAllocation(
    {
      employeeId,
      projectId,
      startsOn: '2026-11-30',
      startsAtMinute: 540,
      estimateMinutes: 24 * 60,
      title: 'Spec',
      pieces: [day('2026-11-30'), day('2026-12-01'), day('2026-12-02')],
      version,
    },
    changer,
  );

beforeEach(() => {
  fakes = makeSchedulingFakes();
});

describe('getAllocation (US-05, AC-12b; schedule-effort-allocations AC-17)', () => {
  it('returns work by start, estimate, title and layout with its version and who changed it last', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const stored = seedWork(resource.employeeId, project.id, 3);

    const view = right(
      await run(getAllocation(stored.allocation.id), fakes.user([VIEW_WHOLE_BOARD])),
    );

    expect(view).toMatchObject({
      kind: 'work',
      id: stored.allocation.id,
      employeeId: resource.employeeId,
      project,
      title: 'Spec',
      startsOn: '2026-11-30',
      startsAtMinute: 540,
      estimateMinutes: 1440,
      version: 3,
      lastChangedBy: changer,
      createdAt: stored.createdAt,
    });
    expect(view.kind === 'work' && view.pieces).toEqual([
      day('2026-11-30'),
      day('2026-12-01'),
      day('2026-12-02'),
    ]);
  });

  it('needs view-whole-board or edit-allocations, and a signed-in actor (AC-12b)', async () => {
    const stored = seedWork(fakes.seedResource().employeeId, fakes.seedProject().id);
    expect(left(await run(getAllocation(stored.allocation.id), fakes.user([])))).toBeInstanceOf(
      PermissionDenied,
    );
    expect(left(await run(getAllocation(stored.allocation.id), Actor.Anonymous()))).toBeInstanceOf(
      Unauthenticated,
    );
    expect(
      right(await run(getAllocation(stored.allocation.id), fakes.user([EDIT_ALLOCATIONS]))).id,
    ).toBe(stored.allocation.id);
  });

  it('fails AllocationNotFound for an unknown id', async () => {
    const id = AllocationId.make('00000000-0000-7000-8000-00000000ffff');
    expect(left(await run(getAllocation(id), fakes.user([VIEW_WHOLE_BOARD])))).toEqual(
      new AllocationNotFound({ allocationId: id }),
    );
  });

  it('shows leave as «away» by whole days unless the viewer sees leave reasons (AC-29)', async () => {
    const resource = fakes.seedResource();
    const sick = fakes.seedProject({ type: 'leave', name: 'Sick leave' });
    const stored = fakes.seedLeaveAllocation(
      {
        employeeId: resource.employeeId,
        projectId: sick.id,
        startsOn: '2026-11-09',
        endsOn: '2026-11-13',
      },
      changer,
    );

    const hidden = right(
      await run(getAllocation(stored.allocation.id), fakes.user([VIEW_WHOLE_BOARD])),
    );
    expect(hidden).toMatchObject({
      kind: 'leave',
      project: null,
      startsOn: '2026-11-09',
      endsOn: '2026-11-13',
    });

    const shown = right(
      await run(
        getAllocation(stored.allocation.id),
        fakes.user([VIEW_WHOLE_BOARD, SEE_LEAVE_REASONS]),
      ),
    );
    expect(shown).toMatchObject({ kind: 'leave', project: sick });
  });

  it('cuts the layout at an employment end the viewer may not see, and hides the mark (AC-22)', async () => {
    const resource = fakes.seedResource({ employmentEnd: '2026-12-01' });
    const stored = seedWork(resource.employeeId, fakes.seedProject().id);

    const viewerSees = right(
      await run(getAllocation(stored.allocation.id), fakes.user([VIEW_WHOLE_BOARD])),
    );
    expect(viewerSees.kind === 'work' && viewerSees.pieces).toEqual([
      day('2026-11-30'),
      day('2026-12-01'),
    ]);
    expect(viewerSees.needsAttention).toBeNull();

    const plannerSees = right(
      await run(getAllocation(stored.allocation.id), fakes.user([EDIT_ALLOCATIONS])),
    );
    expect(plannerSees.kind === 'work' && plannerSees.pieces).toHaveLength(3);
    expect(plannerSees.needsAttention).toBe(true);
  });

  it('marks work running past the project close date as needing attention (AC-08)', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject({ closeDate: '2026-12-01' });
    const stored = seedWork(resource.employeeId, project.id);
    expect(
      right(await run(getAllocation(stored.allocation.id), fakes.user([EDIT_ALLOCATIONS])))
        .needsAttention,
    ).toBe(true);
  });

  it('is not found for a viewer when it starts after a hidden employment end (AC-22)', async () => {
    const resource = fakes.seedResource({ employmentEnd: '2026-11-27' });
    const stored = seedWork(resource.employeeId, fakes.seedProject().id);
    expect(
      left(await run(getAllocation(stored.allocation.id), fakes.user([VIEW_WHOLE_BOARD]))),
    ).toBeInstanceOf(AllocationNotFound);
  });
});

describe('listAllocationHistory paging', () => {
  it('cuts the history oldest first into cursor pages', async () => {
    const resource = fakes.seedResource();
    const project = fakes.seedProject();
    const allocationId = AllocationId.make('00000000-0000-7000-8000-00000000a110');
    const terms = (estimateMinutes: number) => ({
      kind: 'work' as const,
      projectId: project.id,
      startsOn: '2026-11-30',
      startsAtMinute: 540,
      estimateMinutes,
      title: null,
      pieces: [day('2026-11-30')],
    });
    for (const date of ['2026-10-01', '2026-10-05', '2026-10-09']) {
      fakes.seedTermsHistory(
        {
          allocationId,
          employeeId: resource.employeeId,
          projectId: project.id,
          changedBy: changer,
          entry: new HistoryEntry({
            changeKind: 'changed',
            before: terms(480),
            after: terms(240),
            splitOf: null,
          }),
        },
        new Date(`${date}T09:00:00Z`),
      );
    }
    const viewer = fakes.user([VIEW_WHOLE_BOARD]);

    const first = right(await run(listAllocationHistory(allocationId, { limit: 2 }), viewer));
    expect(first.items.map((i) => i.changedAt.toISOString().slice(0, 10))).toEqual([
      '2026-10-01',
      '2026-10-05',
    ]);
    expect(first).toMatchObject({ hasNext: true, hasPrev: false });

    const second = right(
      await run(
        listAllocationHistory(allocationId, { after: first.nextCursor ?? '', limit: 2 }),
        viewer,
      ),
    );
    expect(second.items.map((i) => i.changedAt.toISOString().slice(0, 10))).toEqual(['2026-10-09']);
    expect(second).toMatchObject({ hasNext: false, hasPrev: true, nextCursor: null });
  });
});

describe('resolveRefs', () => {
  it('names teams, resources and changers; a removed login has no name', async () => {
    const team = fakes.seedTeam('Platform');
    const resource = fakes.seedResource({ fullName: 'Test User 1', teamId: team.id });
    const gone = UserId.make('00000000-0000-7000-8000-00000000dead');
    fakes.seedUserName(changer, 'Test User 2');

    const refs = right(
      await run(
        resolveRefs({ employeeIds: [resource.employeeId], userIds: [changer, gone] }),
        fakes.user([]),
      ),
    );

    expect(refs.employee(resource.employeeId)).toEqual({
      id: resource.employeeId,
      fullName: 'Test User 1',
      team,
    });
    expect(refs.team(team.id)).toEqual(team);
    expect(refs.team(null)).toBeNull();
    expect(refs.user(changer)).toEqual({ id: changer, name: 'Test User 2' });
    expect(refs.user(gone)).toEqual({ id: gone, name: null });
  });
});

describe('getAllocation for the owner (own-schedule-editing AC-09)', () => {
  const ownerOf = (input: { employmentEnd?: string | null } = {}) => {
    const owner = fakes.user([]);
    const userId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    const employeeId = fakes.seedResource({ userId, ...input }).employeeId;
    return { owner, employeeId };
  };
  const denied = new PermissionDenied({ permission: VIEW_WHOLE_BOARD });

  it('opens their own allocation, leave type included', async () => {
    const { owner, employeeId } = ownerOf();
    const stored = seedWork(employeeId, fakes.seedProject().id);
    expect(right(await run(getAllocation(stored.allocation.id), owner))).toMatchObject({
      id: stored.allocation.id,
      version: 1,
      lastChangedBy: changer,
    });
    const sick = fakes.seedProject({ type: 'leave' });
    const leave = fakes.seedLeaveAllocation(
      { employeeId, projectId: sick.id, startsOn: '2026-12-07', endsOn: '2026-12-08' },
      changer,
    );
    expect(right(await run(getAllocation(leave.allocation.id), owner))).toMatchObject({
      kind: 'leave',
      project: sick,
    });
  });

  it('refuses foreign and missing alike', async () => {
    const { owner } = ownerOf();
    const foreign = seedWork(fakes.seedResource().employeeId, fakes.seedProject().id);
    const missing = AllocationId.make('018f0000-0000-7000-8000-0000000000ff');
    expect(left(await run(getAllocation(foreign.allocation.id), owner))).toEqual(denied);
    expect(left(await run(getAllocation(missing), owner))).toEqual(denied);
  });

  it('sees no more than My Schedule shows: past their hidden employment end, PermissionDenied', async () => {
    const { owner, employeeId } = ownerOf({ employmentEnd: '2026-11-27' });
    const stored = seedWork(employeeId, fakes.seedProject().id);
    expect(left(await run(getAllocation(stored.allocation.id), owner))).toEqual(denied);
  });
});
