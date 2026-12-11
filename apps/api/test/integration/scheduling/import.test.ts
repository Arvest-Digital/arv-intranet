import { env } from 'cloudflare:test';
import {
  ImportCompletedDetails,
  ImportPreview,
  ImportProblemRowsDetails,
  ImportResult,
  ImportStatus,
  MissingPermissions,
} from '@arv/contracts/scheduling';
import { ApiErrorBody } from '@arv/contracts/shared';
import { DatabaseLive } from '@arv/db';
import {
  makeAccessRole,
  makeEmployeeRecord,
  makeProject,
  makeSession,
  makeUser,
  seedAccessRoles,
  seedEmployeeRecords,
  seedProjects,
  seedSessions,
  seedUserAccessRoles,
  seedUsers,
} from '@arv/db/testing';
import { Actor, Permission, UserId } from '@arv/kernel';
import { Effect, Exit, Schema } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { importSpreadsheet } from '../../../../../modules/scheduling/src/application/import-commit';
import { AllocationHistoryRepository } from '../../../../../modules/scheduling/src/application/ports';
import { makeAppLayer } from '../../../src/composition';
import { api, resetDb, withDb } from '../../helpers';

/**
 * T35 — the one-time import (openapi.yaml `getImportStatus`, `importSpreadsheet`; flow 13, AC-30–
 * AC-33, ADR-0010) through the real Worker and Postgres. Every body is decoded with its contract
 * schema, every error with `ApiErrorBody` and its `details` with the schema its `code` names.
 */

beforeEach(resetDb);

/** schedule-effort-allocations rows (AC-22): start date, start time, estimate in hours, title; End for leave. */
const HEADER =
  'Employee,Team,Contract hours,Working days,Employment start,Employment end,Project,Project type,Start,Start time,Estimate,Title,End';
const line = (...cells: string[]) => cells.join(',');
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

/**
 * Past and future rows: the import brings in the plan as it stands, history included. Test Ada's
 * second row starts inside her first (Tue 13:00) and splits it (D-06); Test Grace has no contract
 * hours, so nothing can be laid out for her (AC-06).
 */
const CLEAN = csv(
  line(
    'Test Ada',
    'Platform',
    '40',
    'Mon-Fri',
    '2025-01-06',
    '',
    'Test Atlas',
    'client',
    '2026-01-05',
    '10:00',
    '20',
    '',
    '',
  ),
  line(
    'Test Ada',
    'Platform',
    '40',
    'Mon-Fri',
    '2025-01-06',
    '',
    'Test Orion',
    '',
    '2026-01-06',
    '13:00',
    '4',
    'Login page',
    '',
  ),
  line(
    'Test Grace',
    'Platform',
    '',
    '',
    '',
    '',
    'Test Atlas',
    '',
    '2026-01-05',
    '09:00',
    '7.5',
    '',
    '',
  ),
  line(
    'Test Alan',
    '',
    '32',
    'Mon-Thu',
    '2024-03-01',
    '',
    'Test Annual leave',
    'leave',
    '2026-12-21',
    '',
    '',
    '',
    '2026-12-24',
  ),
);

const ALL = [
  'scheduling:edit-allocations',
  'org:manage-employee-records',
  'projects:manage-projects',
];

const setup = () =>
  withDb(async (db) => {
    const users = await seedUsers(db, [
      makeUser({ name: 'Test Importer' }),
      makeUser({ name: 'Test Planner' }),
    ]);
    const [importer, planner] = users.map((u) => u!);
    const [importers, planners] = await seedAccessRoles(db, [
      makeAccessRole({ name: 'Importers', permissionKeys: ALL }),
      makeAccessRole({ name: 'Planners', permissionKeys: ['scheduling:edit-allocations'] }),
    ]);
    await seedUserAccessRoles(db, [
      { userId: importer!.id, accessRoleId: importers!.id },
      { userId: planner!.id, accessRoleId: planners!.id },
    ]);
    const [importerToken = '', plannerToken = ''] = (
      await seedSessions(
        db,
        users.map((u) => makeSession({ userId: u!.id })),
      )
    ).map((s) => s!.token);
    // Already open: reused, not created again (AC-24).
    await seedProjects(db, [makeProject({ name: 'Test Orion', type: 'internal' })]);
    return { importer: importer!, importerToken, plannerToken };
  });

const upload = (token: string, text: string, confirm?: boolean) => {
  const form = new FormData();
  form.append('file', new File([text], 'plan.csv', { type: 'text/csv' }));
  if (confirm !== undefined) form.append('confirm', String(confirm));
  return api('/scheduling/import', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: form,
  });
};

const status = (token: string) =>
  api('/scheduling/import', { headers: { authorization: `Bearer ${token}` } });

const body = async <S extends Schema.Schema.AnyNoContext>(schema: S, res: Response) =>
  Schema.decodeUnknownSync(schema)(await res.json()) as Schema.Schema.Type<S>;

const errorOf = async (res: Response) => (await body(ApiErrorBody, res)).error;

const select = (text: string) => withDb(async (db) => (await db.execute(text)).rows);

const count = async (table: string) =>
  ((await select(`SELECT count(*)::int AS n FROM ${table}`))[0] as { n: number }).n;

const everything = async () => ({
  records: await count('org.employee_records'),
  teams: await count('org.teams'),
  projects: await count('projects.projects'),
  allocations: await count('scheduling.allocations'),
  segments: await count('scheduling.allocation_segments'),
  history: await count('scheduling.allocation_history'),
  runs: await count('scheduling.import_runs'),
});

const NOTHING = {
  records: 0,
  teams: 0,
  // The seeded open project.
  projects: 1,
  allocations: 0,
  segments: 0,
  history: 0,
  runs: 0,
};

describe('POST /scheduling/import', () => {
  it('an unconfirmed upload → 409 ConfirmationRequired with the preview; nothing created (AC-30)', async () => {
    const s = await setup();
    const res = await upload(s.importerToken, CLEAN);

    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error).toMatchObject({
      _tag: 'ConfirmationRequired',
      code: 'scheduling.import_confirmation_required',
      message: 'Review the import before confirming',
    });
    const preview = Schema.decodeUnknownSync(ImportPreview)(error.details);
    expect(preview).toMatchObject({
      employeeRecordsToCreate: 3,
      projectsToCreate: 2,
      // Test Atlas is split by Test Orion and cut into one allocation per day (D-22): four parts.
      allocationsToCreate: 7,
      incompleteRecords: 1,
      overbookedWeeks: [],
    });
    // Each row with its laid-out end (AC-22): working hours 09:00–17:00. The preview still lays out
    // without the reserve hour (open in working-day-lunch T03, see `import-preview.ts`); the stored
    // layout below uses the 09:00–18:00 window.
    expect(
      preview.rows.map((r) => [
        r.row,
        r.fullName,
        r.project,
        r.kind,
        r.startsOn,
        r.startsAtMinute,
        r.estimateMinutes,
        r.title,
        r.endsOn,
        r.endsAtMinute,
        r.parts,
        r.needsAttention,
      ]),
    ).toEqual([
      // Mon 10–17, Tue 09–13, [Orion], Wed 09–17, Thu 09–10.
      [
        2,
        'Test Ada',
        'Test Atlas',
        'work',
        '2026-01-05',
        600,
        1200,
        null,
        '2026-01-08',
        600,

        // Mon, Tue before Orion, Wed and Thu (one allocation per day, D-22).
        4,
        false,
      ],
      [
        3,
        'Test Ada',
        'Test Orion',
        'work',
        '2026-01-06',
        780,
        240,
        'Login page',
        '2026-01-06',
        1020,
        1,
        false,
      ],
      [4, 'Test Grace', 'Test Atlas', 'work', '2026-01-05', 540, 450, null, null, null, 1, true],
      [
        5,
        'Test Alan',
        'Test Annual leave',
        'leave',
        '2026-12-21',
        null,
        null,
        null,
        '2026-12-24',
        null,
        1,
        false,
      ],
    ]);
    expect(await everything()).toEqual(NOTHING);
  });

  it('a confirmed upload → 201 and everything created, stamped with the importer (AC-30)', async () => {
    const s = await setup();
    const res = await upload(s.importerToken, CLEAN, true);

    expect(res.status).toBe(201);
    const result = await body(ImportResult, res);
    expect(result).toMatchObject({
      importedBy: { id: s.importer.id, name: 'Test Importer' },
      employeeRecordsCreated: 3,
      projectsCreated: 2,
      allocationsCreated: 7,
    });

    expect(await everything()).toEqual({
      records: 3,
      teams: 1,
      projects: 3,
      allocations: 7,
      // Atlas 4 one-day parts, Orion 1, leave 1; none for Test Grace (incomplete record).
      segments: 6,
      history: 7,
      runs: 1,
    });
    expect(
      await select(
        `SELECT DISTINCT change_kind, split_of, before_values, changed_by
           FROM scheduling.allocation_history`,
      ),
    ).toEqual([
      { change_kind: 'imported', split_of: null, before_values: null, changed_by: s.importer.id },
    ]);
    // The stored terms and layout (D-03), as the queue laid them out over the 09:00–18:00 window
    // (working-day-lunch ADR-0001): Atlas Mon 10–18, Tue 09–13, [Orion 13–17], Tue 17–18, Wed 09–16,
    // one allocation per day (D-22).
    expect(
      await select(
        `SELECT r.full_name, p.name AS project, a.starts_on::text AS start, a.starts_at_minute AS at,
                a.estimate_minutes AS estimate, a.title, a.version, a.last_changed_by,
                coalesce(
                  (SELECT json_agg(json_build_array(s.starts_on::text, s.ends_on::text, s.starts_at_minute, s.ends_at_minute)
                                   ORDER BY s.starts_on)
                     FROM scheduling.allocation_segments s WHERE s.allocation_id = a.id),
                  '[]'::json) AS layout
           FROM scheduling.allocations a
           JOIN org.employee_records r ON r.id = a.employee_id
           JOIN projects.projects p ON p.id = a.project_id
          ORDER BY r.full_name, a.starts_on NULLS LAST, a.starts_at_minute, p.name`,
      ),
    ).toEqual(
      (
        [
          [
            'Test Ada',
            'Test Atlas',
            '2026-01-05',
            600,
            480,
            null,
            [['2026-01-05', '2026-01-05', 600, 1080]],
          ],
          [
            'Test Ada',
            'Test Atlas',
            '2026-01-06',
            540,
            240,
            null,
            [['2026-01-06', '2026-01-06', 540, 780]],
          ],
          [
            'Test Ada',
            'Test Orion',
            '2026-01-06',
            780,
            240,
            'Login page',
            [['2026-01-06', '2026-01-06', 780, 1020]],
          ],
          [
            'Test Ada',
            'Test Atlas',
            '2026-01-06',
            1020,
            60,
            null,
            [['2026-01-06', '2026-01-06', 1020, 1080]],
          ],
          [
            'Test Ada',
            'Test Atlas',
            '2026-01-07',
            540,
            420,
            null,
            [['2026-01-07', '2026-01-07', 540, 960]],
          ],
          [
            'Test Alan',
            'Test Annual leave',
            null,
            null,
            null,
            null,
            [['2026-12-21', '2026-12-24', null, null]],
          ],
          ['Test Grace', 'Test Atlas', '2026-01-05', 540, 450, null, []],
        ] as const
      ).map(([full_name, project, start, at, estimate, title, layout]) => ({
        full_name,
        project,
        start,
        at,
        estimate,
        title,
        version: 1,
        last_changed_by: s.importer.id,
        layout,
      })),
    );

    const after = await body(ImportStatus, await status(s.importerToken));
    expect(after).toEqual({ completed: true, run: result });
  });

  it('a second import → 409 with the one-time message (AC-32)', async () => {
    const s = await setup();
    const first = await body(ImportResult, await upload(s.importerToken, CLEAN, true));

    const res = await upload(s.importerToken, CLEAN, false);

    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error).toMatchObject({
      _tag: 'Conflict',
      code: 'scheduling.import_already_completed',
      message: 'The import is one-time; make later changes on the board',
    });
    expect(Schema.decodeUnknownSync(ImportCompletedDetails)(error.details)).toEqual({
      completedAt: first.createdAt,
    });
    expect(await count('scheduling.import_runs')).toBe(1);
  });

  it('problem rows → 400 import_problem_rows listing each, nothing created (AC-31)', async () => {
    const s = await setup();
    await withDb((db) =>
      seedEmployeeRecords(db, [
        makeEmployeeRecord({ fullName: 'Test Ada', lastChangedBy: s.importer.id }),
      ]),
    );
    const res = await upload(
      s.importerToken,
      csv(
        line(
          'Test Ada',
          '',
          '40',
          '',
          '2025-01-06',
          '',
          'Test Atlas',
          '',
          '2026-01-05',
          '09:00',
          '8',
          '',
          '',
        ),
        // The old format: a date range with a daily interval (AC-22).
        line(
          'Test Bob',
          '',
          '40',
          '',
          '2025-01-06',
          '',
          'Test Atlas',
          '',
          '2026-01-05',
          '09:00',
          '',
          '',
          '2026-01-30',
        ),
      ),
      true,
    );

    expect(res.status).toBe(400);
    const error = await errorOf(res);
    expect(error).toMatchObject({
      _tag: 'ValidationError',
      code: 'scheduling.import_problem_rows',
      message: '2 rows need fixing; nothing was imported (3 problems)',
    });
    expect(Schema.decodeUnknownSync(ImportProblemRowsDetails)(error.details).rows).toEqual([
      {
        row: 2,
        reason: 'similar_name',
        message: '«Test Ada» already has an employee record; the import only creates new ones',
      },
      { row: 3, reason: 'empty_hours', message: 'Estimate is empty' },
      {
        row: 3,
        reason: 'invalid_allocation',
        message:
          'A date range can no longer be imported for work: give the Start date, a Start time and an Estimate in hours, and leave End empty; the end is laid out over the working hours',
      },
    ]);
    expect(await count('scheduling.allocations')).toBe(0);
    expect(await count('org.employee_records')).toBe(1);
  });

  it('a file that is not the planning spreadsheet → 400 platform.validation_failed', async () => {
    const s = await setup();
    const res = await upload(s.importerToken, 'Name,Hours\nTest Ada,8');
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatchObject({
      code: 'platform.validation_failed',
      message: 'The header row lacks the columns «Project», «Start»',
    });
  });

  it('no file part → 400 platform.validation_failed', async () => {
    const s = await setup();
    const res = await api('/scheduling/import', {
      method: 'POST',
      headers: { authorization: `Bearer ${s.importerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('platform.validation_failed');
  });

  it('missing permissions → 403 naming every one (AC-33)', async () => {
    const s = await setup();
    const res = await upload(s.plannerToken, CLEAN, true);

    expect(res.status).toBe(403);
    const error = await errorOf(res);
    expect(error).toMatchObject({
      _tag: 'Forbidden',
      code: 'scheduling.missing_permission',
      message: 'You lack the permissions: manage employee records, manage projects',
    });
    expect(Schema.decodeUnknownSync(MissingPermissions)(error.details)).toEqual({
      missingPermissions: ['org:manage-employee-records', 'projects:manage-projects'],
    });
    expect(await everything()).toEqual(NOTHING);
  });

  it('no session → 401', async () => {
    await setup();
    const res = await upload('not-a-token', CLEAN, true);
    expect(res.status).toBe(401);
  });
});

describe('GET /scheduling/import (AC-32)', () => {
  it('reports no completed import before the import', async () => {
    const s = await setup();
    const res = await status(s.plannerToken);
    expect(res.status).toBe(200);
    expect(await body(ImportStatus, res)).toEqual({ completed: false, run: null });
  });
});

describe('the commit in one unit of work (ADR-0006)', () => {
  it('a failure after the allocations are written leaves nothing in any schema', async () => {
    const s = await setup();
    const actor = Actor.User({
      id: UserId.make(s.importer.id),
      permissions: new Set(ALL.map((p) => Permission.make(p))),
    });
    const appLayer = makeAppLayer(env, actor, DatabaseLive(env.HYPERDRIVE.connectionString));

    // The real repositories, except that the history write fails after allocations were written.
    const exit = await Effect.runPromiseExit(
      importSpreadsheet({
        file: { size: CLEAN.length, text: async () => CLEAN },
        confirm: true,
      }).pipe(
        Effect.provideServiceEffect(
          AllocationHistoryRepository,
          Effect.map(AllocationHistoryRepository, (real) => ({
            ...real,
            appendTerms: () => Effect.dieMessage('history write failed mid-commit'),
          })),
        ),
        Effect.provide(appLayer),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);
    expect(await everything()).toEqual(NOTHING);
  });
});
