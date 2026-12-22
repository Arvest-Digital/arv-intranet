import { type Actor, type EmployeeId, PermissionDenied, type ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { WorkAllocation } from '../domain/effort-allocation';
import { AllocationNotFound, AllocationTermsRulesBroken } from '../domain/errors';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import { changeAllocation, createAllocation } from './allocations';
import { type LayoutPreviewInput, previewLayout } from './layout-preview';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026. Ann works 09:00–17:00 Monday to Friday.
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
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

const work = async (startsOn: string, estimateMinutes: number, startsAtMinute = 9 * H) =>
  right(
    await run(
      createAllocation({
        employeeId: ann,
        projectId: atlas,
        startsOn,
        startsAtMinute,
        estimateMinutes,
        title: null,
        byClock: false,
      }),
    ),
  ).stored.allocation as WorkAllocation;

type PreviewInput = {
  employeeId?: EmployeeId;
  startsOn?: string;
  startsAtMinute?: number;
  estimateMinutes?: number;
  allocationId?: string;
};
const preview = ({ allocationId, employeeId = ann, ...terms }: PreviewInput = {}) => {
  const base = { startsOn: MON, startsAtMinute: 10 * H, estimateMinutes: 20 * H, ...terms };
  return previewLayout(
    (allocationId === undefined
      ? { ...base, employeeId, projectId: atlas, byClock: false }
      : { ...base, allocationId }) as LayoutPreviewInput,
  );
};

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
});

describe('previewLayout (AC-01, open question 13)', () => {
  it('needs edit-allocations', async () => {
    const error = left(await run(preview(), fakes.user([VIEW_WHOLE_BOARD])));
    expect(error).toBeInstanceOf(PermissionDenied);
  });

  it('starts ordinary work asked for outside working time where the layout starts it (D-14)', async () => {
    // Mon 20:00 + 3 h, ordinary: laid out from Tue 09:00; the form asks on save from this.
    const answer = right(await run(preview({ startsAtMinute: 20 * H, estimateMinutes: 3 * H })));
    expect(answer).toMatchObject({
      start: { date: MON, minute: 20 * H },
      laidOutFrom: { date: TUE, minute: 9 * H },
      end: { date: TUE, minute: 12 * H },
    });
    // By the clock it starts as asked.
    const clock = right(
      await run(
        previewLayout({
          employeeId: ann,
          projectId: atlas,
          startsOn: MON,
          startsAtMinute: 20 * H,
          estimateMinutes: 3 * H,
          byClock: true,
        } as LayoutPreviewInput),
      ),
    );
    expect(clock.laidOutFrom).toEqual({ date: MON, minute: 20 * H });
  });

  it('shows the end Monday 10:00 + 20 h computes, and saving lands exactly there (AC-01)', async () => {
    const answer = right(await run(preview()));
    expect(answer).toMatchObject({
      start: { date: MON, minute: 10 * H },
      end: { date: WED, minute: 12 * H },
      estimateMinutes: 20 * H,
      shifted: [],
      touchesPast: false,
    });
    const saved = await work(MON, 20 * H, 10 * H);
    expect(saved.pieces.at(-1)).toMatchObject({ date: WED, endsAtMinute: 12 * H });
  });

  it('names what a new allocation would move, and moves nothing yet', async () => {
    const after = await work(TUE, 8 * H);
    const answer = right(await run(preview({ startsOn: MON, startsAtMinute: 9 * H })));
    expect(answer.shifted.map((w) => w.allocationId)).toEqual([after.id]);
    expect(fakes.effortAllocation(after.id)?.allocation.version).toBe(1);
  });

  it('previews a change of an allocation as its save would do it', async () => {
    const a = await work(MON, 8 * H);
    const answer = right(
      await run(
        preview({
          allocationId: a.id,
          startsOn: MON,
          startsAtMinute: 9 * H,
          estimateMinutes: 12 * H,
        }),
      ),
    );
    // 9 h on Monday's 09:00–18:00 window, the other 3 h on Tuesday (working-day-lunch ADR-0001).
    expect(answer.end).toEqual({ date: TUE, minute: 12 * H });
    const saved = right(await run(changeAllocation(a.id, { version: 1, estimateMinutes: 12 * H })));
    expect(saved.stored.allocation.version).toBe(2);
    // Unchanged values: it stays where it is.
    const same = right(
      await run(
        preview({
          allocationId: a.id,
          startsOn: MON,
          startsAtMinute: 9 * H,
          estimateMinutes: 12 * H,
        }),
      ),
    );
    expect(same).toMatchObject({ end: { date: TUE, minute: 12 * H }, estimateMinutes: 12 * H });
  });

  it('answers a broken rule as the save does, and an unknown allocation as not found', async () => {
    expect(left(await run(preview({ startsAtMinute: 10 * H + 5 })))).toBeInstanceOf(
      AllocationTermsRulesBroken,
    );
    expect(
      left(await run(preview({ allocationId: '018f0000-0000-7000-8000-0000000000ff' }))),
    ).toBeInstanceOf(AllocationNotFound);
  });
});

describe('previewLayout for an owner (own-schedule-editing AC-04, AC-07)', () => {
  let owner: Actor;
  let bob: EmployeeId;
  const denied = new PermissionDenied({ permission: EDIT_ALLOCATIONS });

  beforeEach(() => {
    owner = fakes.user([]);
    const userId = (owner as Extract<Actor, { _tag: 'User' }>).id;
    bob = fakes.seedResource({ fullName: 'Bob', userId }).employeeId;
  });

  const bobsWork = async () =>
    right(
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
    ).stored.allocation as WorkAllocation;

  it('previews a create for themselves on a member project, else PermissionDenied', async () => {
    expect(left(await run(preview({ employeeId: bob }), owner))).toEqual(denied);
    fakes.seedMember(atlas, bob);
    expect(right(await run(preview({ employeeId: bob }), owner))).toMatchObject({
      start: { date: MON, minute: 10 * H },
    });
    expect(left(await run(preview({ employeeId: ann }), owner))).toEqual(denied);
  });

  it('previews a change of their own work; foreign and missing alike are PermissionDenied', async () => {
    const own = await bobsWork();
    expect(right(await run(preview({ allocationId: own.id, startsOn: TUE }), owner))).toMatchObject(
      { start: { date: TUE, minute: 10 * H } },
    );
    const foreign = await work(MON, 8 * H);
    expect(left(await run(preview({ allocationId: foreign.id }), owner))).toEqual(denied);
    expect(
      left(await run(preview({ allocationId: '018f0000-0000-7000-8000-0000000000ff' }), owner)),
    ).toEqual(denied);
  });

  it('refuses a login linked to no employee', async () => {
    expect(left(await run(preview(), fakes.user([])))).toEqual(denied);
  });
});
