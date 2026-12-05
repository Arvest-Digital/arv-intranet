import {
  makeAccessRole,
  makeEmployeeRecord,
  makeSession,
  makeTeam,
  makeUser,
  seedAccessRoles,
  seedEmployeeRecords,
  seedSessions,
  seedTeams,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, resetDb, withDb } from '../../helpers';

/**
 * `GET /org/employee-directory` (own-schedule-editing open question 8, ruling (a)): ids, names and
 * teams for the project members dialog, through the real Worker and its composition.
 */

beforeEach(resetDb);

const get = (token?: string) =>
  api('/org/employee-directory', {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });

/** One session per reader permission, one for a board viewer, and two records in «Platform». */
const setup = () =>
  withDb(async (db) => {
    const keys = [
      'org:manage-employee-records',
      'projects:manage-projects',
      'scheduling:edit-allocations',
      'scheduling:view-whole-board',
    ];
    const users = await seedUsers(
      db,
      keys.map(() => makeUser()),
    );
    const roles = await seedAccessRoles(
      db,
      keys.map((key, i) => makeAccessRole({ name: `Role ${i}`, permissionKeys: [key] })),
    );
    await seedUserAccessRoles(
      db,
      users.map((u, i) => ({ userId: u.id, accessRoleId: roles[i]!.id })),
    );
    const sessions = await seedSessions(
      db,
      users.map((u) => makeSession({ userId: u.id })),
    );
    const [platform] = await seedTeams(db, [makeTeam({ name: 'Platform' })]);
    const [zoe, anna] = await seedEmployeeRecords(db, [
      makeEmployeeRecord({
        fullName: 'Zoe Test',
        employmentEnd: '2026-01-31',
        lastChangedBy: users[0]!.id,
      }),
      makeEmployeeRecord({
        fullName: 'Anna Test',
        teamId: platform!.id,
        lastChangedBy: users[0]!.id,
      }),
    ]);
    const tokens = Object.fromEntries(keys.map((key, i) => [key, sessions[i]!.token]));
    return { tokens, platform: platform!, zoe: zoe!, anna: anna! };
  });

describe('listEmployeeDirectory', () => {
  it.each([
    'org:manage-employee-records',
    'projects:manage-projects',
    'scheduling:edit-allocations',
  ])('200 with every record by name and team, nothing else, for %s', async (key) => {
    const { tokens, platform, zoe, anna } = await setup();
    const res = await get(tokens[key]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      items: [
        { id: anna.id, fullName: 'Anna Test', team: { id: platform.id, name: 'Platform' } },
        { id: zoe.id, fullName: 'Zoe Test', team: null },
      ],
    });
  });

  it('403 org.missing_permission for a board viewer without a reader permission', async () => {
    const { tokens } = await setup();
    const res = await get(tokens['scheduling:view-whole-board']);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'org.missing_permission',
    );
  });

  it('401 for an anonymous caller', async () => {
    await setup();
    expect((await get()).status).toBe(401);
  });
});
