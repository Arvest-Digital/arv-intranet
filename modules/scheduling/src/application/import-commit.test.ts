import { type Actor, PermissionDenied } from '@arv/kernel';
import { MANAGE_EMPLOYEE_RECORDS } from '@arv/org';
import { MANAGE_PROJECTS } from '@arv/projects';
import { Cause, Effect, Exit, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ImportAlreadyCompleted,
  ImportConfirmationRequired,
  ImportFileInvalid,
  ImportPermissionsMissing,
} from '../domain/errors';
import { INTERVAL_ROW_MESSAGE, RANGE_ROW_MESSAGE } from '../domain/import-rows';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { getImportStatus, importSpreadsheet, MAX_IMPORT_BYTES } from './import-commit';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

/** schedule-effort-allocations rows (AC-22): start date, start time, estimate in hours, title; End for leave. */
const HEADER =
  'Employee,Team,Contract hours,Working days,Employment start,Employment end,Project,Project type,Start,Start time,Estimate,Title,End';
const line = (...cells: string[]) => cells.join(',');
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n');

const CLEAN = csv(
  line(
    'Ada Lovelace',
    'Platform',
    '40',
    'Mon-Fri',
    '2025-01-06',
    '',
    'Atlas',
    'client',
    '2026-11-02',
    '10:00',
    '20',
    '',
    '',
  ),
  line(
    'Ada Lovelace',
    'Platform',
    '40',
    'Mon-Fri',
    '2025-01-06',
    '',
    'Orion',
    '',
    '2026-11-02',
    '13:00',
    '4',
    'Login page',
    '',
  ),
  line(
    'Grace Hopper',
    'platform ',
    '',
    '',
    '',
    '',
    'Atlas',
    '',
    '2026-11-02',
    '09:00',
    '7.5',
    '',
    '',
  ),
  line(
    'Alan Turing',
    '',
    '32',
    'Mon-Thu',
    '2024-03-01',
    '',
    'Annual leave',
    'leave',
    '2026-12-21',
    '',
    '',
    '',
    '2026-12-24',
  ),
);

/** An uploaded file whose reads are counted, to prove refusals happen before reading. */
const upload = (text: string) => {
  const file = {
    reads: 0,
    size: new TextEncoder().encode(text).length,
    text: async () => {
      file.reads += 1;
      return text;
    },
  };
  return file;
};

let fakes: SchedulingFakes;
let importer: Actor;

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor = importer) =>
  Effect.runPromiseExit(
    effect.pipe(Effect.provide(Layer.merge(fakes.layer, fakes.as(actor)))) as Effect.Effect<
      A,
      E,
      never
    >,
  );

const failed = async <A, E>(promise: Promise<Exit.Exit<A, E>>): Promise<E> => {
  const exit = await promise;
  if (Exit.isSuccess(exit))
    throw new Error(`expected a failure, got ${JSON.stringify(exit.value)}`);
  const error = Cause.failureOption(exit.cause);
  if (Option.isNone(error))
    throw new Error(`expected a typed failure, got: ${Cause.pretty(exit.cause)}`);
  return error.value;
};

const succeeded = async <A, E>(promise: Promise<Exit.Exit<A, E>>): Promise<A> => {
  const exit = await promise;
  if (Exit.isFailure(exit)) throw new Error(`expected success, got ${exit.cause}`);
  return exit.value;
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  importer = fakes.user([EDIT_ALLOCATIONS, MANAGE_EMPLOYEE_RECORDS, MANAGE_PROJECTS]);
});

describe('importSpreadsheet — refusals', () => {
  it('names every missing permission without reading the file (AC-33)', async () => {
    const file = upload(CLEAN);
    const error = await failed(
      run(importSpreadsheet({ file, confirm: true }), fakes.user([EDIT_ALLOCATIONS])),
    );
    expect(error).toEqual(
      new ImportPermissionsMissing({ missing: [MANAGE_EMPLOYEE_RECORDS, MANAGE_PROJECTS] }),
    );
    expect(file.reads).toBe(0);
  });

  it('refuses a second import once the first completed, without reading the file (AC-32)', async () => {
    const earlier = fakes.seedImportRun(
      importer._tag === 'User' ? importer.id : (undefined as never),
      new Date('2026-10-01T09:00:00Z'),
    );
    const file = upload(CLEAN);
    expect(await failed(run(importSpreadsheet({ file, confirm: false })))).toEqual(
      new ImportAlreadyCompleted({ completedAt: earlier.createdAt }),
    );
    expect(file.reads).toBe(0);
  });

  it('refuses a file over the size limit without reading it', async () => {
    const file = { ...upload(CLEAN), size: MAX_IMPORT_BYTES + 1 };
    expect(await failed(run(importSpreadsheet({ file, confirm: false })))).toBeInstanceOf(
      ImportFileInvalid,
    );
  });
});

describe('importSpreadsheet — preview, then confirm (AC-30, ADR-0010)', () => {
  it('answers an unconfirmed upload with the preview and creates nothing', async () => {
    const error = await failed(run(importSpreadsheet({ file: upload(CLEAN), confirm: false })));
    expect(error).toBeInstanceOf(ImportConfirmationRequired);
    expect(error).toMatchObject({
      employeeRecordsToCreate: 3,
      projectsToCreate: 3,
      // Orion (row 3) splits Atlas (row 2) in two, and Atlas's rest is one allocation per day
      // (D-22): seven allocations from four rows.
      allocationsToCreate: 7,
      incompleteRecords: 1,
      overbookedWeeks: [],
    });
    // Atlas: Mon 10–13, then after Orion (Mon 13–17) its other 17 h end Thu 10:00.
    expect(
      (error as ImportConfirmationRequired).rows.map((r) => [
        r.row,
        r.endsOn,
        r.endsAtMinute,
        r.parts,
      ]),
    ).toEqual([
      [2, '2026-11-05', 600, 4],
      [3, '2026-11-02', 1020, 1],
      [4, null, null, 1],
      [5, '2026-12-24', null, 1],
    ]);
    expect(fakes.resources()).toEqual([]);
    expect(fakes.effortAllocations()).toEqual([]);
    expect(fakes.importRun()).toBeNull();
  });

  it('a confirmed upload stores records, projects, the laid-out queue with imported history, and the run', async () => {
    const orion = fakes.seedProject({ name: 'Orion', type: 'internal' });

    const completed = await succeeded(
      run(importSpreadsheet({ file: upload(CLEAN), confirm: true })),
    );

    const actorId = importer._tag === 'User' ? importer.id : undefined;
    expect(completed).toMatchObject({
      importedBy: actorId,
      employeeRecordsCreated: 3,
      projectsCreated: 2,
      allocationsCreated: 7,
    });
    expect(fakes.importRun()).toEqual(completed);

    const people = new Map(fakes.resources().map((r) => [r.fullName, r]));
    expect([...people.keys()]).toEqual(['Ada Lovelace', 'Grace Hopper', 'Alan Turing']);
    // «platform » matches the team «Platform» the first record created (AC-19d).
    expect(people.get('Grace Hopper')?.teamId).toBe(people.get('Ada Lovelace')?.teamId);
    // Each person's save took their lock, as every save does (T08).
    expect(fakes.locks()).toEqual(
      ['Ada Lovelace', 'Grace Hopper', 'Alan Turing'].map((n) => people.get(n)?.employeeId),
    );

    const projects = new Map(fakes.projects().map((p) => [p.name, p]));
    expect([...projects.keys()].sort()).toEqual(['Annual leave', 'Atlas', 'Orion']);
    const atlas = projects.get('Atlas')?.id;

    const stored = fakes
      .effortAllocations()
      .map(({ allocation: a, lastChangedBy }) => [
        a.employeeId,
        a.projectId,
        a.version,
        lastChangedBy,
        a.kind === 'work'
          ? [
              a.startsOn,
              a.startsAtMinute,
              a.estimateMinutes,
              a.title,
              a.pieces.map((p) => [p.date, p.startsAtMinute, p.endsAtMinute]),
            ]
          : [a.startsOn, a.endsOn],
      ]);
    const ada = people.get('Ada Lovelace')?.employeeId;
    // In any order: the day parts are stored as the saves made them.
    const sorted = (rows: ReadonlyArray<unknown>) =>
      [...rows].sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
    expect(sorted(stored)).toEqual(
      sorted([
        // Atlas Mon 10–13, Orion Mon 13–17 (split, D-06), then Atlas's other 17 h Mon 17 – Wed 16 over
        // the 09:00–18:00 window (working-day-lunch ADR-0001). The preview above still lays out
        // without the reserve hour (open in working-day-lunch T03, see `import-preview.ts`).
        // Grace's record is incomplete: nothing laid out (AC-06).
        [ada, atlas, 1, actorId, ['2026-11-02', 600, 180, null, [['2026-11-02', 600, 780]]]],
        [
          ada,
          orion.id,
          1,
          actorId,
          ['2026-11-02', 780, 240, 'Login page', [['2026-11-02', 780, 1020]]],
        ],
        // One allocation per day (D-22).
        [ada, atlas, 1, actorId, ['2026-11-02', 1020, 60, null, [['2026-11-02', 1020, 1080]]]],
        [ada, atlas, 1, actorId, ['2026-11-03', 540, 540, null, [['2026-11-03', 540, 1080]]]],
        [ada, atlas, 1, actorId, ['2026-11-04', 540, 420, null, [['2026-11-04', 540, 960]]]],
        [
          people.get('Grace Hopper')?.employeeId,
          atlas,
          1,
          actorId,
          ['2026-11-02', 540, 450, null, []],
        ],
        [
          people.get('Alan Turing')?.employeeId,
          projects.get('Annual leave')?.id,
          1,
          actorId,
          ['2026-12-21', '2026-12-24'],
        ],
      ]),
    );

    const history = fakes.termsHistory();
    expect(history).toHaveLength(7);
    expect(
      history.every(
        (h) =>
          h.entry.changeKind === 'imported' && h.entry.before === null && h.changedBy === actorId,
      ),
    ).toBe(true);
    expect(history.map((h) => h.allocationId).sort()).toEqual(
      fakes
        .effortAllocations()
        .map((a) => a.allocation.id)
        .sort(),
    );
  });

  it('a failing save mid-commit leaves nothing behind', async () => {
    let saves = 0;
    fakes.hooks.beforeWrite = () => {
      saves += 1;
      if (saves === 2) throw new Error('the second person failed');
    };

    const exit = await run(importSpreadsheet({ file: upload(CLEAN), confirm: true }));

    expect(Exit.isFailure(exit) && Cause.isDie(exit.cause)).toBe(true);
    expect(saves).toBe(2);
    expect(fakes.resources()).toEqual([]);
    expect(fakes.projects()).toEqual([]);
    expect(fakes.effortAllocations()).toEqual([]);
    expect(fakes.termsHistory()).toEqual([]);
    expect(fakes.importRun()).toBeNull();
  });

  it('confirming problem rows still refuses them: the preview is recomputed', async () => {
    const error = await failed(
      run(
        importSpreadsheet({
          file: upload(
            csv(
              line(
                'Ada Lovelace',
                '',
                '40',
                '',
                '2025-01-06',
                '',
                'Atlas',
                '',
                '2026-11-02',
                '',
                '',
                '',
                '',
              ),
            ),
          ),
          confirm: true,
        }),
      ),
    );
    expect(error).toMatchObject({ _tag: 'ImportProblemRows' });
    expect(fakes.importRun()).toBeNull();
  });

  it('a confirmed upload with a range or interval row creates nothing (AC-22)', async () => {
    const error = await failed(
      run(
        importSpreadsheet({
          file: upload(
            [
              'Employee,Contract hours,Employment start,Project,Start,Start time,Estimate,End,End time',
              'Ada Lovelace,40,2025-01-06,Atlas,2026-11-02,09:00,8,2026-11-06,',
              'Grace Hopper,40,2025-01-06,Atlas,2026-11-02,09:00,4,,13:00',
            ].join('\n'),
          ),
          confirm: true,
        }),
      ),
    );
    expect(error).toMatchObject({
      _tag: 'ImportProblemRows',
      rows: [
        { row: 2, reason: 'invalid_allocation', message: RANGE_ROW_MESSAGE },
        { row: 3, reason: 'invalid_allocation', message: INTERVAL_ROW_MESSAGE },
      ],
    });
    expect(fakes.resources()).toEqual([]);
    expect(fakes.effortAllocations()).toEqual([]);
    expect(fakes.importRun()).toBeNull();
  });
});

describe('getImportStatus (AC-32)', () => {
  it('is none before the import and the run after it', async () => {
    expect(await succeeded(run(getImportStatus))).toEqual(Option.none());
    const earlier = fakes.seedImportRun(
      importer._tag === 'User' ? importer.id : (undefined as never),
    );
    expect(await succeeded(run(getImportStatus))).toEqual(Option.some(earlier));
  });

  it('requires edit-allocations', async () => {
    expect(await failed(run(getImportStatus, fakes.user([VIEW_WHOLE_BOARD])))).toBeInstanceOf(
      PermissionDenied,
    );
  });
});
