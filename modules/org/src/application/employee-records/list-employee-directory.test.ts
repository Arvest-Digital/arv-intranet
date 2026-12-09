import {
  Actor,
  CurrentActor,
  Permission,
  PermissionDenied,
  Unauthenticated,
  type UserId,
} from '@arv/kernel';
import { Effect, Either } from 'effect';
import { describe, expect, it } from 'vitest';
import { MANAGE_EMPLOYEE_RECORDS, MANAGE_HOLIDAY_LIST } from '../../permissions';
import { makeOrgFakes } from '../testing';
import { listEmployeeDirectory } from './list-employee-directory';

const setup = () => {
  const fakes = makeOrgFakes();
  const login = fakes.seedLogin();
  const zoe = fakes.seedRecord({ fullName: 'Zoe Test', employmentEnd: '2026-01-31' }, login);
  const team = fakes.seedTeam('Platform', zoe.id);
  const anna = fakes.seedRecord({ fullName: 'anna Test', teamId: team.id }, login);
  return { fakes, login, zoe, anna, team };
};

const run = (
  fakes: ReturnType<typeof makeOrgFakes>,
  actor: Actor,
): Promise<Either.Either<unknown, unknown>> =>
  Effect.runPromise(
    Effect.either(listEmployeeDirectory).pipe(
      Effect.provideService(CurrentActor, actor),
      Effect.provide(fakes.layer),
    ),
  );

const holding = (login: UserId, ...keys: string[]) =>
  Actor.User({ id: login, permissions: new Set(keys.map((k) => Permission.make(k))) });

describe('listEmployeeDirectory (own-schedule-editing open question 8)', () => {
  it.each([
    ['org:manage-employee-records'],
    ['projects:manage-projects'],
    ['scheduling:edit-allocations'],
  ])('lists every record by name, case ignored, for a holder of %s', async (key) => {
    const { fakes, login, zoe, anna, team } = setup();
    const result = await run(fakes, holding(login, key));
    expect(result).toEqual(
      Either.right([
        { id: anna.id, fullName: 'anna Test', team: { id: team.id, name: 'Platform' } },
        // A former employee is still listed (a member's name), with no dates.
        { id: zoe.id, fullName: 'Zoe Test', team: null },
      ]),
    );
  });

  it('refuses a caller with none of the reader permissions, reading nothing', async () => {
    const { fakes, login } = setup();
    const result = await run(
      fakes,
      holding(login, MANAGE_HOLIDAY_LIST, 'scheduling:view-whole-board'),
    );
    expect(result).toEqual(
      Either.left(new PermissionDenied({ permission: MANAGE_EMPLOYEE_RECORDS })),
    );
  });

  it('refuses an anonymous caller', async () => {
    const { fakes } = setup();
    expect(await run(fakes, Actor.Anonymous())).toEqual(Either.left(new Unauthenticated({})));
  });
});
