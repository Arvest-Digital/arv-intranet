import { type Actor, type EmployeeId, PermissionDenied, type ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AllocationId } from '../domain/allocation';
import type { LayoutPiece, WorkAllocation } from '../domain/effort-allocation';
import { AllocationRulesBroken, ProjectClosed } from '../domain/errors';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { changeAllocation, createAllocation, removeAllocation } from './allocations';
import { PastChangeNeedsConfirmation } from './errors';
import { bookLeave } from './leave';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026; Ann works 40 h Mon–Fri from 09:00, a 09:00–18:00
// window with the reserve hour (working-day-lunch ADR-0001).
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const H = 60;
const day = (date: string): LayoutPiece => ({ date, startsAtMinute: 540, endsAtMinute: 1080 });

let fakes: SchedulingFakes;
let planner: Actor;
let ann: EmployeeId;
let atlas: ProjectId;
let vacation: ProjectId;

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor = planner) =>
  Effect.runPromise(
    Effect.either(
      effect.pipe(Effect.provide(Layer.merge(fakes.layer, fakes.as(actor)))) as Effect.Effect<
        A,
        E,
        never
      >,
    ),
  );

const right = <A, E>(result: Either.Either<A, E>): A => {
  if (Either.isLeft(result)) throw new Error(`expected success, got ${String(result.left)}`);
  return result.right;
};
const left = <A, E>(result: Either.Either<A, E>): E => {
  if (Either.isRight(result)) throw new Error('expected a failure');
  return result.left;
};

const book = (startsOn: string, endsOn: string, projectId = vacation, confirmPast?: boolean) =>
  bookLeave({
    employeeId: ann,
    projectId,
    startsOn,
    endsOn,
    ...(confirmPast === undefined ? {} : { confirmPast }),
  });

const work = (id: AllocationId) => fakes.effortAllocation(id)?.allocation as WorkAllocation;

/**
 * 18 h of Atlas from Monday 09:00: `a` on Mon and its day part `a2` on Tue (D-22); `a2` is the
 * one leave on Tuesday moves.
 */
const seedWork = async () => {
  const saved = right(
    await run(
      createAllocation({
        employeeId: ann,
        projectId: atlas,
        startsOn: MON,
        startsAtMinute: 9 * H,
        // Two full days of the 09:00–18:00 window.
        estimateMinutes: 18 * H,
        title: null,
        byClock: false,
      }),
    ),
  );
  const a2 = saved.shifted.find((w) => w.before === null);
  if (a2 === undefined) throw new Error('no day part');
  return { a: saved.stored.allocation, a2: a2.allocationId };
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
  vacation = fakes.seedProject({ name: 'Vacation', type: 'leave' }).id;
});

describe('bookLeave (D-07, D-11, AC-20)', () => {
  it('books whole days and reflows the work it lands on, each moved allocation reflowed', async () => {
    const { a, a2 } = await seedWork();
    const saved = right(await run(book(TUE, TUE)));

    expect(saved.stored.allocation).toMatchObject({
      kind: 'leave',
      employeeId: ann,
      projectId: vacation,
      startsOn: TUE,
      endsOn: TUE,
      version: 1,
    });
    expect(saved.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a2, 'reflowed'],
    ]);
    expect(work(a.id)).toMatchObject({ estimateMinutes: 9 * H, pieces: [day(MON)] });
    expect(work(a2)).toMatchObject({ estimateMinutes: 9 * H, pieces: [day(WED)] });
    expect(
      fakes
        .termsHistory()
        .slice(-2)
        .map((h) => h.entry.changeKind),
    ).toEqual(['created', 'reflowed']);
  });

  it('asks to confirm leave on days before today, then books it once confirmed (ADR-0003 «Drop»)', async () => {
    const refused = left(await run(book('2026-10-19', '2026-10-20')));
    expect(refused).toBeInstanceOf(PastChangeNeedsConfirmation);
    expect((refused as PastChangeNeedsConfirmation).affected[0]?.after).toMatchObject({
      kind: 'leave',
      startsOn: '2026-10-19',
    });
    expect(fakes.effortAllocations()).toEqual([]);

    const saved = right(await run(book('2026-10-19', '2026-10-20', vacation, true)));
    expect(saved.stored.allocation).toMatchObject({ startsOn: '2026-10-19' });
  });

  it('asks no confirmation for leave from today on', async () => {
    const saved = right(await run(book('2026-10-28', '2026-10-29')));
    expect(saved.stored.allocation).toMatchObject({ startsOn: '2026-10-28' });
  });

  it('refuses a work project, an end before the start, a closed project and a viewer', async () => {
    expect(left(await run(book(WED, TUE, atlas)))).toEqual(
      new AllocationRulesBroken({
        rules: ['not_a_leave_project', 'end_before_start'],
        lastBookableDate: null,
      }),
    );
    const closed = fakes.seedProject({ type: 'leave', closeDate: '2026-10-01' }).id;
    expect(left(await run(book(TUE, TUE, closed)))).toBeInstanceOf(ProjectClosed);
    expect(left(await run(book(TUE, TUE), fakes.user([VIEW_WHOLE_BOARD])))).toBeInstanceOf(
      PermissionDenied,
    );
    expect(fakes.effortAllocations()).toEqual([]);
  });
});

describe('changing and removing leave (D-11, AC-20)', () => {
  it('moves leave by whole days and reflows the work around its new days', async () => {
    const { a, a2 } = await seedWork();
    const leave = right(await run(book(WED, WED))).stored.allocation;
    expect([...work(a.id).pieces, ...work(a2).pieces]).toEqual([day(MON), day(TUE)]);

    const saved = right(
      await run(changeAllocation(leave.id, { version: 1, startsOn: TUE, endsOn: TUE })),
    );
    expect(saved.stored.allocation).toMatchObject({ startsOn: TUE, endsOn: TUE, version: 2 });
    expect(saved.shifted.map((w) => w.allocationId)).toEqual([a2]);
    expect([...work(a.id).pieces, ...work(a2).pieces]).toEqual([day(MON), day(WED)]);
  });

  it('asks to confirm moving or removing leave that covered days before today', async () => {
    const leave = right(await run(book('2026-10-26', '2026-10-27', vacation, true))).stored
      .allocation;

    expect(
      left(await run(changeAllocation(leave.id, { version: 1, endsOn: '2026-10-26' }))),
    ).toBeInstanceOf(PastChangeNeedsConfirmation);
    const changed = right(
      await run(
        changeAllocation(leave.id, { version: 1, endsOn: '2026-10-26', confirmPast: true }),
      ),
    );
    expect(changed.stored.allocation).toMatchObject({ endsOn: '2026-10-26', version: 2 });

    expect(left(await run(removeAllocation(leave.id, 2)))).toBeInstanceOf(
      PastChangeNeedsConfirmation,
    );
    expect(fakes.effortAllocation(leave.id)).toBeDefined();
    right(await run(removeAllocation(leave.id, 2, true)));
    expect(fakes.effortAllocation(leave.id)).toBeUndefined();
  });

  it('asks no confirmation to move future leave', async () => {
    const leave = right(await run(book(WED, WED))).stored.allocation;
    right(await run(changeAllocation(leave.id, { version: 1, startsOn: TUE, endsOn: TUE })));
  });

  it('refuses a time, an estimate or a title for leave', async () => {
    const leave = right(await run(book(WED, WED))).stored.allocation;
    expect(
      left(await run(changeAllocation(leave.id, { version: 1, estimateMinutes: 4 * H }))),
    ).toEqual(new AllocationRulesBroken({ rules: ['interval_on_leave'], lastBookableDate: null }));
  });

  it('removes leave and lets the work flow back into the freed days', async () => {
    const { a, a2 } = await seedWork();
    const leave = right(await run(book(TUE, TUE))).stored.allocation;
    expect([...work(a.id).pieces, ...work(a2).pieces]).toEqual([day(MON), day(WED)]);

    const removed = right(await run(removeAllocation(leave.id, 1)));
    expect(removed.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a2, 'reflowed'],
    ]);
    expect([...work(a.id).pieces, ...work(a2).pieces]).toEqual([day(MON), day(TUE)]);
    expect(fakes.effortAllocation(leave.id)).toBeUndefined();
  });
});
