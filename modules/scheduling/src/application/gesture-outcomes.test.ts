import { type Actor, PermissionDenied } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import { AllocationId, Segment } from '../domain/allocation';
import { AllocationNotFound, DayWindowOutOfRange } from '../domain/errors';
import { TICKS_PER_HOUR } from '../domain/ticks';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { type GestureOutcomeTable, getGestureOutcomes } from './gesture-outcomes';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026. The window is the two weeks from Monday 2 November.
const FROM = '2026-11-02';
const hours = (n: number) => n * TICKS_PER_HOUR;
const perDay = (startsOn: string, endsOn: string, n: number, from = 540) =>
  new Segment({ startsOn, endsOn, startsAtMinute: from, endsAtMinute: from + n * 60 });

let fakes: SchedulingFakes;
let editor: Actor;

const run = <A, E, R>(effect: Effect.Effect<A, E, R>, actor: Actor = editor) =>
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
const at = (table: GestureOutcomeTable, steps: number) => {
  const found = table.positions.find((p) => p.steps === steps);
  if (found === undefined) throw new Error(`no position at ${steps} steps`);
  return found;
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  editor = fakes.user([EDIT_ALLOCATIONS]);
});

const seedMonToWed = () => {
  const resource = fakes.seedResource();
  const project = fakes.seedProject();
  const planner = fakes.user([EDIT_ALLOCATIONS]);
  const { allocation } = fakes.seedAllocation(
    resource.employeeId,
    project.id,
    [perDay('2026-11-02', '2026-11-04', 4)],
    planner._tag === 'User' ? planner.id : (undefined as never),
  );
  return { resource, project, allocation, plannerId: planner };
};

describe('getGestureOutcomes', () => {
  it('needs edit-allocations: a board viewer is refused (AC-18)', async () => {
    const { allocation } = seedMonToWed();
    const error = left(
      await run(
        getGestureOutcomes(allocation.id, { kind: 'move', from: FROM }),
        fakes.user([VIEW_WHOLE_BOARD]),
      ),
    );
    expect(error).toBeInstanceOf(PermissionDenied);
    expect((error as PermissionDenied).permission).toBe(EDIT_ALLOCATIONS);
  });

  it('answers AllocationNotFound for an unknown allocation', async () => {
    const id = AllocationId.make('018f0000-0000-7000-8000-0000000000ff');
    const error = left(await run(getGestureOutcomes(id, { kind: 'move', from: FROM })));
    expect(error).toBeInstanceOf(AllocationNotFound);
  });

  it('refuses a window of more than four weeks (AC-03)', async () => {
    const { allocation } = seedMonToWed();
    const error = left(
      await run(getGestureOutcomes(allocation.id, { kind: 'move', from: FROM, weeks: 5 })),
    );
    expect(error).toBeInstanceOf(DayWindowOutOfRange);
  });

  it('steps by working days over a holiday, with the version to send back (AC-13)', async () => {
    const { allocation } = seedMonToWed();
    fakes.seedHoliday('2026-11-06');
    const table = right(await run(getGestureOutcomes(allocation.id, { kind: 'move', from: FROM })));
    expect(table).toMatchObject({
      allocationId: allocation.id,
      version: 1,
      kind: 'move',
      from: FROM,
      to: '2026-11-15',
    });
    expect(at(table, 2)).toMatchObject({
      startsOn: '2026-11-04',
      endsOn: '2026-11-09',
      refusal: null,
      impact: { overbookedDays: [], overbookedWeeks: [], workOnLeaveDays: [], timeOverlaps: [] },
    });
    expect(at(table, 2).weeks.map((w) => [w.weekStart, w.change])).toEqual([
      ['2026-11-02', hours(8)],
      ['2026-11-09', hours(4)],
    ]);
  });

  it('carries the drop’s refusal for a position before today (AC-14)', async () => {
    const { allocation } = seedMonToWed();
    const table = right(
      await run(getGestureOutcomes(allocation.id, { kind: 'start-edge', from: '2026-10-26' })),
    );
    const tuesday = table.positions.find((p) => p.startsOn === '2026-10-27');
    expect(tuesday).toMatchObject({
      weeks: [],
      impact: null,
      refusal: { _tag: 'AllocationRulesBroken', rules: ['starts_before_today'] },
    });
    expect(table.positions.find((p) => p.startsOn === '2026-10-28')?.refusal).toBeNull();
  });

  it('names what a position makes worse, with the other allocation’s project (AC-15)', async () => {
    const { resource, project, allocation } = seedMonToWed();
    const other = fakes.seedProject();
    const planner = fakes.user([EDIT_ALLOCATIONS]);
    const { allocation: friday } = fakes.seedAllocation(
      resource.employeeId,
      other.id,
      [perDay('2026-11-06', '2026-11-06', 8)],
      planner._tag === 'User' ? planner.id : (undefined as never),
    );
    const table = right(await run(getGestureOutcomes(allocation.id, { kind: 'move', from: FROM })));
    // Two steps later: Wed–Fri, onto Friday's full day.
    const impact = at(table, 2).impact;
    expect(impact?.overbookedDays).toEqual([
      { date: '2026-11-06', capacity: hours(8), allocated: hours(12), over: hours(4) },
    ]);
    expect(impact?.timeOverlaps).toEqual([
      {
        date: '2026-11-06',
        startMinute: 540,
        endMinute: 780,
        allocations: [
          { allocationId: friday.id, projectId: other.id },
          { allocationId: allocation.id, projectId: project.id },
        ],
      },
    ]);
  });
});
