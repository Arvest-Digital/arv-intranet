import { EmployeeId, ProjectId, UserId } from '@arv/kernel';
import { Effect, Layer, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { isOpenOn } from '../domain/project';
import { ProjectsApi, ProjectsApiLive } from './projects-api';
import { makeProjectsFakes } from './testing';

const MEMBER = EmployeeId.make('01a135e4-c4d9-797e-ad76-ae23c85d58ce');
const OTHER = EmployeeId.make('01a135e4-c4d9-797e-ad76-ae23c85d58d0');
const MANAGER = UserId.make('01a135e4-c4d9-797e-ad76-ae23c85d58a1');

const setup = () => {
  const fakes = makeProjectsFakes();
  const layer = ProjectsApiLive.pipe(Layer.provide(fakes.layer));
  const run = <A>(f: (api: ProjectsApi['Type']) => Effect.Effect<A>) =>
    Effect.runPromise(Effect.flatMap(ProjectsApi, f).pipe(Effect.provide(layer)));
  return { fakes, run };
};

describe('ProjectsApi', () => {
  it('gets a project as other modules see it, and None for an unknown id', async () => {
    const { fakes, run } = setup();
    const atlas = fakes.seedProject('Atlas', 'client', '2026-11-30');

    expect(await run((api) => api.get(atlas.id))).toEqual(
      Option.some({ id: atlas.id, name: 'Atlas', type: 'client', closeDate: '2026-11-30' }),
    );
    expect(
      await run((api) => api.get(ProjectId.make('01a135e4-c4d9-797e-ad76-ae23c85d58cd'))),
    ).toEqual(Option.none());
  });

  it('lists the known projects among ids by name, skipping unknown ones', async () => {
    const { fakes, run } = setup();
    const zeus = fakes.seedProject('Zeus');
    const atlas = fakes.seedProject('atlas', 'internal');
    fakes.seedProject('Hermes');

    const listed = await run((api) =>
      api.listByIds([zeus.id, atlas.id, ProjectId.make('01a135e4-c4d9-797e-ad76-ae23c85d58cd')]),
    );
    expect(listed.map((p) => p.name)).toEqual(['atlas', 'Zeus']);
  });

  it('answers membership from the stored members, per project', async () => {
    const { fakes, run } = setup();
    const atlas = fakes.seedProject('Atlas');
    const zeus = fakes.seedProject('Zeus');
    fakes.seedMember(atlas.id, MEMBER, MANAGER);

    expect(await run((api) => api.isMember(atlas.id, MEMBER))).toBe(true);
    expect(await run((api) => api.isMember(zeus.id, MEMBER))).toBe(false);
    expect(await run((api) => api.isMember(atlas.id, OTHER))).toBe(false);
  });

  it('lists the member projects by name, closed ones included, nothing for a non-member', async () => {
    const { fakes, run } = setup();
    const zeus = fakes.seedProject('Zeus');
    const atlas = fakes.seedProject('atlas', 'internal', '2026-11-01');
    fakes.seedProject('Hermes');
    fakes.seedMember(zeus.id, MEMBER, MANAGER);
    fakes.seedMember(atlas.id, MEMBER, MANAGER);
    fakes.seedMember(zeus.id, OTHER, MANAGER);

    expect(await run((api) => api.listMemberProjects(MEMBER))).toEqual([
      { id: atlas.id, name: 'atlas', type: 'internal', closeDate: '2026-11-01' },
      { id: zeus.id, name: 'Zeus', type: 'client', closeDate: null },
    ]);
    expect(
      await run((api) =>
        api.listMemberProjects(EmployeeId.make('01a135e4-c4d9-797e-ad76-ae23c85d58cf')),
      ),
    ).toEqual([]);
  });

  it('lists the projects open on a date by name, closed ones left out', async () => {
    const { fakes, run } = setup();
    fakes.seedProject('Zeus');
    fakes.seedProject('atlas', 'internal', '2026-11-30');
    fakes.seedProject('Hermes', 'client', '2026-11-29');

    const open = await run((api) => api.listOpenOn('2026-11-30'));
    expect(open.map((p) => [p.name, p.type])).toEqual([
      ['atlas', 'internal'],
      ['Zeus', 'client'],
    ]);
  });

  it('a project is open through its close date and closed the day after', async () => {
    const { fakes, run } = setup();
    const atlas = fakes.seedProject('Atlas', 'client', '2026-11-30');
    const info = Option.getOrThrow(await run((api) => api.get(atlas.id)));

    expect(isOpenOn(info, '2026-11-30')).toBe(true);
    expect(isOpenOn(info, '2026-12-01')).toBe(false);
  });
});
