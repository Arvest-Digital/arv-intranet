import {
  makeAccessRole,
  makeProject,
  makeSession,
  makeUser,
  seedAccessRoles,
  seedProjects,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * own-schedule-editing T04 — project members (feature `contracts/openapi.yaml`
 * `listProjectMembers`, `addProjectMember`, `removeProjectMember`; AC-11, ADR-0002) through the
 * real Worker and Postgres. Members are plain employee ids, never checked against org, so these
 * tests seed no employee records.
 */

beforeEach(resetDb);

const UNKNOWN_ID = '01933b8e-0000-7000-8000-00000000ffff';
const ANNA = '01933b8e-0000-7000-8000-000000000301';
const BORIS = '01933b8e-0000-7000-8000-000000000302';

type Call = { readonly method?: string; readonly token?: string; readonly body?: unknown };

const call = (path: string, { method = 'GET', token, body }: Call = {}) => {
  const headers = new Headers();
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return api(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};

type MemberBody = { employeeId: string; addedAt: string; addedBy: string };
type ErrorBody = { _tag: string; code: string; message: string; details?: unknown };

const json = async <A>(res: Response) => (await res.json()) as A;
const errorOf = async (res: Response) => (await json<{ error: ErrorBody }>(res)).error;

/**
 * A manager (`projects:manage-projects`), a planner (`scheduling:edit-allocations`) and a board
 * viewer (`scheduling:view-whole-board`), each with a session; the projects Atlas and Zeus.
 */
const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [makeUser(), makeUser(), makeUser()]);
    const [manager, planner, viewer] = users.map((u) => u!);
    const [managers, planners, viewers] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Project managers', permissionKeys: ['projects:manage-projects'] }),
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
      makeAccessRole({ name: 'Board viewers', permissionKeys: ['scheduling:view-whole-board'] }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: manager!.id, accessRoleId: managers!.id },
      { userId: planner!.id, accessRoleId: planners!.id },
      { userId: viewer!.id, accessRoleId: viewers!.id },
    ]);
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u!.id })),
    );
    const [atlas, zeus] = await seedProjects(db, [
      makeProject({ name: 'Atlas' }),
      makeProject({ name: 'Zeus' }),
    ]);
    return {
      managerId: manager!.id,
      manager: sessions[0]!.token,
      planner: sessions[1]!.token,
      viewer: sessions[2]!.token,
      atlas: atlas!.id,
      zeus: zeus!.id,
    };
  });

const memberRows = () =>
  withDb(
    async (db) =>
      (
        await db.execute(
          'SELECT project_id, employee_id, added_by FROM projects.project_members ORDER BY project_id, employee_id',
        )
      ).rows,
  );

const add = (token: string, projectId: string, employeeId: string) =>
  call(`/projects/${projectId}/members`, { method: 'POST', token, body: { employeeId } });

const expectForbidden = async (res: Response) => {
  expect(res.status).toBe(403);
  expect(await errorOf(res)).toMatchObject({
    _tag: 'Forbidden',
    code: 'projects.missing_permission',
    details: { missingPermissions: ['projects:manage-projects'] },
  });
};

describe('addProjectMember (AC-11)', () => {
  it('201 with the member, attributed to the manager', async () => {
    const { manager, managerId, atlas } = await setup();
    const res = await add(manager, atlas, ANNA);
    expect(res.status, await res.clone().text()).toBe(201);
    const member = await json<MemberBody>(res);
    expect(member).toEqual({ employeeId: ANNA, addedAt: expect.any(String), addedBy: managerId });
    expect(Number.isNaN(Date.parse(member.addedAt))).toBe(false);
    expect(await memberRows()).toEqual([
      { project_id: atlas, employee_id: ANNA, added_by: managerId },
    ]);
  });

  it('adding twice answers 201 with the stored member, never a duplicate', async () => {
    const { manager, atlas } = await setup();
    const first = await json<MemberBody>(await add(manager, atlas, ANNA));
    const again = await add(manager, atlas, ANNA);
    expect(again.status).toBe(201);
    expect(await json<MemberBody>(again)).toEqual(first);
    expect(await memberRows()).toHaveLength(1);
  });

  it('404 projects.project_not_found for an unknown project', async () => {
    const { manager } = await setup();
    const res = await add(manager, UNKNOWN_ID, ANNA);
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toEqual({
      _tag: 'NotFound',
      code: 'projects.project_not_found',
      message: `Project ${UNKNOWN_ID} not found`,
    });
    expect(await memberRows()).toEqual([]);
  });

  it('403 without manage-projects (a planner too), nothing written', async () => {
    const { planner, viewer, atlas } = await setup();
    await expectForbidden(await add(planner, atlas, ANNA));
    await expectForbidden(await add(viewer, atlas, ANNA));
    expect(await memberRows()).toEqual([]);
  });

  it('400 platform.validation_failed for a non-uuid employee id or an unknown field; 401 without a session', async () => {
    const { manager, atlas } = await setup();
    for (const body of [{ employeeId: '42' }, { employeeId: ANNA, name: 'Test User' }]) {
      const res = await call(`/projects/${atlas}/members`, {
        method: 'POST',
        token: manager,
        body,
      });
      expect(res.status).toBe(400);
      expect((await errorOf(res)).code).toBe('platform.validation_failed');
    }
    const anonymous = await call(`/projects/${atlas}/members`, {
      method: 'POST',
      body: { employeeId: ANNA },
    });
    expect(anonymous.status).toBe(401);
  });
});

describe('listProjectMembers (AC-11)', () => {
  it('lists the project members in the order they were added, for a manager and a planner', async () => {
    const { manager, planner, atlas, zeus } = await setup();
    await add(manager, atlas, BORIS);
    await add(manager, atlas, ANNA);
    await add(manager, zeus, ANNA);

    for (const token of [manager, planner]) {
      const res = await call(`/projects/${atlas}/members`, { token });
      expect(res.status).toBe(200);
      const { items } = await json<{ items: MemberBody[] }>(res);
      expect(items.map((m) => m.employeeId)).toEqual([BORIS, ANNA]);
    }
  });

  it('an empty list for a project without members', async () => {
    const { manager, zeus } = await setup();
    const res = await call(`/projects/${zeus}/members`, { token: manager });
    expect(await json(res)).toEqual({ items: [] });
  });

  it('404 for an unknown project; 403 for a viewer without manage-projects or edit-allocations', async () => {
    const { manager, viewer, atlas } = await setup();
    const missing = await call(`/projects/${UNKNOWN_ID}/members`, { token: manager });
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).code).toBe('projects.project_not_found');
    await expectForbidden(await call(`/projects/${atlas}/members`, { token: viewer }));
  });
});

describe('removeProjectMember (AC-11)', () => {
  it('200 with the removed member; their other projects keep them', async () => {
    const { manager, atlas, zeus } = await setup();
    const member = await json<MemberBody>(await add(manager, atlas, ANNA));
    await add(manager, zeus, ANNA);

    const res = await call(`/projects/${atlas}/members/${ANNA}`, {
      method: 'DELETE',
      token: manager,
    });
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await json<MemberBody>(res)).toEqual(member);
    expect((await memberRows()).map((r) => r.project_id)).toEqual([zeus]);
  });

  it('404 projects.member_not_found for someone who is not a member', async () => {
    const { manager, atlas } = await setup();
    const res = await call(`/projects/${atlas}/members/${ANNA}`, {
      method: 'DELETE',
      token: manager,
    });
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toEqual({
      _tag: 'NotFound',
      code: 'projects.member_not_found',
      message: `Project member ${ANNA} not found`,
    });
  });

  it('404 projects.project_not_found for an unknown project', async () => {
    const { manager } = await setup();
    const res = await call(`/projects/${UNKNOWN_ID}/members/${ANNA}`, {
      method: 'DELETE',
      token: manager,
    });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('projects.project_not_found');
  });

  it('403 without manage-projects (a planner too), nothing removed', async () => {
    const { manager, planner, atlas } = await setup();
    await add(manager, atlas, ANNA);
    await expectForbidden(
      await call(`/projects/${atlas}/members/${ANNA}`, { method: 'DELETE', token: planner }),
    );
    expect(await memberRows()).toHaveLength(1);
  });
});
