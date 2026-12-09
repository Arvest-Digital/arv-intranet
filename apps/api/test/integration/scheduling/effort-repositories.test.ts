import { env } from 'cloudflare:test';
import { DatabaseLive, UnitOfWorkLive } from '@arv/db';
import { makeHistoryEntry, seedAllocationHistory } from '@arv/db/testing';
import { EmployeeId, ProjectId, UnitOfWork, UserId } from '@arv/kernel';
import { Cause, Effect, Exit, Layer, Option } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
// The adapters are not part of scheduling's public API (wired in its Layer); tests reach them by path.
import {
  AllocationHistoryRepository,
  AllocationRepository,
} from '../../../../../modules/scheduling/src/application/ports';
import { AllocationId } from '../../../../../modules/scheduling/src/domain/allocation';
import {
  type Allocation,
  type AllocationWrite,
  HistoryEntry,
  LeaveAllocation,
  termsOf,
  WorkAllocation,
} from '../../../../../modules/scheduling/src/domain/effort-allocation';
import {
  AllocationNotFound,
  AllocationVersionConflict,
} from '../../../../../modules/scheduling/src/domain/errors';
import { DrizzleAllocationRepositoryLive } from '../../../../../modules/scheduling/src/infrastructure/drizzle-allocation-repository';
import { DrizzleAllocationHistoryRepositoryLive } from '../../../../../modules/scheduling/src/infrastructure/drizzle-history-repository';
import { resetDb, withDb } from '../../helpers';

// Storage of the start + estimate aggregate (schedule-effort-allocations ADR-0001, T06): start,
// estimate and title on the allocation, one segment per laid-out day, leave as one whole-day
// segment, and history snapshots as allocation terms.

beforeEach(resetDb);

const TestLayer = Layer.mergeAll(
  DrizzleAllocationRepositoryLive,
  DrizzleAllocationHistoryRepositoryLive,
  UnitOfWorkLive,
).pipe(Layer.provideMerge(DatabaseLive(env.HYPERDRIVE.connectionString)));

type Services = AllocationRepository | AllocationHistoryRepository | UnitOfWork;

const run = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromise(effect.pipe(Effect.provide(TestLayer)));
const runExit = <A, E>(effect: Effect.Effect<A, E, Services>) =>
  Effect.runPromiseExit(effect.pipe(Effect.provide(TestLayer)));
const failureOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.failureOption(exit.cause)) : undefined;

const CHANGER = UserId.make('6f1c1f0e-4d6a-4b8e-9b3a-2f0a3c5d7e91');
const EMPLOYEE = EmployeeId.make('0190a0b0-0000-7000-8000-000000000101');
const OTHER_EMPLOYEE = EmployeeId.make('0190a0b0-0000-7000-8000-000000000102');
const PROJECT = ProjectId.make('0190a0b0-0000-7000-8000-000000000201');
const LEAVE_PROJECT = ProjectId.make('0190a0b0-0000-7000-8000-000000000202');
const id = (n: number) =>
  AllocationId.make(`0190a0b0-0000-7000-8000-0000000a${String(n).padStart(4, '0')}`);

/** AC-01: Mon 10:00 + 20 h over a 09:00–17:00 day → Mon 10–17, Tue 9–17, Wed 9–14. */
const work = (n: number, overrides: Partial<WorkAllocation> = {}) =>
  new WorkAllocation({
    id: id(n),
    employeeId: EMPLOYEE,
    projectId: PROJECT,
    version: 1,
    startsOn: '2026-12-07',
    startsAtMinute: 600,
    estimateMinutes: 1200,
    title: 'Checkout redesign',
    pieces: [
      { date: '2026-12-07', startsAtMinute: 600, endsAtMinute: 1020 },
      { date: '2026-12-08', startsAtMinute: 540, endsAtMinute: 1020 },
      { date: '2026-12-09', startsAtMinute: 540, endsAtMinute: 840 },
    ],
    ...overrides,
  });

const leave = (n: number, overrides: Partial<LeaveAllocation> = {}) =>
  new LeaveAllocation({
    id: id(n),
    employeeId: EMPLOYEE,
    projectId: LEAVE_PROJECT,
    version: 1,
    startsOn: '2026-12-21',
    endsOn: '2026-12-24',
    ...overrides,
  });

const write = (before: Allocation | null, after: Allocation | null): AllocationWrite => ({
  allocationId: (after ?? before)!.id,
  before,
  after,
  history: new HistoryEntry({
    changeKind: before === null ? 'created' : after === null ? 'removed' : 'changed',
    before: before === null ? null : termsOf(before),
    after: after === null ? null : termsOf(after),
    splitOf: null,
  }),
  touchesPast: false,
  overflow: { pastEmploymentEnd: false, pastProjectClose: false },
});

const apply = (writes: ReadonlyArray<AllocationWrite>) =>
  run(Effect.flatMap(AllocationRepository, (r) => r.applyWrites(writes, CHANGER)));
const find = (n: number) =>
  run(Effect.flatMap(AllocationRepository, (r) => r.findAllocation(id(n))));

const rowsOf = (n: number) =>
  withDb(async (db) => {
    const {
      rows: [allocation],
    } = await db.execute<Record<string, unknown>>(
      `SELECT starts_on::text AS "startsOn", starts_at_minute AS "startsAtMinute",
              estimate_minutes AS "estimateMinutes", title, version
       FROM scheduling.allocations WHERE id = '${id(n)}'`,
    );
    const { rows: segments } = await db.execute<Record<string, unknown>>(
      `SELECT starts_on::text AS "startsOn", ends_on::text AS "endsOn",
              starts_at_minute AS "startsAtMinute", ends_at_minute AS "endsAtMinute"
       FROM scheduling.allocation_segments WHERE allocation_id = '${id(n)}' ORDER BY starts_on`,
    );
    return { allocation, segments };
  });

describe('DrizzleAllocationRepository: start + estimate allocations (T06)', () => {
  it('inserts work with start, estimate, title and one segment per laid-out day, and reads it back', async () => {
    await apply([write(null, work(1))]);

    expect(await rowsOf(1)).toEqual({
      allocation: {
        startsOn: '2026-12-07',
        startsAtMinute: 600,
        estimateMinutes: 1200,
        title: 'Checkout redesign',
        version: 1,
      },
      segments: [
        { startsOn: '2026-12-07', endsOn: '2026-12-07', startsAtMinute: 600, endsAtMinute: 1020 },
        { startsOn: '2026-12-08', endsOn: '2026-12-08', startsAtMinute: 540, endsAtMinute: 1020 },
        { startsOn: '2026-12-09', endsOn: '2026-12-09', startsAtMinute: 540, endsAtMinute: 840 },
      ],
    });
    const found = Option.getOrThrow(await find(1));
    expect(found.allocation).toEqual(work(1));
    expect(found.lastChangedBy).toBe(CHANGER);
    expect(found.createdAt).toBeInstanceOf(Date);
  });

  it('stores leave as one whole-day segment with no start, estimate or title', async () => {
    await apply([write(null, leave(2))]);

    expect(await rowsOf(2)).toEqual({
      allocation: {
        startsOn: null,
        startsAtMinute: null,
        estimateMinutes: null,
        title: null,
        version: 1,
      },
      segments: [
        { startsOn: '2026-12-21', endsOn: '2026-12-24', startsAtMinute: null, endsAtMinute: null },
      ],
    });
    expect(Option.getOrThrow(await find(2)).allocation).toEqual(leave(2));
  });

  it('round-trips a work allocation with no title', async () => {
    await apply([write(null, work(1, { title: null }))]);
    expect(Option.getOrThrow(await find(1)).allocation).toEqual(work(1, { title: null }));
  });

  it('lists a person’s allocations by start, work and leave, without other people’s', async () => {
    const later = work(3, {
      startsOn: '2026-12-09',
      startsAtMinute: 840,
      estimateMinutes: 180,
      title: null,
      pieces: [{ date: '2026-12-09', startsAtMinute: 840, endsAtMinute: 1020 }],
    });
    const someoneElse = work(4, { employeeId: OTHER_EMPLOYEE });
    await apply([
      write(null, leave(2)),
      write(null, later),
      write(null, work(1)),
      write(null, someoneElse),
    ]);

    const listed = await run(
      Effect.flatMap(AllocationRepository, (r) => r.listForEmployee(EMPLOYEE)),
    );
    expect(listed).toEqual([work(1), later, leave(2)]);
  });

  it('updates several allocations in one call: terms, version and the whole layout replaced', async () => {
    await apply([write(null, work(1)), write(null, leave(2))]);
    const moved = work(1, {
      version: 2,
      startsOn: '2026-12-08',
      startsAtMinute: 540,
      title: 'Checkout redesign, part 1',
      pieces: [
        { date: '2026-12-08', startsAtMinute: 540, endsAtMinute: 1020 },
        { date: '2026-12-09', startsAtMinute: 540, endsAtMinute: 1020 },
        { date: '2026-12-10', startsAtMinute: 540, endsAtMinute: 780 },
      ],
    });
    const longerLeave = leave(2, { version: 2, endsOn: '2026-12-31' });
    await apply([write(work(1), moved), write(leave(2), longerLeave)]);

    expect(Option.getOrThrow(await find(1)).allocation).toEqual(moved);
    expect(Option.getOrThrow(await find(2)).allocation).toEqual(longerLeave);
    expect((await rowsOf(1)).segments).toHaveLength(3);
  });

  it('deletes an allocation with its segments', async () => {
    await apply([write(null, work(1))]);
    await apply([write(work(1), null)]);
    expect(await find(1)).toEqual(Option.none());
    expect((await rowsOf(1)).segments).toEqual([]);
  });

  it('refuses a stale version with the stored one and rolls the whole unit of work back', async () => {
    await apply([write(null, work(1)), write(null, leave(2))]);
    const exit = await runExit(
      Effect.flatMap(UnitOfWork, (uow) =>
        uow.transactional(
          Effect.flatMap(AllocationRepository, (r) =>
            r.applyWrites(
              [
                write(leave(2), leave(2, { version: 2, endsOn: '2026-12-31' })),
                write(work(1, { version: 7 }), work(1, { version: 8, title: null })),
              ],
              CHANGER,
            ),
          ),
        ),
      ),
    );
    expect(failureOf(exit)).toEqual(
      new AllocationVersionConflict({ allocationId: id(1), expectedVersion: 7, currentVersion: 1 }),
    );
    expect(Option.getOrThrow(await find(2)).allocation).toEqual(leave(2));
  });

  it('refuses a write to an allocation that is gone', async () => {
    const exit = await runExit(
      Effect.flatMap(AllocationRepository, (r) => r.applyWrites([write(work(9), null)], CHANGER)),
    );
    expect(failureOf(exit)).toEqual(new AllocationNotFound({ allocationId: id(9) }));
  });
});

describe('DrizzleAllocationHistoryRepository: start + estimate entries (T06)', () => {
  const since = new Date(0);
  const list = (n: number) =>
    run(Effect.flatMap(AllocationHistoryRepository, (r) => r.listTermsForAllocation(id(n), since)));

  it('round-trips entries with the new kinds, terms snapshots and the split origin', async () => {
    const part = work(5, { estimateMinutes: 420, pieces: [work(1).pieces[0]!] });
    const entries = [
      new HistoryEntry({
        changeKind: 'split',
        before: termsOf(work(1)),
        after: termsOf(part),
        splitOf: null,
      }),
      new HistoryEntry({
        changeKind: 'created',
        before: null,
        after: termsOf(part),
        splitOf: id(1),
      }),
      new HistoryEntry({
        changeKind: 'reflowed',
        before: termsOf(part),
        after: termsOf(part),
        splitOf: null,
      }),
    ];
    await run(
      Effect.flatMap(AllocationHistoryRepository, (r) =>
        r.appendTerms(
          entries.map((entry) => ({
            allocationId: id(5),
            employeeId: EMPLOYEE,
            projectId: PROJECT,
            entry,
            changedBy: CHANGER,
          })),
        ),
      ),
    );

    expect((await list(5)).map((h) => h.entry)).toEqual(entries);
  });

  it('reads old leave snapshots, stage 3 and rate-shaped, as leave terms (ADR-0002)', async () => {
    await withDb((db) =>
      seedAllocationHistory(db, [
        makeHistoryEntry({
          allocationId: id(2),
          employeeId: EMPLOYEE,
          projectId: LEAVE_PROJECT,
          changedBy: CHANGER,
          createdAt: new Date('2026-11-01T09:00:00Z'),
          afterValues: [
            {
              startsOn: '2026-12-21',
              endsOn: '2026-12-24',
              startsAtMinute: null,
              endsAtMinute: null,
            },
          ],
        }),
        makeHistoryEntry({
          allocationId: id(2),
          employeeId: EMPLOYEE,
          projectId: LEAVE_PROJECT,
          changedBy: CHANGER,
          changeKind: 'changed',
          effectiveFrom: '2026-11-02',
          createdAt: new Date('2026-11-02T09:00:00Z'),
          beforeValues: [
            {
              startsOn: '2026-12-21',
              endsOn: '2026-12-24',
              rateMinutes: null,
              ratePeriod: 'full-day',
            },
          ],
          afterValues: [
            {
              startsOn: '2026-12-21',
              endsOn: '2026-12-31',
              startsAtMinute: null,
              endsAtMinute: null,
            },
          ],
        }),
      ]),
    );

    const listed = await list(2);
    expect(listed.map((h) => h.entry)).toEqual([
      new HistoryEntry({
        changeKind: 'created',
        before: null,
        after: termsOf(leave(2)),
        splitOf: null,
      }),
      new HistoryEntry({
        changeKind: 'changed',
        before: termsOf(leave(2)),
        after: termsOf(leave(2, { endsOn: '2026-12-31' })),
        splitOf: null,
      }),
    ]);
  });
});
