import { env } from 'cloudflare:test';
import { DatabaseLive } from '@arv/db';
import { makeProject, seedProjects } from '@arv/db/testing';
import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { Effect, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
// The adapter is not exported by @arv/projects (only `.`, `./http`, `./layer`), so it is
// reached by path, like a module-internal test would.
import { ProjectMemberRepository } from '../../../../../modules/projects/src/application/ports';
import { ProjectMember } from '../../../../../modules/projects/src/domain/membership';
import { DrizzleProjectMemberRepositoryLive } from '../../../../../modules/projects/src/infrastructure/drizzle-project-member-repository';
import { resetDb, withDb } from '../../helpers';

beforeEach(resetDb);

const TestLayer = DrizzleProjectMemberRepositoryLive.pipe(
  Layer.provide(DatabaseLive(env.HYPERDRIVE.connectionString)),
);

type Repo = ProjectMemberRepository['Type'];

const run = <A, E>(use: (repo: Repo) => Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flatMap(ProjectMemberRepository, use).pipe(Effect.provide(TestLayer)));

// Members are plain ids, never checked against org or identity (ADR-0002).
const ANNA = EmployeeId.make('0190a0b0-0000-7000-8000-000000000001');
const BORIS = EmployeeId.make('0190a0b0-0000-7000-8000-000000000002');
const CLARA = EmployeeId.make('0190a0b0-0000-7000-8000-000000000003');
const MANAGER = UserId.make('0190a0b0-0000-7000-8000-0000000000a1');
const OTHER_MANAGER = UserId.make('0190a0b0-0000-7000-8000-0000000000a2');
const UNKNOWN_PROJECT = ProjectId.make('0190a0b0-0000-7000-8000-00000000ffff');

/** Seeds `count` projects and returns their ids in input order. */
const seedProjectIds = async (count: number) => {
  const seeded = await withDb((db) =>
    seedProjects(
      db,
      Array.from({ length: count }, () => makeProject()),
    ),
  );
  expect(seeded).toHaveLength(count);
  return seeded.map((row) => ProjectId.make(row.id));
};

const add = (projectId: ProjectId, employeeId: EmployeeId, addedBy: UserId = MANAGER) =>
  run((repo) => repo.add({ projectId, employeeId, addedBy }));

describe('DrizzleProjectMemberRepository: add (AC-11)', () => {
  it('adds a member, the database assigning addedAt', async () => {
    const [atlas] = await seedProjectIds(1);

    const added = await add(atlas!, ANNA);

    expect(added.changed).toBe(true);
    expect(added.member).toBeInstanceOf(ProjectMember);
    expect(added.member).toMatchObject({ projectId: atlas, employeeId: ANNA, addedBy: MANAGER });
    expect(added.member.addedAt).toBeInstanceOf(Date);
    expect(await run((repo) => repo.isMember(atlas!, ANNA))).toBe(true);
  });

  it('adding an existing member changes nothing and answers the stored one', async () => {
    const [atlas] = await seedProjectIds(1);
    const first = await add(atlas!, ANNA, MANAGER);

    const again = await add(atlas!, ANNA, OTHER_MANAGER);

    expect(again.changed).toBe(false);
    expect(again.member).toEqual(first.member);
    expect(again.member.addedBy).toBe(MANAGER);
    expect(await run((repo) => repo.listByProject(atlas!))).toEqual([first.member]);
  });
});

describe('DrizzleProjectMemberRepository: listByProject', () => {
  it('lists members ordered by addedAt, then employee id', async () => {
    const [atlas] = await seedProjectIds(1);
    await add(atlas!, CLARA);
    await add(atlas!, BORIS);
    await add(atlas!, ANNA);
    // Boris and Clara joined at the same instant, after Anna: the employee id breaks the tie.
    await withDb((db) =>
      db.execute(`
        UPDATE projects.project_members
        SET added_at = CASE employee_id
          WHEN '${ANNA}' THEN timestamptz '2026-12-01 09:00:00+00'
          ELSE timestamptz '2026-12-02 09:00:00+00'
        END
        WHERE project_id = '${atlas}'
      `),
    );

    const members = await run((repo) => repo.listByProject(atlas!));

    expect(members.map((m) => m.employeeId)).toEqual([ANNA, BORIS, CLARA]);
    expect(members[0]?.addedAt).toEqual(new Date('2026-12-01T09:00:00Z'));
  });

  it('is empty for a project without members and for an unknown project', async () => {
    const [atlas] = await seedProjectIds(1);
    expect(await run((repo) => repo.listByProject(atlas!))).toEqual([]);
    expect(await run((repo) => repo.listByProject(UNKNOWN_PROJECT))).toEqual([]);
  });
});

describe('DrizzleProjectMemberRepository: listByProjects (own-schedule-editing T12)', () => {
  it("lists the members of every project asked for in one read, each project's by addedAt", async () => {
    const [atlas, borealis, comet] = await seedProjectIds(3);
    await add(atlas!, BORIS);
    await add(atlas!, ANNA);
    await add(borealis!, CLARA);
    await add(comet!, ANNA);
    await withDb((db) =>
      db.execute(`
        UPDATE projects.project_members
        SET added_at = CASE employee_id
          WHEN '${BORIS}' THEN timestamptz '2026-12-01 09:00:00+00'
          ELSE timestamptz '2026-12-02 09:00:00+00'
        END
      `),
    );

    const members = await run((repo) => repo.listByProjects([atlas!, borealis!, UNKNOWN_PROJECT]));

    const of = (projectId: ProjectId) =>
      members.filter((m) => m.projectId === projectId).map((m) => m.employeeId);
    expect(of(atlas!)).toEqual([BORIS, ANNA]);
    expect(of(borealis!)).toEqual([CLARA]);
    // Comet was not asked for.
    expect(members).toHaveLength(3);
    expect(members.every((m) => m instanceof ProjectMember)).toBe(true);
  });

  it('reads nothing for no ids', async () => {
    await seedProjectIds(1);
    expect(await run((repo) => repo.listByProjects([]))).toEqual([]);
  });
});

describe('DrizzleProjectMemberRepository: listProjectsOf', () => {
  it('lists the projects an employee is a member of', async () => {
    const [atlas, borealis, comet] = await seedProjectIds(3);
    await add(atlas!, ANNA);
    await add(comet!, ANNA);
    await add(borealis!, BORIS);

    const projects = await run((repo) => repo.listProjectsOf(ANNA));

    expect([...projects].sort()).toEqual([atlas!, comet!].sort());
    expect(await run((repo) => repo.listProjectsOf(CLARA))).toEqual([]);
  });
});

describe('DrizzleProjectMemberRepository: remove (AC-11)', () => {
  it('removes the member and answers it', async () => {
    const [atlas] = await seedProjectIds(1);
    const { member } = await add(atlas!, ANNA);
    await add(atlas!, BORIS);

    const removed = await run((repo) => repo.remove(atlas!, ANNA));

    expect(removed).toEqual(Option.some(member));
    expect(await run((repo) => repo.isMember(atlas!, ANNA))).toBe(false);
    expect((await run((repo) => repo.listByProject(atlas!))).map((m) => m.employeeId)).toEqual([
      BORIS,
    ]);
  });

  it('answers None for an employee who is not a member', async () => {
    const [atlas] = await seedProjectIds(1);
    expect(await run((repo) => repo.remove(atlas!, ANNA))).toEqual(Option.none());
    expect(await run((repo) => repo.remove(UNKNOWN_PROJECT, ANNA))).toEqual(Option.none());
  });
});

describe('DrizzleProjectMemberRepository: projects are kept apart', () => {
  it('membership of one project neither shows nor changes on another', async () => {
    const [atlas, borealis] = await seedProjectIds(2);
    await add(atlas!, ANNA);
    await add(borealis!, BORIS);

    expect(await run((repo) => repo.isMember(borealis!, ANNA))).toBe(false);
    expect((await run((repo) => repo.listByProject(atlas!))).map((m) => m.employeeId)).toEqual([
      ANNA,
    ]);
    expect(await run((repo) => repo.remove(borealis!, ANNA))).toEqual(Option.none());

    // The same employee on both: removing one membership leaves the other.
    await add(borealis!, ANNA);
    await run((repo) => repo.remove(atlas!, ANNA));

    expect(await run((repo) => repo.isMember(borealis!, ANNA))).toBe(true);
    expect(await run((repo) => repo.listProjectsOf(ANNA))).toEqual([borealis]);
  });
});
