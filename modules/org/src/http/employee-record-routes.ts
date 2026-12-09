import {
  EmployeeRecordChange,
  EmployeeRecordCreate,
  EmployeeRecordIdPath,
} from '@arv/contracts/org';
import { PageQuery } from '@arv/contracts/shared';
import { EmployeeId, UserId } from '@arv/kernel';
import { type HttpEnv, runEffect, validate } from '@arv/platform/http';
import { Effect, Schema } from 'effect';
import { Hono } from 'hono';
import {
  changeEmployeeRecord,
  createEmployeeRecord,
  describeEmployeeRecord,
  describeEmployeeRecords,
  getEmployeeRecord,
  listEmployeeDirectory,
  listEmployeeRecords,
} from '../application/employee-records';
import { EmployeeName } from '../domain/employee-record';
import { TeamId } from '../domain/team';
import { mapOrgErrors } from './map-errors';
import {
  presentEmployeeDirectory,
  presentEmployeeRecord,
  presentEmployeeRecordPage,
} from './presenter';

/** The contract's name is already trimmed and within the domain's limit, so this never fails. */
const toEmployeeName = (name: string) => Schema.decode(EmployeeName)(name).pipe(Effect.orDie);

const toUserId = (id: string | null | undefined) =>
  id === undefined ? undefined : id === null ? null : UserId.make(id);

const toTeamId = (id: string | null | undefined) =>
  id === undefined ? undefined : id === null ? null : TeamId.make(id);

/**
 * Employee records (openapi.yaml `/org/employee-records*`, flow 9). Every route requires
 * `org:manage-employee-records`, checked first in each use case (AC-22), except the directory: ids,
 * names and teams for the project members dialog (own-schedule-editing open question 8).
 */
export const employeeRecordRoutes = new Hono<HttpEnv>()
  .get('/org/employee-directory', (c) =>
    runEffect(c, listEmployeeDirectory.pipe(Effect.map(presentEmployeeDirectory), mapOrgErrors)),
  )
  .get('/org/employee-records', validate('query', PageQuery), (c) =>
    runEffect(
      c,
      listEmployeeRecords(c.req.valid('query')).pipe(
        Effect.flatMap((page) =>
          describeEmployeeRecords(page.items).pipe(Effect.map((items) => ({ ...page, items }))),
        ),
        Effect.map(presentEmployeeRecordPage),
        mapOrgErrors,
      ),
    ),
  )
  .post('/org/employee-records', validate('json', EmployeeRecordCreate), (c) => {
    const body = c.req.valid('json');
    return runEffect(
      c,
      toEmployeeName(body.fullName).pipe(
        Effect.flatMap((fullName) =>
          createEmployeeRecord({
            fullName,
            userId: toUserId(body.userId) ?? null,
            teamId: toTeamId(body.teamId) ?? null,
            contractMinutes: body.contractMinutes ?? null,
            workingDays: body.workingDays,
            workingDayStart: body.workingDayStartMinute,
            employmentStart: body.employmentStart ?? null,
            employmentEnd: body.employmentEnd ?? null,
          }),
        ),
        Effect.flatMap(describeEmployeeRecord),
        Effect.map(presentEmployeeRecord),
        mapOrgErrors,
      ),
      201,
    );
  })
  .get('/org/employee-records/:employeeRecordId', validate('param', EmployeeRecordIdPath), (c) =>
    runEffect(
      c,
      getEmployeeRecord(EmployeeId.make(c.req.valid('param').employeeRecordId)).pipe(
        Effect.flatMap(describeEmployeeRecord),
        Effect.map(presentEmployeeRecord),
        mapOrgErrors,
      ),
    ),
  )
  .patch(
    '/org/employee-records/:employeeRecordId',
    validate('param', EmployeeRecordIdPath),
    validate('json', EmployeeRecordChange),
    (c) => {
      const id = EmployeeId.make(c.req.valid('param').employeeRecordId);
      const { fullName, userId, teamId, workingDayStartMinute, ...rest } = c.req.valid('json');
      return runEffect(
        c,
        Effect.gen(function* () {
          const name = fullName === undefined ? undefined : yield* toEmployeeName(fullName);
          return yield* changeEmployeeRecord(id, {
            ...rest,
            fullName: name,
            userId: toUserId(userId),
            teamId: toTeamId(teamId),
            workingDayStart: workingDayStartMinute,
          });
        }).pipe(
          Effect.flatMap(describeEmployeeRecord),
          Effect.map(presentEmployeeRecord),
          mapOrgErrors,
        ),
      );
    },
  );
