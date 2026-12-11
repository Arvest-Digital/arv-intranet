import { type Actor, type EmployeeId, PermissionDenied, type ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { AllocationId } from '../domain/allocation';
import type { WorkAllocation } from '../domain/effort-allocation';
import { AllocationNotFound, BoardWindowOutOfRange, DayWindowOutOfRange } from '../domain/errors';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { changeAllocation, createAllocation } from './allocations';
import { type GestureOutcomesQuery, getGestureOutcomes } from './gesture-outcomes';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026. Ann works 09:00–17:00 Monday to Friday.
const MON = '2026-11-02';
const TUE = '2026-11-03';
const THU = '2026-11-05';
const H = 60;

let fakes: SchedulingFakes;
let planner: Actor;
let ann: EmployeeId;
let atlas: ProjectId;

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

const work = async (startsOn: string, estimateMinutes = 8 * H) =>
  right(
    await run(
      createAllocation({
        employeeId: ann,
        projectId: atlas,
        startsOn,
        startsAtMinute: 9 * H,
        estimateMinutes,
        title: null,
        byClock: false,
      }),
    ),
  ).stored.allocation as WorkAllocation;

const table = (id: AllocationId, query: Partial<GestureOutcomesQuery> = {}) =>
  getGestureOutcomes(id, { kind: 'move', scale: 'week', from: MON, weeks: 1, ...query });

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
});

describe('getGestureOutcomes', () => {
  it('needs edit-allocations and reads nothing without it', async () => {
    const a = await work(MON);
    const error = left(await run(table(a.id), fakes.user([VIEW_WHOLE_BOARD])));
    expect(error).toBeInstanceOf(PermissionDenied);
  });

  it('answers AllocationNotFound for an unknown allocation', async () => {
    const id = AllocationId.make('018f0000-0000-7000-8000-0000000000ff');
    expect(left(await run(table(id)))).toBeInstanceOf(AllocationNotFound);
  });

  it('checks the window of each scale', async () => {
    const a = await work(MON);
    expect(left(await run(table(a.id, { weeks: 13 })))).toBeInstanceOf(BoardWindowOutOfRange);
    expect(left(await run(table(a.id, { scale: 'day', weeks: 5 })))).toBeInstanceOf(
      DayWindowOutOfRange,
    );
    expect(left(await run(table(a.id, { scale: 'quarter', weeks: 2 })))).toBeInstanceOf(
      DayWindowOutOfRange,
    );
    const quarter = right(await run(table(a.id, { scale: 'quarter', from: MON, weeks: 1 })));
    expect(quarter).toMatchObject({ scale: 'quarter', from: MON, to: MON });
  });

  it('serves the table for the queue as stored, and the save does what the step said', async () => {
    const a = await work(MON);
    const b = await work(TUE);
    const c = await work(THU);
    const result = right(await run(table(a.id)));
    expect(result).toMatchObject({ allocationId: a.id, version: 1, kind: 'move', scale: 'week' });
    const step = result.positions.find((p) => p.steps === 1);
    expect(step?.start).toEqual({ date: TUE, minute: 9 * H });
    // B is pushed past its day and cut (D-22): its Wednesday part is new.
    expect(step?.shifted.map((w) => (w.before === null ? 'new part' : w.allocationId))).toEqual([
      b.id,
      'new part',
    ]);

    const saved = right(
      await run(
        changeAllocation(a.id, {
          version: 1,
          startsOn: TUE,
          startsAtMinute: 9 * H,
        }),
      ),
    );
    // The same writes; a new part's id is drawn afresh by each run.
    const comparable = (ws: ReadonlyArray<(typeof saved.shifted)[number]> | undefined) =>
      (ws ?? []).map((w) =>
        w.before === null
          ? ['new part', w.after?.kind === 'work' ? w.after.pieces : null]
          : [w.allocationId, w.after],
      );
    expect(comparable(saved.shifted)).toEqual(comparable(step?.shifted));
    // Nothing else moved: C is after the gap.
    expect(fakes.effortAllocation(c.id)?.allocation.version).toBe(1);
  });

  it('serves leave by whole working days with the reflow of the work (D-11, AC-20)', async () => {
    const leaveProject = fakes.seedProject({ type: 'leave', name: 'Leave' });
    const a = await work(TUE);
    const plannerId = planner._tag === 'User' ? planner.id : (undefined as never);
    const leave = fakes.seedLeaveAllocation(
      { employeeId: ann, projectId: leaveProject.id, startsOn: MON, endsOn: MON },
      plannerId,
    ).allocation;
    const result = right(await run(table(leave.id)));
    const tue = result.positions.find((p) => p.steps === 1);
    expect(tue).toMatchObject({
      start: { date: TUE, minute: 0 },
      end: { date: TUE, minute: 1440 },
      estimateMinutes: null,
      refusal: null,
    });
    // Leave on Tuesday pushes A to the next working day.
    expect(tue?.shifted.map((w) => [w.allocationId, w.after?.startsOn])).toEqual([
      [a.id, '2026-11-04'],
    ]);
  });

  it('serves leave on the one-day timeline a week each way, by working days (open question 5)', async () => {
    const leaveProject = fakes.seedProject({ type: 'leave', name: 'Leave' });
    const plannerId = planner._tag === 'User' ? planner.id : (undefined as never);
    const leave = fakes.seedLeaveAllocation(
      { employeeId: ann, projectId: leaveProject.id, startsOn: MON, endsOn: MON },
      plannerId,
    ).allocation;
    const result = right(await run(table(leave.id, { scale: 'quarter', from: MON, weeks: 1 })));
    expect(result).toMatchObject({ from: '2026-10-26', to: '2026-11-09' });
    // One step back is the Friday before (the weekend is skipped), one step on is Tuesday.
    expect(result.positions.find((p) => p.steps === -1)?.start.date).toBe('2026-10-30');
    expect(result.positions.find((p) => p.steps === 1)?.start.date).toBe(TUE);
    expect(Math.max(...result.positions.map((p) => p.steps))).toBe(5);

    // Work keeps the one-day window.
    const a = await work(MON);
    const workTable = right(await run(table(a.id, { scale: 'quarter', from: MON, weeks: 1 })));
    expect(workTable).toMatchObject({ from: MON, to: MON });
  });
});

describe('getGestureOutcomes for an owner (own-schedule-editing AC-01, AC-07, AC-08)', () => {
  let owner: Actor;
  let bob: EmployeeId;
  const denied = new PermissionDenied({ permission: EDIT_ALLOCATIONS });

  beforeEach(() => {
    owner = fakes.user([]);
    const userId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    bob = fakes.seedResource({ fullName: 'Bob', userId }).employeeId;
  });

  it('serves the table of their own work, as a planner gets it', async () => {
    const own = right(
      await run(
        createAllocation({
          employeeId: bob,
          projectId: atlas,
          startsOn: MON,
          startsAtMinute: 9 * H,
          estimateMinutes: 8 * H,
          title: null,
          byClock: false,
        }),
      ),
    ).stored.allocation;
    expect(right(await run(table(own.id), owner))).toEqual(right(await run(table(own.id))));
  });

  it('refuses foreign, missing and own leave alike', async () => {
    const foreign = await work(MON);
    const sick = fakes.seedProject({ type: 'leave' }).id;
    const leave = fakes.seedLeaveAllocation(
      { employeeId: bob, projectId: sick, startsOn: TUE, endsOn: THU },
      (owner as Extract<Actor, { _tag: 'User' }>).id,
    ).allocation;
    const missing = AllocationId.make('018f0000-0000-7000-8000-0000000000ff');
    for (const id of [foreign.id, leave.id, missing]) {
      expect(left(await run(table(id), owner))).toEqual(denied);
    }
  });
});
