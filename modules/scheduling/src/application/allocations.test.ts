import { type Actor, type EmployeeId, PermissionDenied, type ProjectId } from '@arv/kernel';
import { Effect, Either, Layer } from 'effect';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AllocationId } from '../domain/allocation';
import type { LayoutPiece, WorkAllocation } from '../domain/effort-allocation';
import { AllocationNotFound, AllocationTermsRulesBroken, ProjectClosed } from '../domain/errors';
import { EDIT_ALLOCATIONS, VIEW_WHOLE_BOARD } from '../permissions';
import {
  type AllocationCreateInput,
  changeAllocation,
  createAllocation,
  removeAllocation,
} from './allocations';
import { AllocationChangedMeanwhile, PastChangeNeedsConfirmation } from './errors';
import { makeSchedulingFakes, type SchedulingFakes } from './testing';

// Today (fakes) is Wednesday 28 October 2026. The resource works 40 h over Mon–Fri from 09:00,
// so 09:00–17:00 every working day.
const MON = '2026-11-02';
const TUE = '2026-11-03';
const WED = '2026-11-04';
const THU = '2026-11-05';
const FRI = '2026-11-06';
const PAST_MON = '2026-10-26';
const H = 60;

const day = (date: string, from = 540, to = 1020): LayoutPiece => ({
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
    estimateMinutes: 8 * H,
    title: null,
    ...input,
  });

const created = async (input: Partial<AllocationCreateInput> = {}) =>
  right(await run(create(input))).stored.allocation as WorkAllocation;

const stored = (id: AllocationId) => fakes.effortAllocation(id)?.allocation as WorkAllocation;

beforeEach(() => {
  fakes = makeSchedulingFakes();
  planner = fakes.user([EDIT_ALLOCATIONS]);
  ann = fakes.seedResource({ fullName: 'Ann' }).employeeId;
  atlas = fakes.seedProject({ name: 'Atlas' }).id;
  beacon = fakes.seedProject({ name: 'Beacon' }).id;
});

describe('createAllocation (schedule-effort-allocations AC-01, AC-03, AC-04, AC-18)', () => {
  it('lays start + estimate out over working hours: Mon 10:00 + 20 h ends Wed 14:00 (AC-01)', async () => {
    const saved = right(
      await run(create({ startsAtMinute: 10 * H, estimateMinutes: 20 * H, title: 'Spec' })),
    );
    expect(saved.shifted).toEqual([]);
    expect(saved.stored.allocation).toMatchObject({
      kind: 'work',
      employeeId: ann,
      projectId: atlas,
      version: 1,
      startsOn: MON,
      startsAtMinute: 600,
      estimateMinutes: 1200,
      title: 'Spec',
      pieces: [day(MON, 600), day(TUE), day(WED, 540, 840)],
    });
    expect(fakes.termsHistory()).toMatchObject([
      { allocationId: saved.stored.allocation.id, entry: { changeKind: 'created', before: null } },
    ]);
    // Saves for one person run under their lock (BRIEF §3 «Concurrency»).
    expect(fakes.locks()).toEqual([ann]);
  });

  it('splits the allocation its start falls inside and moves the rest behind it (AC-03)', async () => {
    const a = await created({ estimateMinutes: 24 * H, title: 'Feature' });
    const x = right(await run(create({ projectId: beacon, startsOn: TUE })));

    expect(x.stored.allocation).toMatchObject({ startsOn: TUE, pieces: [day(TUE)] });
    const a1 = stored(a.id);
    expect(a1).toMatchObject({ estimateMinutes: 8 * H, pieces: [day(MON)], version: 2 });
    const [split, rest] = x.shifted;
    expect(split).toMatchObject({ allocationId: a.id, history: { changeKind: 'split' } });
    expect(rest?.after).toMatchObject({
      projectId: atlas,
      title: 'Feature',
      estimateMinutes: 16 * H,
      pieces: [day(WED), day(THU)],
    });
    expect(rest?.history).toMatchObject({ changeKind: 'created', splitOf: a.id });
    // A1 + A2 keep A's estimate.
    expect(a1.estimateMinutes + (rest!.after as WorkAllocation).estimateMinutes).toBe(24 * H);
  });

  it('pushes the contiguous chain later and leaves allocations after a big enough gap (AC-04)', async () => {
    const b = await created({ startsOn: TUE });
    const c = await created({ startsOn: FRI });
    const x = right(await run(create({ projectId: beacon, startsOn: TUE })));

    expect(x.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [b.id, 'shifted'],
    ]);
    expect(stored(b.id)).toMatchObject({ startsOn: WED, pieces: [day(WED)], version: 2 });
    expect(stored(c.id)).toMatchObject({ startsOn: FRI, version: 1 });
  });

  it('never asks to confirm overbooking or a time overlap (AC-18)', async () => {
    await created({ estimateMinutes: 40 * H });
    const saved = right(await run(create({ projectId: beacon, startsOn: MON })));
    expect(saved.stored.allocation).toMatchObject({ startsOn: MON, pieces: [day(MON)] });
  });

  it('asks to confirm a create that touches days before today, then saves it (D-09, AC-06)', async () => {
    const refused = left(await run(create({ startsOn: PAST_MON })));
    expect(refused).toBeInstanceOf(PastChangeNeedsConfirmation);
    expect((refused as PastChangeNeedsConfirmation).affected).toHaveLength(1);
    expect(fakes.effortAllocations()).toEqual([]);
    expect(fakes.termsHistory()).toEqual([]);

    const saved = right(await run(create({ startsOn: PAST_MON, confirmPast: true })));
    expect(saved.stored.allocation).toMatchObject({ startsOn: PAST_MON });
  });

  it('refuses without edit-allocations, a closed project and broken rules', async () => {
    expect(left(await run(create(), fakes.user([VIEW_WHOLE_BOARD])))).toBeInstanceOf(
      PermissionDenied,
    );
    const closed = fakes.seedProject({ closeDate: '2026-10-01' }).id;
    expect(left(await run(create({ projectId: closed })))).toBeInstanceOf(ProjectClosed);
    const sick = fakes.seedProject({ type: 'leave' }).id;
    expect(left(await run(create({ projectId: sick, startsAtMinute: 9 * H + 5 })))).toEqual(
      new AllocationTermsRulesBroken({
        rules: ['start_off_quarter_hour', 'work_on_leave_project'],
        lastBookableDate: null,
      }),
    );
    expect(fakes.effortAllocations()).toEqual([]);
  });
});

describe('changeAllocation (AC-04–AC-06, AC-16, AC-17)', () => {
  it('grows an estimate and pushes the chain behind it, each moved one shifted (AC-04)', async () => {
    const a = await created();
    const b = await created({ startsOn: TUE, projectId: beacon });
    const saved = right(await run(changeAllocation(a.id, { version: 1, estimateMinutes: 16 * H })));

    expect(saved.stored.allocation).toMatchObject({ version: 2, pieces: [day(MON), day(TUE)] });
    expect(saved.shifted.map((w) => w.allocationId)).toEqual([b.id]);
    expect(stored(b.id)).toMatchObject({ startsOn: WED, version: 2 });
    expect(fakes.termsHistory().map((h) => h.entry.changeKind)).toEqual([
      'created',
      'created',
      'changed',
      'shifted',
    ]);
  });

  it('changes only the title of a past allocation after the confirmation (AC-06, AC-16)', async () => {
    const a = await created({ startsOn: PAST_MON, confirmPast: true });
    expect(left(await run(changeAllocation(a.id, { version: 1, title: 'Spec' })))).toBeInstanceOf(
      PastChangeNeedsConfirmation,
    );
    const saved = right(
      await run(changeAllocation(a.id, { version: 1, title: 'Spec', confirmPast: true })),
    );
    expect(saved.stored.allocation).toMatchObject({ title: 'Spec', version: 2 });
    expect(saved.shifted).toEqual([]);
  });

  it('lists every allocation a past change moves, the edited one first (D-10, AC-06)', async () => {
    const a = await created({ startsOn: PAST_MON, confirmPast: true });
    const b = await created({
      startsOn: '2026-10-27',
      projectId: beacon,
      confirmPast: true,
    });
    const refused = left(
      await run(changeAllocation(a.id, { version: 1, estimateMinutes: 16 * H })),
    ) as PastChangeNeedsConfirmation;
    expect(refused.affected.map((w) => w.allocationId)).toEqual([a.id, b.id]);
    expect(stored(b.id)).toMatchObject({ version: 1, startsOn: '2026-10-27' });
  });

  it('refuses a stale version with the current values and who changed them (AC-17)', async () => {
    const a = await created();
    const other = fakes.user([EDIT_ALLOCATIONS]);
    fakes.saveEffortAsOther(a.id, other._tag === 'User' ? other.id : (undefined as never));

    const refused = left(await run(changeAllocation(a.id, { version: 1, estimateMinutes: 4 * H })));
    expect(refused).toBeInstanceOf(AllocationChangedMeanwhile);
    expect((refused as AllocationChangedMeanwhile).current.allocation.version).toBe(2);
    expect(stored(a.id).estimateMinutes).toBe(8 * H);
  });

  it('refuses an end date for work, whose end is computed', async () => {
    const a = await created();
    expect(left(await run(changeAllocation(a.id, { version: 1, endsOn: WED })))).toEqual(
      new AllocationTermsRulesBroken({ rules: ['end_date_on_work'], lastBookableDate: null }),
    );
  });

  it('fails AllocationNotFound for an unknown allocation', async () => {
    const a = await created();
    right(await run(removeAllocation(a.id, 1)));
    expect(left(await run(changeAllocation(a.id, { version: 1, title: 'x' })))).toBeInstanceOf(
      AllocationNotFound,
    );
  });
});

describe('removeAllocation (AC-05, AC-06)', () => {
  it('removes it whole and pulls the contiguous chain back, leaving what follows a gap (AC-05)', async () => {
    const a = await created();
    const b = await created({ startsOn: TUE, projectId: beacon });
    const c = await created({ startsOn: THU });

    const removed = right(await run(removeAllocation(a.id, 1)));
    expect(removed.allocationId).toBe(a.id);
    expect(removed.shifted.map((w) => [w.allocationId, w.history.changeKind])).toEqual([
      [b.id, 'shifted'],
    ]);
    expect(fakes.effortAllocation(a.id)).toBeUndefined();
    expect(stored(b.id)).toMatchObject({ startsOn: MON, pieces: [day(MON)] });
    expect(stored(c.id)).toMatchObject({ startsOn: THU, version: 1 });
    expect(fakes.termsHistory().at(-2)?.entry).toMatchObject({
      changeKind: 'removed',
      after: null,
    });
  });

  it('asks to confirm removing an allocation that ran before today (AC-06)', async () => {
    const a = await created({ startsOn: PAST_MON, confirmPast: true });
    expect(left(await run(removeAllocation(a.id, 1)))).toBeInstanceOf(PastChangeNeedsConfirmation);
    expect(fakes.effortAllocation(a.id)).toBeDefined();
    right(await run(removeAllocation(a.id, 1, true)));
    expect(fakes.effortAllocation(a.id)).toBeUndefined();
  });

  it('refuses a stale version (AC-17)', async () => {
    const a = await created();
    expect(left(await run(removeAllocation(a.id, 3)))).toBeInstanceOf(AllocationChangedMeanwhile);
  });
});
