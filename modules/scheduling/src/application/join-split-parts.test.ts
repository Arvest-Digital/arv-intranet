import type { Actor, EmployeeId, ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AllocationId } from '../domain/allocation';
import type { LayoutPiece, WorkAllocation } from '../domain/effort-allocation';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { type AllocationCreateInput, changeAllocation, createAllocation } from './allocations';
import { getGestureOutcomes } from './gesture-outcomes';
import { getAllocationHistory } from './history';
import { previewLayout } from './layout-preview';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Joining split parts back through the use cases (schedule-effort-allocations D-20, AC-23; T30):
// the save's history entries, its answer, and the gesture and form previews that predict it.
// Today (fakes) is Wednesday 28 October 2026; the window is 09:00–18:00, a full day 9 h.

const FULL_DAY = 9 * 60;
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const H = 60;

const day = (date: string, from = 540, to = 1080): LayoutPiece => ({
  date,
  startsAtMinute: from,
  endsAtMinute: to,
});

let fakes: SchedulingFakes;
let planner: Actor;
let ann: EmployeeId;
let atlas: ProjectId;
let beacon: ProjectId;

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

const create = (input: Partial<AllocationCreateInput> = {}) =>
  createAllocation({
    employeeId: ann,
    projectId: atlas,
    startsOn: MON,
    startsAtMinute: 9 * H,
    estimateMinutes: FULL_DAY,
    title: null,
    byClock: false,
    ...input,
  });

const stored = (id: AllocationId) => fakes.effortAllocation(id)?.allocation as WorkAllocation;

/** A (Mon–Wed, «Feature») split by X on Tue: A1 Mon → X Tue → A2 Wed–Thu. */
const split = async () => {
  const a = right(await run(create({ estimateMinutes: 3 * FULL_DAY, title: 'Feature' })));
  const x = right(await run(create({ projectId: beacon, startsOn: TUE })));
  const a2 = x.shifted.find((w) => w.before === null);
  if (a2 === undefined) throw new Error('the create did not split A');
  expect(a2.after).toMatchObject({ splitRoot: a.stored.allocation.id });
  return {
    a1: a.stored.allocation.id,
    x: x.stored.allocation as WorkAllocation,
    a2: a2.allocationId,
  };
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
  beacon = fakes.seedProject({ name: 'Beacon' }).id;
});

describe('join split parts in the saves (D-20, AC-23)', () => {
  it('moving X out of A1 → X → A2 joins A1 and A2 on the same save, under the person’s lock', async () => {
    const { a1, x, a2 } = await split();
    const saved = right(
      await run(
        changeAllocation(x.id, { version: x.version, startsOn: FRI, startsAtMinute: 9 * H }),
      ),
    );
    expect(saved.stored.allocation).toMatchObject({ id: x.id, startsOn: FRI });
    expect(saved.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a1, 'joined'],
      [a2, 'removed'],
    ]);
    expect(stored(a1)).toMatchObject({
      projectId: atlas,
      title: 'Feature',
      startsOn: MON,
      startsAtMinute: 9 * H,
      estimateMinutes: 3 * FULL_DAY,
      pieces: [day(MON), day(TUE), day(WED)],
    });
    expect(fakes.effortAllocation(a2 as AllocationId)).toBeUndefined();
    // Every save of the person ran under their lock.
    expect(fakes.locks().every((id) => id === ann)).toBe(true);

    const history = fakes.termsHistory();
    expect(history.filter((h) => h.allocationId === a1).at(-1)?.entry).toMatchObject({
      changeKind: 'joined',
      before: { estimateMinutes: FULL_DAY },
      after: { estimateMinutes: 3 * FULL_DAY },
      joinedInto: null,
    });
    expect(history.filter((h) => h.allocationId === a2).at(-1)?.entry).toMatchObject({
      changeKind: 'removed',
      after: null,
      joinedInto: a1,
    });
  });

  it('the history reads `joined` on the kept part and `removed` via join on the later part', async () => {
    const { a1, x, a2 } = await split();
    right(
      await run(
        changeAllocation(x.id, { version: x.version, startsOn: FRI, startsAtMinute: 9 * H }),
      ),
    );
    const kept = right(await run(getAllocationHistory(a1)));
    expect(kept.at(-1)).toMatchObject({
      changeKind: 'joined',
      joinedInto: null,
      beforeSpan: { estimateMinutes: FULL_DAY },
      afterSpan: { estimateMinutes: 3 * FULL_DAY, title: 'Feature' },
    });
    const gone = right(await run(getAllocationHistory(a2 as AllocationId)));
    expect(gone.map((e) => e.changeKind)).toEqual(['created', 'removed']);
    expect(gone[0]?.splitOf).toBe(a1);
    expect(gone.at(-1)).toMatchObject({ joinedInto: a1, afterSpan: null });
  });

  it('a later part moved by hand next to its sibling joins it: the save answers the kept part', async () => {
    const { a1, x, a2 } = await split();
    const later = stored(a2 as AllocationId);
    // A2 dropped at X's start, Tue 09:00: it goes in before X, right behind A1.
    const saved = right(
      await run(
        changeAllocation(later.id, {
          version: later.version,
          startsOn: TUE,
          startsAtMinute: 9 * H,
        }),
      ),
    );
    expect(saved.stored.allocation).toMatchObject({
      id: a1,
      estimateMinutes: 3 * FULL_DAY,
      pieces: [day(MON), day(TUE), day(WED)],
    });
    expect(saved.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a2, 'removed'],
      [x.id, 'shifted'],
    ]);
    expect(stored(x.id)).toMatchObject({ startsOn: THU });
  });
});

describe('previews show the join (D-20, AC-23)', () => {
  it('the gesture table: dropping X on Friday grows A1 (`joined`) and removes A2', async () => {
    const { a1, x, a2 } = await split();
    const table = right(
      await run(getGestureOutcomes(x.id, { kind: 'move', scale: 'week', from: MON, weeks: 1 })),
    );
    const friday = table.positions.find((p) => p.start.date === FRI);
    expect(friday?.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a1, 'joined'],
      [a2, 'removed'],
    ]);
    const grown = friday?.shifted[0]?.after as WorkAllocation;
    expect(grown).toMatchObject({
      estimateMinutes: 3 * FULL_DAY,
      pieces: [day(MON), day(TUE), day(WED)],
    });
    expect(friday?.shifted[1]?.history.joinedInto).toBe(a1);
    // Nothing was saved.
    expect(stored(a2 as AllocationId)).toBeDefined();
  });

  it('the gesture table: dropping the later part next to its sibling grows the sibling', async () => {
    const { a1, x, a2 } = await split();
    const later = stored(a2 as AllocationId);
    const table = right(
      await run(getGestureOutcomes(later.id, { kind: 'move', scale: 'week', from: MON, weeks: 1 })),
    );
    const tuesday = table.positions.find((p) => p.start.date === TUE);
    // The step keeps the aimed start and estimate (the drop sends them); the part itself goes.
    expect(tuesday).toMatchObject({
      start: { date: TUE, minute: 9 * H },
      estimateMinutes: later.estimateMinutes,
    });
    expect(tuesday?.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a1, 'joined'],
      [x.id, 'shifted'],
    ]);
    expect(tuesday?.shifted[0]?.after).toMatchObject({
      estimateMinutes: 3 * FULL_DAY,
      pieces: [day(MON), day(TUE), day(WED)],
    });
  });

  it('the form preview: moving X to Friday lists the join', async () => {
    const { a1, x, a2 } = await split();
    const preview = right(
      await run(
        previewLayout({
          allocationId: x.id,
          startsOn: FRI,
          startsAtMinute: 9 * H,
          estimateMinutes: FULL_DAY,
        }),
      ),
    );
    expect(preview.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a1, 'joined'],
      [a2, 'removed'],
    ]);
  });

  it('the form preview: moving the later part next to its sibling previews the kept part', async () => {
    const { x, a2 } = await split();
    const preview = right(
      await run(
        previewLayout({
          allocationId: a2 as AllocationId,
          startsOn: TUE,
          startsAtMinute: 9 * H,
          estimateMinutes: 2 * FULL_DAY,
        }),
      ),
    );
    expect(preview).toMatchObject({
      start: { date: MON, minute: 9 * H },
      end: { date: WED, minute: 18 * H },
      estimateMinutes: 3 * FULL_DAY,
    });
    expect(preview.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a2, 'removed'],
      [x.id, 'shifted'],
    ]);
  });
});
