import { type Actor, type EmployeeId, PermissionDenied, type ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AllocationId } from '../domain/allocation';
import type { LayoutPiece, WorkAllocation } from '../domain/effort-allocation';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import {
  type AllocationCreateInput,
  changeAllocation,
  createAllocation,
  type RemovalScope,
  removeAllocation,
} from './allocations';
import { PastChangeNeedsConfirmation } from './errors';
import { listSplitParts } from './split-parts';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Removing a split allocation as a whole (schedule-effort-allocations D-21, AC-24; T31), through
// the use cases. Today (fakes) is Wednesday 28 October 2026; the window is 09:00–18:00, a full day
// 9 h.

const FULL_DAY = 9 * 60;
const H = 60;
const PAST_MON = '2026-10-26';
const PAST_TUE = '2026-10-27';
const TODAY = '2026-10-28';
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const NEXT_MON = '2026-11-09';

const day = (date: string): LayoutPiece => ({ date, startsAtMinute: 540, endsAtMinute: 1080 });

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

const left = <A, E>(result: Either.Either<A, E>): E => {
  if (Either.isRight(result)) throw new Error('expected a failure');
  return result.left;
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

/** «All N parts» as the dialog sends it: the parts it listed, at the versions it showed. */
const listedScope = async (id: AllocationId, actor: Actor = planner): Promise<RemovalScope> => ({
  kind: 'split',
  parts: right(await run(listSplitParts(id), actor)).parts.map((p) => ({
    id: p.id,
    version: p.version,
  })),
});

const stored = (id: AllocationId) => fakes.effortAllocation(id)?.allocation as WorkAllocation;
const snapshot = () => ({
  allocations: fakes.effortAllocations(),
  history: fakes.termsHistory(),
});

/** The part a create split off (`created` via split). */
const newPart = (saved: {
  shifted: ReadonlyArray<{ before: unknown; allocationId: AllocationId }>;
}) => {
  const part = saved.shifted.find((w) => w.before === null);
  if (part === undefined) throw new Error('the create split nothing');
  return part.allocationId;
};

/** The work of `employeeId` titled `title` that starts on `date`. */
const partOn = (employeeId: EmployeeId, date: string, title: string | null = 'Feature') => {
  const found = fakes
    .effortAllocations()
    .map((s) => s.allocation)
    .find(
      (a) =>
        a.kind === 'work' &&
        a.employeeId === employeeId &&
        a.title === title &&
        a.startsOn === date,
    );
  if (found === undefined) throw new Error(`no ${title} on ${date}`);
  return found.id;
};

/**
 * AC-24's chain: A (4 days, «Feature») is cut into one part per day (D-22); X on Tue and Y on Thu
 * push the later parts on: A1 Mon → X Tue → A2 Wed → Y Thu → A3 Fri → A4 next Mon.
 */
const splitTwice = async (employeeId: EmployeeId = ann) => {
  const a = right(
    await run(create({ employeeId, estimateMinutes: 4 * FULL_DAY, title: 'Feature' })),
  );
  const x = right(await run(create({ employeeId, projectId: beacon, startsOn: TUE })));
  const y = right(await run(create({ employeeId, projectId: beacon, startsOn: THU })));
  return {
    a1: a.stored.allocation.id,
    x: x.stored.allocation.id,
    a2: partOn(employeeId, WED),
    y: y.stored.allocation.id,
    a3: partOn(employeeId, FRI),
    a4: partOn(employeeId, NEXT_MON),
  };
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
  beacon = fakes.seedProject({ name: 'Beacon' }).id;
});

describe('remove all parts of a split (D-21, AC-24)', () => {
  it('lists every part, the asked one included, in time order with its version', async () => {
    const { a1, a2, a3, a4 } = await splitTwice();
    const listed = right(await run(listSplitParts(a2)));
    expect(listed.allocationId).toBe(a2);
    expect(listed.parts.map((p) => [p.id, p.version, p.startsOn])).toEqual([
      [a1, stored(a1).version, MON],
      [a2, stored(a2).version, WED],
      [a3, stored(a3).version, FRI],
      [a4, stored(a4).version, NEXT_MON],
    ]);
    expect(listed.parts.reduce((sum, p) => sum + p.estimateMinutes, 0)).toBe(4 * FULL_DAY);
  });

  it('removes A1–A4 in one save; X and Y stay on their days; history `removed` per part', async () => {
    const { a1, x, a2, y, a3, a4 } = await splitTwice();
    const historyBefore = fakes.termsHistory().length;
    const locksBefore = fakes.locks().length;

    const removed = right(
      await run(removeAllocation(a2, stored(a2).version, undefined, await listedScope(a2))),
    );

    expect(removed.allocationId).toBe(a2);
    // The other parts; a manual pull never crosses a day (D-22), so X and Y stay put.
    expect(removed.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [a1, 'removed'],
      [a3, 'removed'],
      [a4, 'removed'],
    ]);
    for (const id of [a1, a2, a3, a4]) expect(fakes.effortAllocation(id)).toBeUndefined();
    expect(stored(x)).toMatchObject({ startsOn: TUE, pieces: [day(TUE)] });
    expect(stored(y)).toMatchObject({ startsOn: THU, pieces: [day(THU)] });

    // One save: one lock, one entry per write.
    expect(fakes.locks().slice(locksBefore)).toEqual([ann]);
    const entries = fakes.termsHistory().slice(historyBefore);
    expect(entries.map((h) => [h.allocationId, h.entry.changeKind])).toEqual([
      [a2, 'removed'],
      [a1, 'removed'],
      [a3, 'removed'],
      [a4, 'removed'],
    ]);
    for (const h of entries.filter((h) => h.entry.changeKind === 'removed')) {
      expect(h.entry).toMatchObject({ after: null, joinedInto: null });
    }
  });

  it('«Only this part» (the default scope) removes A2 alone, as before', async () => {
    const { a1, x, a2, y, a3, a4 } = await splitTwice();
    const removed = right(await run(removeAllocation(a2, stored(a2).version)));
    // Nothing follows across a day (D-22): Wednesday is left free.
    expect(removed.shifted).toEqual([]);
    expect(fakes.effortAllocation(a2)).toBeUndefined();
    for (const id of [a1, x, y, a3, a4]) expect(fakes.effortAllocation(id)).toBeDefined();
    expect(stored(a1)).toMatchObject({ startsOn: MON, pieces: [day(MON)] });
    expect(stored(x)).toMatchObject({ startsOn: TUE });
    expect(stored(y)).toMatchObject({ startsOn: THU });
  });

  it('a never-split allocation lists only itself; scope `split` removes it alone', async () => {
    const a = right(await run(create())).stored.allocation;
    const b = right(await run(create({ projectId: beacon, startsOn: TUE }))).stored.allocation;
    // Same project and title as `a`, never one allocation with it.
    const twin = right(await run(create({ startsOn: WED }))).stored.allocation;
    expect(right(await run(listSplitParts(a.id))).parts.map((p) => p.id)).toEqual([a.id]);

    const removed = right(await run(removeAllocation(a.id, 1, undefined, await listedScope(a.id))));
    // Removed alone; the work on later days stays put (D-22: a manual pull never crosses a day).
    expect(removed.shifted).toEqual([]);
    expect(fakes.effortAllocation(a.id)).toBeUndefined();
    expect(stored(b.id)).toMatchObject({ startsOn: TUE });
    expect(stored(twin.id)).toMatchObject({ startsOn: WED });
  });

  it('a part whose other parts are gone lists only itself', async () => {
    const { a1, a2, a3, a4 } = await splitTwice();
    right(await run(removeAllocation(a1, stored(a1).version)));
    right(await run(removeAllocation(a3, stored(a3).version)));
    right(await run(removeAllocation(a4, stored(a4).version)));
    expect(right(await run(listSplitParts(a2))).parts.map((p) => p.id)).toEqual([a2]);
  });

  it('leave lists no parts', async () => {
    const sick = fakes.seedProject({ type: 'leave' }).id;
    const userId = (planner as Extract<Actor, { _tag: 'User' }>).id;
    const leave = fakes.seedLeaveAllocation(
      { employeeId: ann, projectId: sick, startsOn: THU, endsOn: THU },
      userId,
    ).allocation;
    expect(right(await run(listSplitParts(leave.id))).parts).toEqual([]);
  });

  it('a stale version of the asked part is refused; nothing removed', async () => {
    const { a2 } = await splitTwice();
    const before = snapshot();
    expect(
      left(
        await run(removeAllocation(a2, stored(a2).version + 5, undefined, await listedScope(a2))),
      ),
    ).toMatchObject({ _tag: 'AllocationChangedMeanwhile' });
    expect(snapshot()).toEqual(before);
  });
});

describe('the parts the dialog listed, with their versions (D-21, ruling 2026-12-09)', () => {
  /** Refused as a stale single removal is (AC-07b): A2's current values, nothing removed. */
  const refused = async (a2: AllocationId, scope: RemovalScope) => {
    const before = snapshot();
    const conflict = left(await run(removeAllocation(a2, stored(a2).version, undefined, scope)));
    expect(conflict).toMatchObject({
      _tag: 'AllocationChangedMeanwhile',
      expectedVersion: stored(a2).version,
      current: { allocation: { id: a2, version: stored(a2).version } },
    });
    expect(snapshot()).toEqual(before);
  };

  it('a part split again since the list (one part more) is refused; nothing removed', async () => {
    const { a2, a3 } = await splitTwice();
    const scope = await listedScope(a2);
    // A3 (Fri) is split again at noon: a new part joins the split.
    expect(stored(a3).pieces.map((p) => p.date)).toEqual([FRI]);
    newPart(
      right(
        await run(
          create({ projectId: beacon, startsOn: FRI, startsAtMinute: 12 * H, estimateMinutes: H }),
        ),
      ),
    );
    await refused(a2, scope);
  });

  it('a part more in the set than the list, all listed versions current, is refused', async () => {
    const { a1, a2, a3 } = await splitTwice();
    const listedTwo: RemovalScope = {
      kind: 'split',
      parts: [a1, a2].map((id) => ({ id, version: stored(id).version })),
    };
    expect(fakes.effortAllocation(a3)).toBeDefined();
    await refused(a2, listedTwo);
  });

  it('a part listed that is no longer in the split is refused', async () => {
    const { a1, a2, a3, a4 } = await splitTwice();
    const scope = await listedScope(a2);
    right(await run(removeAllocation(a3, stored(a3).version)));
    expect(scope.kind === 'split' && scope.parts.map((p) => p.id)).toEqual([a1, a2, a3, a4]);
    await refused(a2, scope);
  });

  it('another part at a version other than listed is refused; nothing removed', async () => {
    const { a1, a2 } = await splitTwice();
    const scope = await listedScope(a2);
    right(await run(changeAllocation(a1, { version: stored(a1).version, title: 'Renamed' })));
    await refused(a2, scope);
  });

  it('the same id listed twice never matches', async () => {
    const { a1, a2 } = await splitTwice();
    const twice: RemovalScope = {
      kind: 'split',
      parts: [a1, a2, a2].map((id) => ({ id, version: stored(id).version })),
    };
    await refused(a2, twice);
  });

  it('exactly the listed parts at their versions, in any order, are removed', async () => {
    const { a1, a2, a3, a4 } = await splitTwice();
    const scope = await listedScope(a2);
    const reversed: RemovalScope =
      scope.kind === 'split' ? { kind: 'split', parts: [...scope.parts].reverse() } : scope;
    right(await run(removeAllocation(a2, stored(a2).version, undefined, reversed)));
    for (const id of [a1, a2, a3, a4]) expect(fakes.effortAllocation(id)).toBeUndefined();
  });

  it('after a refusal, the re-read list removes every current part', async () => {
    const { a1, a2, a3, a4 } = await splitTwice();
    const stale = await listedScope(a2);
    right(await run(changeAllocation(a1, { version: stored(a1).version, title: 'Renamed' })));
    await refused(a2, stale);
    right(await run(removeAllocation(a2, stored(a2).version, undefined, await listedScope(a2))));
    for (const id of [a1, a2, a3, a4]) expect(fakes.effortAllocation(id)).toBeUndefined();
  });
});

describe('remove all parts with a part before today (D-09, AC-06)', () => {
  /**
   * A from last Monday for 3 days, one part per day (D-22), pushed on by X last Tuesday:
   * A1 Mon (past) → X Tue (past) → A2 Wed (today) → A3 Thu.
   */
  const pastSplit = async () => {
    const a = right(
      await run(create({ startsOn: PAST_MON, estimateMinutes: 3 * FULL_DAY, confirmPast: true })),
    );
    const x = right(
      await run(create({ projectId: beacon, startsOn: PAST_TUE, confirmPast: true })),
    );
    return {
      a1: a.stored.allocation.id,
      x: x.stored.allocation.id,
      a2: partOn(ann, TODAY, null),
      a3: partOn(ann, '2026-10-29', null),
    };
  };

  it('asks to confirm, listing every part and everything that moves; cancel changes nothing', async () => {
    const { a1, x, a2, a3 } = await pastSplit();
    expect(stored(a2).startsOn).toBe(TODAY);
    const before = snapshot();

    const asked = left(
      await run(removeAllocation(a2, stored(a2).version, undefined, await listedScope(a2))),
    );
    expect(asked).toBeInstanceOf(PastChangeNeedsConfirmation);
    const affected = (asked as PastChangeNeedsConfirmation).affected;
    expect(affected.map((w) => [w.allocationId, w.history.changeKind, w.touchesPast])).toEqual([
      [a2, 'removed', false],
      [a1, 'removed', true],
      [a3, 'removed', false],
    ]);
    // Not re-sent with the confirmation: nothing changed.
    expect(snapshot()).toEqual(before);

    right(await run(removeAllocation(a2, stored(a2).version, true, await listedScope(a2))));
    for (const id of [a1, a2, a3]) expect(fakes.effortAllocation(id)).toBeUndefined();
    // X stays on its day (D-22: a manual pull never crosses a day).
    expect(stored(x)).toMatchObject({ startsOn: PAST_TUE, pieces: [day(PAST_TUE)] });
  });
});

describe('an owner removing their own split work (own-schedule-editing T05; AC-22)', () => {
  let bob: EmployeeId;
  let owner: Actor;

  beforeEach(() => {
    owner = fakes.user([]);
    const userId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    bob = fakes.seedResource({ fullName: 'Bob', userId }).employeeId;
  });

  it('lists and removes every part of their own split', async () => {
    const { a1, a2, a3, a4 } = await splitTwice(bob);
    expect(right(await run(listSplitParts(a1), owner)).parts.map((p) => p.id)).toEqual([
      a1,
      a2,
      a3,
      a4,
    ]);
    const removed = right(
      await run(
        removeAllocation(a1, stored(a1).version, undefined, await listedScope(a1, owner)),
        owner,
      ),
    );
    expect(removed.shifted.map((w) => w.allocationId)).toEqual([a2, a3, a4]);
    for (const id of [a1, a2, a3, a4]) expect(fakes.effortAllocation(id)).toBeUndefined();
    expect(fakes.termsHistory().at(-4)?.changedBy).toBe(
      (owner as Extract<Actor, { _tag: 'User' }>).id,
    );
  });

  it('refuses someone else’s split, with the answer of a missing one', async () => {
    const { a2 } = await splitTwice(ann);
    const denied = new PermissionDenied({ permission: EDIT_ALLOCATIONS });
    expect(left(await run(listSplitParts(a2), owner))).toEqual(denied);
    expect(
      left(await run(removeAllocation(a2, 9, undefined, { kind: 'split', parts: [] }), owner)),
    ).toEqual(denied);
  });
});

describe('a part after an employment end the owner may not see (resource-scheduling AC-22)', () => {
  let bob: EmployeeId;
  let owner: Actor;

  beforeEach(() => {
    owner = fakes.user([]);
    const userId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    // Bob's employment ends on Tuesday.
    bob = fakes.seedResource({ fullName: 'Bob', userId, employmentEnd: TUE }).employeeId;
  });

  /**
   * A (Mon–Wed) one part per day (D-22), pushed on by X on Tue: A1 Mon → X Tue → A2 Wed → A3 Thu,
   * A2 and A3 wholly after the end.
   */
  const seed = async () => {
    const a = right(await run(create({ employeeId: bob, estimateMinutes: 3 * FULL_DAY })));
    const x = right(await run(create({ employeeId: bob, projectId: beacon, startsOn: TUE })));
    return {
      a1: a.stored.allocation.id,
      x: x.stored.allocation.id,
      a2: partOn(bob, WED, null),
      a3: partOn(bob, THU, null),
    };
  };

  it('is never listed to the owner, and stays when they remove «all parts»; a planner sees it', async () => {
    const { a1, x, a2, a3 } = await seed();
    expect(stored(a2).startsOn).toBe(WED);
    expect(right(await run(listSplitParts(a1), owner)).parts.map((p) => p.id)).toEqual([a1]);
    expect(right(await run(listSplitParts(a1))).parts.map((p) => p.id)).toEqual([a1, a2, a3]);

    const removed = right(
      await run(
        removeAllocation(a1, stored(a1).version, undefined, await listedScope(a1, owner)),
        owner,
      ),
    );
    // A2 and A3 are not removed, and nothing is pulled across a day (D-22): X, A2 and A3 stay.
    expect(removed.shifted).toEqual([]);
    expect(stored(x)).toMatchObject({ startsOn: TUE });
    expect(stored(a3)).toMatchObject({ startsOn: THU });
    expect(fakes.effortAllocation(a1)).toBeUndefined();
    expect(stored(a2)).toMatchObject({ startsOn: WED });
  });

  it('asking for the hidden part itself answers as a missing one', async () => {
    const { a2 } = await seed();
    expect(left(await run(listSplitParts(a2), owner))).toEqual(
      new PermissionDenied({ permission: EDIT_ALLOCATIONS }),
    );
  });
});
