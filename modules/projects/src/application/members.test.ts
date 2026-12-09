import {
  Actor,
  CurrentActor,
  EmployeeId,
  Permission,
  PermissionDenied,
  ProjectId,
  Unauthenticated,
  UserId,
} from '@arv/kernel';
import { Effect, Either, type Layer } from 'effect';
import { describe, expect, it } from 'vitest';
import { NotAMember, ProjectNotFound } from '../domain/errors';
import { MANAGE_PROJECTS } from '../permissions';
import { addMember, listMembers, removeMember } from './members';
import { makeProjectsFakes, type ProjectsFakes } from './testing';

const MANAGER_ID = UserId.make('01933b8e-0000-7000-8000-000000000101');
const EARLIER_MANAGER_ID = UserId.make('01933b8e-0000-7000-8000-000000000102');
const ANNA = EmployeeId.make('01933b8e-0000-7000-8000-000000000301');
const BORIS = EmployeeId.make('01933b8e-0000-7000-8000-000000000302');
const UNKNOWN_PROJECT = ProjectId.make('01933b8e-0000-7000-8000-00000000ffff');

const user = (...permissions: ReadonlyArray<string>) =>
  Actor.User({ id: MANAGER_ID, permissions: new Set(permissions.map((p) => Permission.make(p))) });
const manager = user(MANAGE_PROJECTS);
const planner = user('scheduling:edit-allocations');
const viewer = user('scheduling:view-whole-board');

type Services = CurrentActor | Layer.Layer.Success<ProjectsFakes['layer']>;

const run = <A, E>(fakes: ProjectsFakes, actor: Actor, effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(
    Effect.either(effect).pipe(
      Effect.provideService(CurrentActor, actor),
      Effect.provide(fakes.layer),
    ),
  );

const right = <A, E>(result: Either.Either<A, E>): A => {
  if (Either.isLeft(result))
    throw new Error(`expected success, got ${JSON.stringify(result.left)}`);
  return result.right;
};

const left = <A, E>(result: Either.Either<A, E>): E => {
  if (Either.isRight(result)) throw new Error('expected a failure, got success');
  return result.left;
};

const setup = () => {
  const fakes = makeProjectsFakes();
  const atlas = fakes.seedProject('Atlas');
  return { fakes, atlas };
};

describe('listMembers (AC-11)', () => {
  it('lists the project members, in the order they were added, for manage-projects and planners', async () => {
    const { fakes, atlas } = setup();
    const zeus = fakes.seedProject('Zeus');
    fakes.seedMember(atlas.id, BORIS, MANAGER_ID);
    fakes.seedMember(atlas.id, ANNA, MANAGER_ID);
    fakes.seedMember(zeus.id, ANNA, MANAGER_ID);

    for (const actor of [manager, planner]) {
      const members = right(await run(fakes, actor, listMembers(atlas.id)));
      expect(members.map((m) => [m.projectId, m.employeeId])).toEqual([
        [atlas.id, ANNA],
        [atlas.id, BORIS],
      ]);
    }
  });

  it('an empty list for a project without members', async () => {
    const { fakes, atlas } = setup();
    expect(right(await run(fakes, manager, listMembers(atlas.id)))).toEqual([]);
  });

  it('refuses a viewer without manage-projects or edit-allocations, naming manage-projects', async () => {
    const { fakes, atlas } = setup();
    expect(left(await run(fakes, viewer, listMembers(atlas.id)))).toEqual(
      new PermissionDenied({ permission: MANAGE_PROJECTS }),
    );
    expect(left(await run(fakes, Actor.Anonymous(), listMembers(atlas.id)))).toEqual(
      new Unauthenticated({}),
    );
  });

  it('ProjectNotFound for an unknown project', async () => {
    const { fakes } = setup();
    expect(left(await run(fakes, planner, listMembers(UNKNOWN_PROJECT)))).toEqual(
      new ProjectNotFound({ id: UNKNOWN_PROJECT }),
    );
  });
});

describe('addMember (AC-11)', () => {
  it('adds the employee, attributed to the signed-in manager', async () => {
    const { fakes, atlas } = setup();
    const added = right(await run(fakes, manager, addMember(atlas.id, ANNA)));
    expect(added.changed).toBe(true);
    expect(added.member).toMatchObject({
      projectId: atlas.id,
      employeeId: ANNA,
      addedBy: MANAGER_ID,
    });
    expect(fakes.memberSnapshot()).toHaveLength(1);
  });

  it('adding a member twice answers the stored member, unchanged, never a duplicate', async () => {
    const { fakes, atlas } = setup();
    const first = fakes.seedMember(atlas.id, ANNA, EARLIER_MANAGER_ID);
    const again = right(await run(fakes, manager, addMember(atlas.id, ANNA)));
    expect(again).toEqual({ member: first, changed: false });
    expect(again.member.addedBy).toBe(EARLIER_MANAGER_ID);
    expect(fakes.memberSnapshot()).toHaveLength(1);
  });

  it('a closed project still takes members', async () => {
    const { fakes } = setup();
    const closed = fakes.seedProject('Borealis', 'client', '2026-11-01');
    expect(right(await run(fakes, manager, addMember(closed.id, ANNA))).changed).toBe(true);
  });

  it('refuses a planner (read-only) and a viewer, nothing written', async () => {
    const { fakes, atlas } = setup();
    for (const actor of [planner, viewer]) {
      expect(left(await run(fakes, actor, addMember(atlas.id, ANNA)))).toEqual(
        new PermissionDenied({ permission: MANAGE_PROJECTS }),
      );
    }
    expect(fakes.memberSnapshot()).toEqual([]);
  });

  it('ProjectNotFound for an unknown project, nothing written', async () => {
    const { fakes } = setup();
    expect(left(await run(fakes, manager, addMember(UNKNOWN_PROJECT, ANNA)))).toEqual(
      new ProjectNotFound({ id: UNKNOWN_PROJECT }),
    );
    expect(fakes.memberSnapshot()).toEqual([]);
  });
});

describe('removeMember (AC-11)', () => {
  it('removes the member and answers it; other projects keep theirs', async () => {
    const { fakes, atlas } = setup();
    const zeus = fakes.seedProject('Zeus');
    const anna = fakes.seedMember(atlas.id, ANNA, MANAGER_ID);
    fakes.seedMember(zeus.id, ANNA, MANAGER_ID);

    expect(right(await run(fakes, manager, removeMember(atlas.id, ANNA)))).toEqual(anna);
    expect(fakes.memberSnapshot().map((m) => m.projectId)).toEqual([zeus.id]);
  });

  it('NotAMember for an employee who is not a member of the project', async () => {
    const { fakes, atlas } = setup();
    const zeus = fakes.seedProject('Zeus');
    fakes.seedMember(zeus.id, ANNA, MANAGER_ID);
    expect(left(await run(fakes, manager, removeMember(atlas.id, ANNA)))).toEqual(
      new NotAMember({ projectId: atlas.id, employeeId: ANNA }),
    );
  });

  it('refuses a planner, nothing removed', async () => {
    const { fakes, atlas } = setup();
    fakes.seedMember(atlas.id, ANNA, MANAGER_ID);
    expect(left(await run(fakes, planner, removeMember(atlas.id, ANNA)))).toEqual(
      new PermissionDenied({ permission: MANAGE_PROJECTS }),
    );
    expect(fakes.memberSnapshot()).toHaveLength(1);
  });

  it('ProjectNotFound for an unknown project', async () => {
    const { fakes } = setup();
    expect(left(await run(fakes, manager, removeMember(UNKNOWN_PROJECT, ANNA)))).toEqual(
      new ProjectNotFound({ id: UNKNOWN_PROJECT }),
    );
  });
});
